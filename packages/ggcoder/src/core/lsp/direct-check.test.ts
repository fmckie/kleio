import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setEditTelemetryPathForTests } from "./edit-telemetry.js";
import { LspManager, type LspManagerOptions } from "./manager.js";
import { LspClientPool } from "./pool.js";
import type { LspServerSpec } from "./servers.js";
import { removeWhenReleased } from "./test-support.js";

const FIXTURE = fileURLToPath(
  new URL("../../tools/__fixtures__/fake-lsp-server.mjs", import.meta.url),
);
/** Longer than the test timeout, so a check that waits for it fails instead of passing slowly. */
const NEVER = 120_000;

let cwd: string;
let pool: LspClientPool;
const managers: LspManager[] = [];

beforeEach(async () => {
  cwd = await fs.mkdtemp(path.join(os.tmpdir(), "gg-direct-check-"));
  await fs.writeFile(path.join(cwd, "fake-root.json"), "{}");
  pool = new LspClientPool();
  setEditTelemetryPathForTests(path.join(cwd, "edit-quality.jsonl"));
});
afterEach(async () => {
  for (const manager of managers.splice(0)) manager.shutdownAll();
  pool.shutdownAll();
  setEditTelemetryPathForTests(undefined);
  await removeWhenReleased(cwd);
});

function fakeServer(args: string[], id = "typescript"): LspServerSpec {
  return {
    id,
    extensions: [".fake"],
    rootMarkers: ["fake-root.json"],
    languageIdFor: () => "fake",
    resolveCommand: () => ({ command: process.execPath, args: [FIXTURE, ...args] }),
  };
}

function manager(args: string[], options: LspManagerOptions = {}): LspManager {
  const result = new LspManager(cwd, {
    pool,
    catalog: [fakeServer(args)],
    firstBudgetMs: NEVER,
    warmBudgetMs: NEVER,
    settleMs: NEVER,
    ...options,
  });
  managers.push(result);
  return result;
}

const check = (lsp: LspManager, text: string, file = "a.fake") =>
  lsp.diagnosticsAfterWriteDetailed(file, text);
const messages = (outcome: Awaited<ReturnType<typeof check>>): string[] =>
  outcome.kind === "diagnostics" ? outcome.diagnostics.map((d) => d.message) : [];

describe("asking the TypeScript server directly", () => {
  it("settles every clean edit without waiting for a report that never comes", async () => {
    const lsp = manager(["--quiet", "--progress-end", "--direct"]);
    for (const text of ["first", "second", "third"]) {
      expect((await check(lsp, text)).kind).toBe("clean");
    }
  });

  it("reports introduced errors, clears them once fixed, and keeps the baseline between", async () => {
    const lsp = manager(["--quiet", "--direct"]);
    await check(lsp, "clean");
    await check(lsp, "still clean");

    lsp.queueDiagnosticsAfterWrite("a.fake", "one\n  ERROR");
    await lsp.flushDiagnostics();
    const told = lsp.drainDiagnostics(false);
    expect(told).toContain("L2:3 direct error on line 2 (typescript)");
    expect(told).toContain("this change introduced 1 error");

    const changed = await check(lsp, "ERROR moved");
    expect(messages(changed)).toEqual(["direct error on line 1"]);
    expect((await check(lsp, "fixed")).kind).toBe("clean");
  });

  it("combines syntax and type problems", async () => {
    const outcome = await check(manager(["--direct"]), "ERROR\nSYNTAX");
    expect(messages(outcome)).toEqual(["direct syntax error on line 2", "direct error on line 1"]);
  });

  it("answers for the latest text after rapid edits, without queueing their waits", async () => {
    const lsp = manager(["--quiet", "--direct", "--direct-delay-ms=20"]);
    for (const text of ["clean", "ERROR one", "clean again", "ERROR two\nERROR three"]) {
      lsp.queueDiagnosticsAfterWrite("a.fake", text);
      lsp.queueDiagnosticsAfterWrite("b.fake", text);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    lsp.queueDiagnosticsAfterWrite("b.fake", "clean at last");
    await lsp.flushDiagnostics();
    expect(messages(lsp.getLatestOutcome("a.fake")!)).toHaveLength(2);
    expect(lsp.getLatestOutcome("b.fake")?.kind).toBe("clean");
  });

  it("believes the server over a premature empty report, even once the project is loaded", async () => {
    const lsp = manager(["--premature-empty", "--direct", "--direct-delay-ms=40"]);
    expect((await check(lsp, "ERROR", "cold.fake")).kind).toBe("diagnostics");
    expect((await check(lsp, "ERROR", "warm.fake")).kind).toBe("diagnostics");
  });

  it("drops an answer about text that has since been replaced", async () => {
    const spec = fakeServer(["--silent", "--direct"]);
    const pooled = await pool.retain(spec, cwd, manager([], { catalog: [spec] }));
    if (pooled.status !== "ready") throw new Error("Fake server did not start");
    const { client } = pooled;
    const file = path.join(cwd, "a.fake");

    const uri = client.syncDocument(file, "clean");
    const stale = client.collectDiagnostics(uri, NEVER);
    client.syncDocument(file, "ERROR newer text");
    expect(await stale).toBeNull();
    expect(client.wasCheckedDirectly(uri)).toBe(false);
    expect(await client.collectDiagnostics(uri, NEVER)).toHaveLength(1);
  });

  it("does not let a late empty report vouch for a later edit", async () => {
    // The first check is answered directly, so its slow empty report is still on its way
    // when the second check has to fall back to waiting for one.
    const lsp = manager(["--direct=once", "--delay-ms=150"]);
    expect((await check(lsp, "clean")).kind).toBe("clean");
    expect((await check(lsp, "ERROR newer text")).kind).toBe("low_confidence");
  });

  it("stops waiting when the run is cancelled", async () => {
    const lsp = manager(["--silent", "--direct=mute"]);
    lsp.queueDiagnosticsAfterWrite("a.fake", "clean");
    const run = new AbortController();
    const flushed = lsp.flushDiagnostics(run.signal);
    run.abort();
    await flushed;
    expect(lsp.getLatestOutcome("a.fake")).toBeUndefined();
  });

  it("reports a server that dies while being asked as failed", async () => {
    expect((await check(manager(["--silent", "--direct=crash"]), "clean")).kind).toBe(
      "server_failed",
    );
  });
});

describe("falling back to published reports", () => {
  const unusable = ["unadvertised", "error", "malformed", "no-types", "untyped"];

  it.each(unusable)("uses the report when the direct check is %s", async (mode) => {
    const lsp = manager([`--direct=${mode}`]);
    expect(messages(await check(lsp, "ERROR"))).toEqual(["fake error on line 1"]);
    expect((await check(lsp, "clean")).kind).toBe("clean");
  });

  it.each([...unusable, "mute"])("never calls silence clean when it is %s", async (mode) => {
    const lsp = manager(["--silent", `--direct=${mode}`], { firstBudgetMs: 400 });
    expect((await check(lsp, "clean")).kind).toBe("timeout");
  });

  it("still uses a received report when the direct check is never answered", async () => {
    const lsp = manager(["--direct=mute"], { warmBudgetMs: 1000 });
    await lsp.documentSymbols("a.fake", "clean"); // A running server leaves no slack between the limits.
    expect(messages(await check(lsp, "ERROR"))).toEqual(["fake error on line 1"]);
  });

  it("does not ask other language servers, even one that offers the command", async () => {
    const lsp = manager([], { catalog: [fakeServer(["--direct"], "clangd")] });
    expect(messages(await check(lsp, "ERROR"))).toEqual(["fake error on line 1"]);
  });
});
