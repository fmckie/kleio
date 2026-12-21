import { it, expect, vi } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync, realpathSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import {
  affected,
  packages,
  watchBackend,
  snapshotBackend,
  resetInactiveOutput,
  restartJobs,
} from "./watch.mjs";
import { assertPorts, verifyBinding, unoccupied } from "./dev.mjs";
it("rejects reserved ports, PID reuse, public and duplicate listeners", async () => {
  expect(() => assertPorts({ api: 8443, preview: 51000, link: 51001 })).toThrow();
  expect(() => assertPorts({ api: 51000, preview: 51000, link: 51001 })).toThrow();
  for (const lines of ["p78\nn127.0.0.1:51000", "p77\nn*:51000", "p77\nn127.0.0.1:51000\np88"])
    expect(() => verifyBinding(51000, 77, () => lines)).toThrow();
  const server = createServer();
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const port = server.address().port;
    await expect(unoccupied(port)).rejects.toThrow();
    if (process.platform === "darwin") verifyBinding(port, process.pid);
  } finally {
    server.close();
  }
});
it("orders dependencies and ignores generated code", () => {
  expect(affected(["packages/gg-ai/src/index.ts"])).toEqual(packages.slice(0, -1));
  expect(affected(["packages/gg-core/src/index.ts"])).toEqual(["gg-core", "ggcoder"]);
  expect(affected(["packages/kleio-host/tsup.config.ts"])).toEqual(["kleio-host"]);
  expect(affected(["packages/ggcoder/dist/index.js", "gg-app/src/main.tsx"])).toEqual([]);
});
it("retains last good on compile failure, waits for idle and retries on the next save", async () => {
  const root = mkdtempSync(join(tmpdir(), "kleio-watch-"));
  for (const dir of [...packages.map((p) => `packages/${p}/src`), "gg-app"])
    mkdirSync(join(root, dir), { recursive: true });
  const file = join(root, "packages/ggcoder/src/file.ts");
  const ctl = new AbortController(),
    commit = vi.fn(),
    restart = vi.fn(),
    fatal = vi.fn();
  let busy = true;
  const compile = vi.fn().mockRejectedValueOnce(Error("compile")).mockResolvedValue({ commit });
  const close = watchBackend({
    root,
    compile,
    probe: () => "stable",
    busy: () => busy,
    restart,
    stage: () => {},
    fatal,
    signal: ctl.signal,
  });
  try {
    writeFileSync(file, "bad");
    await vi.waitFor(() => expect(compile).toHaveBeenCalledTimes(1), { timeout: 5000 });
    writeFileSync(file, "good");
    await vi.waitFor(() => expect(compile).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(restart).not.toHaveBeenCalled();
    busy = false;
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(restart).toHaveBeenCalledTimes(1);
    expect(fatal).not.toHaveBeenCalled();
  } finally {
    ctl.abort();
    await close();
  }
});

it("cancels startup without waiting for the sidecar timeout", async () => {
  const { waitForLine } = await import("../dev-host.mjs");
  const ctl = new AbortController(),
    off = vi.fn();
  const ready = waitForLine({ onLine: () => off }, /ready/, 120000, "sidecar", ctl.signal);
  ctl.abort();
  await expect(ready).rejects.toMatchObject({ name: "AbortError" });
  expect(off).toHaveBeenCalledTimes(1);
});

it("restarts both consumers of the host CLI, but only the sidecar for engine edits", () => {
  expect(restartJobs(affected(["packages/kleio-host/src/sidecar.ts"]))).toEqual([
    "sidecar",
    "host",
  ]);
  expect(restartJobs(affected(["packages/ggcoder/src/app-sidecar.ts"]))).toEqual(["sidecar"]);
});
it("reconciles changes made between the initial build and watcher registration", async () => {
  const root = mkdtempSync(join(tmpdir(), "kleio-startup-"));
  for (const dir of [...packages.map((p) => `packages/${p}/src`), "gg-app"])
    mkdirSync(join(root, dir), { recursive: true });
  const baseline = snapshotBackend(root);
  writeFileSync(join(root, "packages/kleio-host/src/sidecar.ts"), "new");
  const ctl = new AbortController(),
    commit = vi.fn(),
    compile = vi.fn(async () => ({ commit })),
    fatal = vi.fn();
  const close = watchBackend({
    root,
    baseline,
    probe: () => "stable",
    compile,
    signal: ctl.signal,
    restart: vi.fn(),
    busy: () => false,
    stage: vi.fn(),
    fatal,
  });
  try {
    await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce());
    expect(compile).toHaveBeenCalledWith(["kleio-host"]);
    expect(fatal).not.toHaveBeenCalled();
  } finally {
    ctl.abort();
    await close();
  }
});
if (process.platform !== "win32")
  it("replaces only verified inactive compiler files, including deleted modules and declarations", () => {
    const output = realpathSync(mkdtempSync(join(tmpdir(), "kleio-output-")));
    const dist = join(output, "dist");
    mkdirSync(dist);
    const files = ["gone.d.ts", "gone.js"].map((name) => {
      const path = join(dist, name);
      writeFileSync(path, "compiled");
      return {
        name,
        ino: statSync(path).ino,
        digest: createHash("sha256").update("compiled").digest("hex"),
      };
    });
    const edited = join(dist, "gone.js");
    writeFileSync(edited, "manual");
    expect(() => resetInactiveOutput(output, { files })).toThrow(/Changed compiler/);
    expect(existsSync(join(dist, "gone.d.ts"))).toBe(true);
    writeFileSync(edited, "compiled");
    resetInactiveOutput(output, { files });
    for (const { name } of files) expect(existsSync(join(dist, name))).toBe(false);
    writeFileSync(join(dist, "legacy.js"), "legacy");
    resetInactiveOutput(output, null);
    expect(existsSync(join(output, "unverified-dist/legacy.js"))).toBe(true);
  });

it.each(["missing", "unsupported", "timeout", "changed"])(
  "keeps both jobs and bank on %s preflight, then retries on save",
  async (problem) => {
    const root = mkdtempSync(join(tmpdir(), "kleio-reload-"));
    for (const dir of [...packages.map((p) => `packages/${p}/src`), "gg-app"])
      mkdirSync(join(root, dir), { recursive: true });
    const baseline = snapshotBackend(root),
      file = join(root, "packages/kleio-host/src/index.ts");
    writeFileSync(file, "change");
    const ctl = new AbortController(),
      commit = vi.fn(),
      restart = vi.fn(),
      fatal = vi.fn(),
      stage = vi.fn();
    let refused = true,
      calls = 0;
    const close = watchBackend({
      root,
      baseline,
      signal: ctl.signal,
      compile: async () => ({ commit }),
      restart,
      fatal,
      stage,
      busy() {
        if (refused && problem === "timeout") throw Error("timeout");
        return false;
      },
      probe() {
        if (!refused) return "stable";
        if (problem === "unsupported") throw Error("incompatible");
        if (problem === "missing") return;
        return String(++calls);
      },
    });
    try {
      await vi.waitFor(() =>
        expect(stage).toHaveBeenCalledWith(expect.stringMatching(/^Reload blocked/)),
      );
      for (const fn of [fatal, restart, commit]) expect(fn).not.toHaveBeenCalled();
      refused = false;
      writeFileSync(file, "after review");
      await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce(), { timeout: 5000 });
      expect(restart).toHaveBeenCalledOnce();
      expect(fatal).not.toHaveBeenCalled();
    } finally {
      ctl.abort();
      await close();
    }
  },
);
