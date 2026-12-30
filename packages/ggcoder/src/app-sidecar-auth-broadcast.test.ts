import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, type ChildProcessByStdio } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ollamaInstalled } from "@kleio/core";
import { removeWhenReleased } from "./core/lsp/test-support.js";

/**
 * Boots the REAL app sidecar daemon and drives it over HTTP, because the bug
 * being covered is cross-session: connecting a provider in one window has to
 * refresh the model picker in every window. A per-session unit test cannot see
 * that — the whole failure lives in which SSE streams receive the frame.
 */
const SIDECAR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "dist",
  "app-sidecar.js",
);

let tmpHome: string;
let tmpProject: string;
type Daemon = ChildProcessByStdio<null, Readable, Readable>;
let daemon: Daemon | undefined;
let port = 0;
let token = "";
const openStreams: http.IncomingMessage[] = [];

/** Start the daemon on an ephemeral port and wait for its listening handshake. */
async function startDaemon(extraEnv: Record<string, string> = {}): Promise<void> {
  daemon = spawn(process.execPath, [SIDECAR], {
    cwd: tmpProject,
    env: {
      ...process.env,
      HOME: tmpHome,
      USERPROFILE: tmpHome,
      GG_APP_CWD: tmpProject,
      GG_APP_PORT: "0",
      // These tests save made-up keys: never ask a real provider about them.
      GG_APP_KEY_CHECK: "off",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  port = await new Promise<number>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error(`daemon never listened: ${out}`)), 60_000);
    daemon!.stdout.on("data", (chunk) => {
      out += chunk;
      const match = /GG_APP_LISTENING (\d+) (\S+)/.exec(out);
      if (match) {
        clearTimeout(timer);
        token = match[2];
        resolve(Number(match[1]));
      }
    });
    daemon!.on("error", reject);
    daemon!.on("exit", (code) => reject(new Error(`daemon exited (${code}): ${out}`)));
  });
}

function request(
  method: string,
  urlPath: string,
  opts: { session?: string; body?: unknown; token?: string; host?: string } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: urlPath,
        method,
        headers: {
          ...(payload ? { "content-type": "application/json" } : {}),
          ...(opts.session ? { "x-gg-session": opts.session } : {}),
          // Default to the real token; pass token: "" to exercise the 401 path.
          ...(opts.token !== undefined
            ? opts.token
              ? { "x-gg-token": opts.token }
              : {}
            : { "x-gg-token": token }),
          ...(opts.host ? { host: opts.host } : {}),
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => {
          raw += c;
        });
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : {} });
          } catch {
            resolve({ status: res.statusCode ?? 0, json: {} });
          }
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** Open a window's SSE stream and collect the events it receives. */
function openEventStream(
  session: string,
): Promise<{ types: string[]; frames: { type: string; data?: Record<string, unknown> }[] }> {
  return new Promise((resolve, reject) => {
    const types: string[] = [];
    const frames: { type: string; data?: Record<string, unknown> }[] = [];
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: `/events?session=${session}`,
        method: "GET",
        headers: { "x-gg-token": token },
      },
      (res) => {
        openStreams.push(res);
        let buf = "";
        res.on("data", (chunk) => {
          buf += chunk;
          let split = buf.indexOf("\n\n");
          while (split !== -1) {
            const frame = buf.slice(0, split);
            buf = buf.slice(split + 2);
            for (const line of frame.split("\n")) {
              if (!line.startsWith("data: ")) continue;
              try {
                const parsed = JSON.parse(line.slice(6)) as {
                  type: string;
                  data?: Record<string, unknown>;
                };
                types.push(parsed.type);
                frames.push(parsed);
              } catch {
                // Non-JSON keepalives are not events.
              }
            }
            split = buf.indexOf("\n\n");
          }
        });
        resolve({ types, frames });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function createSession(): Promise<string> {
  const res = await request("POST", "/session", {
    body: { mode: "code", cwd: tmpProject },
  });
  expect(res.status).toBe(200);
  return res.json.sessionId as string;
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 25));
  }
}

beforeEach(async () => {
  tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), "gg-models-home-"));
  tmpProject = await fs.mkdtemp(path.join(os.tmpdir(), "gg-models-project-"));
  await fs.mkdir(path.join(tmpHome, ".gg"), { recursive: true });
  // No auth.json: the daemon is boot-tolerant when logged out, which is exactly
  // the state a user is in right before they connect their first provider.
  await fs.writeFile(
    path.join(tmpHome, ".gg", "settings.json"),
    JSON.stringify({ autoCompact: false }),
  );
  await startDaemon();
});

async function stopDaemon(): Promise<void> {
  for (const stream of openStreams.splice(0)) stream.destroy();
  const runningDaemon = daemon;
  daemon = undefined;
  if (runningDaemon && runningDaemon.exitCode === null && runningDaemon.signalCode === null) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 10_000);
      runningDaemon.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      runningDaemon.kill("SIGKILL");
    });
  }
}

afterEach(async ({ task }) => {
  await stopDaemon();
  // A daemon-side hang (seen once on Windows CI) leaves no trace in the test output.
  if (task.result?.state === "fail") await printSidecarLogTail();
  const removeOptions = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
  await fs.rm(tmpHome, removeOptions);
  await fs.rm(tmpProject, removeOptions);
});

async function printSidecarLogTail(): Promise<void> {
  const logFile = path.join(tmpHome, ".gg", "gg-app-sidecar.log");
  const text = await fs.readFile(logFile, "utf-8").catch(() => "(no sidecar log)");
  console.error(`--- ${logFile} (last 200 lines) ---\n${text.split("\n").slice(-200).join("\n")}`);
}

describe("resuming a conversation while logged out", () => {
  it("opens it again, as after the engine restarts on a host with no provider yet", async () => {
    const created = await request("POST", "/session", { body: { mode: "code", cwd: tmpProject } });
    expect(created.status).toBe(200);
    const sessionPath = (created.json as { sessionPath?: string }).sessionPath;
    expect(sessionPath).toBeTruthy();

    const resumed = await request("POST", "/session", {
      body: { mode: "code", cwd: tmpProject, sessionPath },
    });
    expect(resumed.status).toBe(200);
    expect((resumed.json as { sessionPath?: string }).sessionPath).toBe(sessionPath);
  });
});

describe("loopback daemon auth", () => {
  it("rejects requests without the per-launch token", async () => {
    const res = await request("POST", "/session", {
      body: { mode: "code", cwd: tmpProject },
      token: "",
    });
    expect(res.status).toBe(401);
  });

  it("rejects requests with a wrong token", async () => {
    const res = await request("GET", "/progress", { token: "not-the-token" });
    expect(res.status).toBe(401);
  });

  it("rejects requests with a non-loopback Host (DNS rebinding)", async () => {
    const res = await request("GET", "/progress", { host: "attacker.example" });
    expect(res.status).toBe(403);
  });
});

describe("a model that spends real money", () => {
  /** Restart the daemon with an Anthropic key, with fast mode saved as the default. */
  async function restartWithSavedPaidModel(): Promise<void> {
    const running = daemon;
    daemon = undefined;
    if (running && running.exitCode === null && running.signalCode === null) {
      await new Promise<void>((resolve) => {
        running.once("close", () => resolve());
        running.kill("SIGKILL");
      });
    }
    await fs.writeFile(
      path.join(tmpHome, ".gg", "auth.json"),
      JSON.stringify({
        "anthropic-api": {
          accessToken: "synthetic-key",
          refreshToken: "",
          expiresAt: Date.now() + 86_400_000,
        },
      }),
    );
    await fs.writeFile(
      path.join(tmpHome, ".gg", "settings.json"),
      JSON.stringify({
        autoCompact: false,
        defaultProvider: "anthropic",
        defaultModel: "claude-opus-5-5-fast",
      }),
    );
    await startDaemon();
  }

  it("never restores, follows into, or switches to it without explicit confirmation", async () => {
    await restartWithSavedPaidModel();
    const session = await createSession();

    // A saved paid default boots the standard model instead.
    const boot = await request("GET", "/state", { session });
    expect(boot.json.model).toBe("claude-opus-5-5");

    // Switching without the user's confirmation is refused, and nothing changes.
    const refused = await request("POST", "/model", {
      session,
      body: { model: "claude-opus-5-5-fast" },
    });
    expect(refused.status).toBe(409);
    expect(refused.json.requiresPaidConfirmation).toBe(true);
    expect((await request("GET", "/state", { session })).json.model).toBe("claude-opus-5-5");

    // With confirmation it switches, but only this session: Ken stays on the
    // standard model and the saved default is never the paid tier.
    const events = await openEventStream(session);
    const confirmed = await request("POST", "/model", {
      session,
      body: { model: "claude-opus-5-5-fast", confirmPaid: true },
    });
    expect(confirmed.status).toBe(200);
    const after = await request("GET", "/state", { session });
    await waitFor(() => events.types.includes("model_change"));
    expect(after.json).not.toHaveProperty("cacheExpiry");
    expect(events.types).not.toContain("cache_expiry");
    expect(after.json.model).toBe("claude-opus-5-5-fast");
    expect(after.json.kenModel).toBe("claude-opus-5-5");
    const saved = JSON.parse(
      await fs.readFile(path.join(tmpHome, ".gg", "settings.json"), "utf-8"),
    ) as { defaultModel?: string };
    expect(saved.defaultModel).toBe("claude-opus-5-5");

    // Ken can't be pinned to it either.
    const kenPin = await request("POST", "/ken/model", {
      session,
      body: { model: "claude-opus-5-5-fast" },
    });
    expect(kenPin.status).toBe(400);
  }, 120_000);
});

describe("a host with an old Claude sign-in", () => {
  it("asks for a key, stays on Claude, and never contacts Anthropic or changes the sign-in", async () => {
    await stopDaemon();
    // Below every HTTP client: records and refuses each connection off this machine.
    const attempts = path.join(tmpHome, "attempts.log");
    await fs.writeFile(attempts, "");
    const block = path.join(tmpHome, "block.cjs");
    await fs.writeFile(
      block,
      `const net = require("node:net"), fs = require("node:fs");
       const connect = net.Socket.prototype.connect;
       net.Socket.prototype.connect = function (...args) {
         const [target, host] = Array.isArray(args[0]) ? args[0] : args;
         const to = typeof target === "object" && target ? target.host : host;
         if (!to || ["127.0.0.1", "::1", "localhost"].includes(to)) return connect.apply(this, args);
         fs.appendFileSync(${JSON.stringify(attempts)}, to + "\\n");
         process.nextTick(() => this.destroy(new Error("blocked by the test")));
         return this;
       };`,
    );
    const token = (kind: string): string => ["sk", "ant", kind, "synthetic"].join("-");
    const signIn = { accessToken: token("oat01"), refreshToken: token("ort01"), expiresAt: 1 };
    const other = { accessToken: "synthetic", refreshToken: "", expiresAt: 4_000_000_000_000 };
    const authFile = path.join(tmpHome, ".gg", "auth.json");
    await fs.writeFile(authFile, JSON.stringify({ anthropic: signIn, deepseek: other }));
    await startDaemon({ NODE_OPTIONS: `--require "${block.replaceAll("\\", "/")}"` });

    const anthropic = async (session: string): Promise<Record<string, unknown> | undefined> =>
      (
        (await request("GET", "/auth/status", { session })).json.providers as Record<
          string,
          unknown
        >[]
      ).find((p) => p.value === "anthropic");
    const session = await createSession();
    expect(await anthropic(session)).toMatchObject({
      methods: ["apikey"],
      connected: false,
      signInRetired: true,
    });
    // DeepSeek is connected too, but moving there is the user's choice.
    expect((await request("GET", "/state", { session })).json.provider).toBe("anthropic");
    const usage = await request("GET", "/usage?provider=anthropic", { session });
    expect(usage.status).toBe(400);

    const events = await openEventStream(session);
    await request("POST", "/prompt", { session, body: { text: "hi" } });
    await waitFor(() =>
      JSON.stringify(events.frames).includes("Claude needs an Anthropic API key"),
    );
    // The error is shown first; the model can change once the run is over.
    await waitFor(() => events.types.includes("run_end"));
    const switched = await request("POST", "/model", {
      session,
      body: { model: "deepseek-v4-pro" },
    });
    expect(switched.status).toBe(200);

    expect(JSON.parse(await fs.readFile(authFile, "utf-8"))).toEqual({
      anthropic: signIn,
      deepseek: other,
    });
    // DeepSeek's attempt shows the block works, so none to Anthropic means none was made.
    await request("POST", "/prompt", { session, body: { text: "hi" } });
    await waitFor(async () => (await fs.readFile(attempts, "utf-8")).includes("deepseek"));
    await request("POST", "/cancel", { session });
    expect(await fs.readFile(attempts, "utf-8")).not.toMatch(/anthropic|claude/i);
    const log = await fs.readFile(path.join(tmpHome, ".gg", "gg-app-sidecar.log"), "utf-8");
    expect(log).not.toContain("sk-ant");

    // Adding a key connects Claude; the old sign-in goes only when asked.
    await request("POST", "/auth/apikey", {
      session,
      body: { provider: "anthropic", key: token("api03") },
    });
    expect(await anthropic(session)).toMatchObject({ connected: true, signInRetired: true });
    await request("POST", "/auth/logout", {
      session,
      body: { provider: "anthropic", method: "oauth" },
    });
    const after = await anthropic(session);
    expect(after).toMatchObject({ connected: true });
    expect(after).not.toHaveProperty("signInRetired");

    // Ken pinned to Claude keeps his model when Claude loses its key, rather
    // than moving to the chat's provider and its bill.
    const pin = { provider: "anthropic", model: "claude-opus-5-5" };
    expect((await request("POST", "/ken/model", { session, body: pin })).status).toBe(200);
    // The same once the key was removed and nothing of Claude's is on file.
    for (const left of [{ anthropic: signIn, deepseek: other }, { deepseek: other }]) {
      await fs.writeFile(authFile, JSON.stringify(left));
      const reopened = await createSession();
      expect((await request("GET", "/state", { session: reopened })).json).toMatchObject({
        kenProvider: "anthropic",
        kenModel: "claude-opus-5-5",
        kenModelOverride: true,
      });
    }
  }, 120_000);
});

it("doesn't take a change of thinking for picking Claude", async () => {
  // Nothing was connected, so the window opened on the default model.
  const session = await createSession();
  await fs.writeFile(
    path.join(tmpHome, ".gg", "auth.json"),
    JSON.stringify({
      deepseek: { accessToken: "synthetic", refreshToken: "", expiresAt: 4_000_000_000_000 },
    }),
  );
  expect((await request("POST", "/thinking", { session })).status).toBe(200);
  const settings = path.join(tmpHome, ".gg", "settings.json");
  await waitFor(async () =>
    (await fs.readFile(settings, "utf-8").catch(() => "")).includes("think"),
  );
  const next = await createSession();
  expect((await request("GET", "/state", { session: next })).json.provider).toBe("deepseek");
}, 60_000);

describe("a goal window reconnecting", () => {
  it("keeps the goal in the ready frame, as in GET /state", async () => {
    // Live bug: after a daemon restart the app swaps its state for the events
    // stream's "ready" frame, which had no `goal`, so a goal window turned
    // into a plain project screen.
    const goalDir = path.join(tmpHome, ".gg", "goals", "speed");
    await fs.mkdir(goalDir, { recursive: true });
    await fs.writeFile(
      path.join(goalDir, "goal.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "speed",
        name: "Speed",
        goal: "Make it fast",
        context: [],
        createdAt: "2026-10-11T00:00:00.000Z",
      }),
    );
    const created = await request("POST", "/session", { body: { mode: "code", cwd: goalDir } });
    expect(created.status).toBe(200);
    const session = created.json.sessionId as string;
    // The app also keeps the conversation file, to reopen it after a restart.
    expect(typeof created.json.sessionPath).toBe("string");

    const stream = await openEventStream(session);
    await waitFor(() => stream.types.includes("ready"));
    const ready = stream.frames.find((frame) => frame.type === "ready");
    expect(ready?.data?.goal).toMatchObject({ id: "speed", name: "Speed" });
    // And the questions it can still answer, so stale cards from a dead run close.
    expect(ready?.data?.openAsks).toEqual([]);
    const state = await request("GET", "/state", { session });
    expect(state.json.goal).toMatchObject({ id: "speed", name: "Speed" });
  });

  it("shows the attached project's uncommitted files, not the goal folder's", async () => {
    // Live bug: the goal window read git from its own folder in the agent
    // directory, so the titlebar never showed what the agent had changed.
    const project = path.join(tmpHome, "site");
    await fs.mkdir(project, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: project });
    await fs.writeFile(path.join(project, "a.txt"), "changed by the agent\n");
    await fs.writeFile(path.join(project, "b.txt"), "and this\n");
    const goalDir = path.join(tmpHome, ".gg", "goals", "site-speed");
    await fs.mkdir(goalDir, { recursive: true });
    await fs.writeFile(
      path.join(goalDir, "goal.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "site-speed",
        name: "Site speed",
        goal: "Make it fast",
        context: [{ path: project, kind: "folder" }],
        createdAt: "2026-10-11T00:00:00.000Z",
      }),
    );
    const created = await request("POST", "/session", { body: { mode: "code", cwd: goalDir } });
    expect(created.status).toBe(200);
    // A busy machine can make the first git read miss its 2 s limit; the
    // sidecar then re-reads in the background, so poll briefly for the result.
    const sessionId = created.json.sessionId as string;
    let state = await request("GET", "/state", { session: sessionId });
    for (let i = 0; i < 40 && state.json.isGitRepo !== true; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      state = await request("GET", "/state", { session: sessionId });
    }
    expect(state.json.isGitRepo).toBe(true);
    expect(state.json.gitDirtyFileCount).toBe(2);
  });
});

describe("a window whose saved conversation is gone", () => {
  it("opens a fresh session instead of failing", async () => {
    // Live bug: after a restart the app asked to resume a deleted session
    // file; the create failed and the window had no session, so even its
    // goal list said "Couldn't load your goals".
    const gone = path.join(tmpHome, ".gg", "sessions", "deleted", "2026-10-11T00-00-00_gone.jsonl");
    const created = await request("POST", "/session", {
      body: { mode: "code", cwd: tmpProject, sessionPath: gone },
    });
    expect(created.status).toBe(200);
    expect(typeof created.json.sessionId).toBe("string");
    expect(created.json.sessionPath).not.toBe(gone);
  });
});

describe("connecting a provider", () => {
  it("refreshes models in every window, not just the one that connected", async () => {
    const windowA = await createSession();
    const windowB = await createSession();
    const streamA = await openEventStream(windowA);
    const streamB = await openEventStream(windowB);

    // Logged out: no cloud provider's models are offered yet. Local providers
    // (Ollama, LM Studio) need no auth and may already be running on this
    // machine, so exclude them — the assertion is about auth-gated models only.
    const before = await request("GET", "/models", { session: windowA });
    const beforeCloud = (before.json.models as { local?: boolean }[]).filter((m) => !m.local);
    expect(beforeCloud).toEqual([]);

    // Connect a provider from window A only.
    const connect = await request("POST", "/auth/apikey", {
      session: windowA,
      body: { provider: "xai", key: "sk-test-key" },
    });
    expect(connect.status).toBe(200);

    // Both windows must be told, because ~/.gg/auth.json is shared. Without the
    // fan-out, window B's picker stayed stale until the session was reopened.
    await waitFor(() => streamA.types.includes("models_change"));
    await waitFor(() => streamB.types.includes("models_change"));

    // And the refetch each window now performs actually returns the new models.
    const after = await request("GET", "/models", { session: windowB });
    const cloudModels = (after.json.models as { provider: string; local?: boolean }[]).filter(
      (m) => !m.local,
    );
    expect(cloudModels.length).toBeGreaterThan(0);
    expect(cloudModels.every((m) => m.provider === "xai")).toBe(true);
  }, 90_000);

  it("marks a key it couldn't check, and still counts the provider as connected", async () => {
    const windowA = await createSession();
    const keyStates = async (): Promise<Record<string, unknown>> => {
      const status = await request("GET", "/auth/status", { session: windowA });
      const list = status.json.providers as {
        value: string;
        connected: boolean;
        keyState?: string;
      }[];
      return Object.fromEntries(list.map((p) => [p.value, [p.connected, p.keyState]]));
    };
    expect((await keyStates()).deepseek).toEqual([false, undefined]);

    // The check is off in this suite, as it is for a provider with none.
    const saved = await request("POST", "/auth/apikey", {
      session: windowA,
      body: { provider: "deepseek", key: "sk-test-key" },
    });
    expect(saved.json).toEqual({ ok: true, checked: false });
    expect((await keyStates()).deepseek).toEqual([true, "unchecked"]);

    // A key saved before the mark existed has none, and reads as plain.
    const authFile = path.join(tmpHome, ".gg", "auth.json");
    const stored = JSON.parse(await fs.readFile(authFile, "utf-8")) as Record<
      string,
      Record<string, unknown>
    >;
    expect(stored.deepseek?.unchecked).toBe(true);
    delete stored.deepseek!.unchecked;
    await fs.writeFile(authFile, JSON.stringify(stored));
    await waitFor(
      async () => (await keyStates()).deepseek?.toString() === [true, undefined].toString(),
    );

    // A key the provider refused mid-chat is set aside: not connected, and
    // the status says so with the time, without ever carrying the key.
    stored["refused:deepseek"] = { ...stored.deepseek!, refusedAt: 1_700_000_000_000 };
    delete stored.deepseek;
    await fs.writeFile(authFile, JSON.stringify(stored));
    await waitFor(
      async () => (await keyStates()).deepseek?.toString() === [false, "refused"].toString(),
    );
    const status = await request("GET", "/auth/status", { session: windowA });
    const deepseek = (status.json.providers as Record<string, unknown>[]).find(
      (p) => p.value === "deepseek",
    );
    expect(deepseek?.keyRefusedAt).toBe(1_700_000_000_000);
    expect(deepseek?.keyCheckable).toBe(true);
    // The key form's "Get a key" link comes from the host's list.
    expect(deepseek?.apiKeyUrl).toBe("https://platform.deepseek.com/api_keys");
    expect(JSON.stringify(status.json)).not.toContain("sk-test-key");

    // Remove key deletes it, and the provider is plainly not connected again.
    const removed = await request("POST", "/auth/key/remove", {
      session: windowA,
      body: { provider: "deepseek" },
    });
    expect(removed.json).toEqual({ ok: true, removed: true });
    expect((await keyStates()).deepseek).toEqual([false, undefined]);

    // Where no check can tell anything about the key, the status says so.
    const now = JSON.parse(await fs.readFile(authFile, "utf-8")) as Record<string, unknown>;
    now["refused:sakana"] = { accessToken: "sk-sakana", refreshToken: "", expiresAt: 0 };
    now["refused:minimax"] = { accessToken: "sk-api-payg", refreshToken: "", expiresAt: 0 };
    await fs.writeFile(authFile, JSON.stringify(now));
    await waitFor(
      async () => (await keyStates()).sakana?.toString() === [false, "refused"].toString(),
    );
    const after = (await request("GET", "/auth/status", { session: windowA })).json
      .providers as Record<string, unknown>[];
    expect(after.find((p) => p.value === "sakana")?.keyCheckable).toBe(false);
    expect(after.find((p) => p.value === "minimax")?.keyCheckable).toBe(false);
  }, 90_000);

  it("closes the login modal in every window via auth_done", async () => {
    const windowA = await createSession();
    const windowB = await createSession();
    const streamA = await openEventStream(windowA);
    const streamB = await openEventStream(windowB);

    await request("POST", "/auth/apikey", {
      session: windowA,
      body: { provider: "xai", key: "sk-test-key" },
    });

    // auth_done closes the modal; auth_change refreshes the connection dots.
    // A second window sitting on the login screen needs both.
    await waitFor(() => streamA.types.includes("auth_done"));
    await waitFor(() => streamB.types.includes("auth_done"));
    await waitFor(() => streamA.types.includes("auth_change"));
    await waitFor(() => streamB.types.includes("auth_change"));
  }, 90_000);
});

describe("OAuth login across windows", () => {
  /** Stands in for Grok's sign-in server: takes the request and never answers. */
  const issuer = http.createServer(() => {});

  beforeEach(async () => {
    await new Promise<void>((resolve) => issuer.listen(0, "127.0.0.1", resolve));
  });
  afterEach(async () => {
    issuer.closeAllConnections();
    await new Promise((resolve) => issuer.close(resolve));
  });
  async function restartWithGrokStub(): Promise<void> {
    await stopDaemon();
    const { port: stubPort } = issuer.address() as AddressInfo;
    await startDaemon({ XAI_OAUTH_ISSUER: `http://127.0.0.1:${stubPort}` });
  }

  /** Park a ChatGPT sign-in at its "paste the address" step in one window. */
  async function startParkedLogin(
    session: string,
  ): Promise<Awaited<ReturnType<typeof openEventStream>>> {
    const stream = await openEventStream(session);
    const started = await request("POST", "/auth/oauth/start", {
      session,
      body: { provider: "openai" },
    });
    expect(started.status).toBe(202);
    // The flow opens a browser URL, then blocks on the pasted code.
    await waitFor(() => stream.types.includes("auth_need_code"));
    return stream;
  }

  it("lets the user choose another ChatGPT account after disconnecting", async () => {
    const session = await createSession();
    const stream = await openEventStream(session);
    const hostId = "urn:uuid:00000000-0000-4000-8000-000000000001";
    await fs.writeFile(
      path.join(tmpHome, ".gg", "auth.json.kleio-chatgpt"),
      JSON.stringify({
        hostId,
        registrations: [{ clientId: "old-client", subject: "old-account" }],
      }),
    );
    const started = await request("POST", "/auth/oauth/start", {
      session,
      body: { provider: "openai" },
    });
    expect(started.status).toBe(202);
    await waitFor(() => stream.types.includes("auth_need_code"));
    const params = new URL(String(stream.frames.find((f) => f.type === "auth_url")?.data?.url))
      .searchParams;
    expect(params.get("client_id")).toBe("dynamic_agent_client");
    expect(params.get("ext_agent_host_id")).toBe(hostId);
    await request("POST", "/auth/oauth/cancel", { session, body: { provider: "openai" } });
  }, 90_000);

  it("keeps login progress in the window that started it", async () => {
    const windowA = await createSession();
    const windowB = await createSession();
    const streamB = await openEventStream(windowB);
    const streamA = await startParkedLogin(windowA);

    expect(streamA.types).toContain("auth_url");
    expect(streamA.types).toContain("auth_need_code");
    // Window B never pressed Connect — opening its browser or prompting it for
    // a code it does not have would be nonsense. Progress stays scoped.
    expect(streamB.types).not.toContain("auth_url");
    expect(streamB.types).not.toContain("auth_need_code");
  }, 90_000);

  /** The `auth_error` frames a window has received. */
  function authErrors(stream: {
    frames: { type: string; data?: Record<string, unknown> }[];
  }): Record<string, unknown>[] {
    return stream.frames.filter((f) => f.type === "auth_error").map((f) => f.data ?? {});
  }

  function count(stream: { types: string[] }, type: string): number {
    return stream.types.filter((t) => t === type).length;
  }

  async function signInOf(session: string): Promise<unknown> {
    return (await request("GET", "/auth/status", { session })).json.signIn;
  }

  it("lets the newest sign-in win across two windows, and tells the older window why", async () => {
    const windowA = await createSession();
    const windowB = await createSession();
    const streamA = await startParkedLogin(windowA);

    // Two flows for one provider would race two token exchanges into the same
    // auth.json entry. The older one is stopped rather than the newer refused:
    // a sign-in nobody is finishing must never block the next one.
    const streamB = await openEventStream(windowB);
    const second = await request("POST", "/auth/oauth/start", {
      session: windowB,
      body: { provider: "openai" },
    });
    expect(second.status).toBe(202);
    await waitFor(() => streamB.types.includes("auth_need_code"));
    await waitFor(() => authErrors(streamA).length > 0);

    expect(authErrors(streamA)).toEqual([
      {
        provider: "openai",
        reason: "replaced",
        message: "Sign-in was started again in another window.",
      },
    ]);
    expect(authErrors(streamB)).toEqual([]);
    expect(await signInOf(windowA)).toBeNull();
    expect(await signInOf(windowB)).toBe("openai");
  }, 90_000);

  it("lets the newest sign-in win in one window, with nothing to report", async () => {
    await restartWithGrokStub();
    const windowA = await createSession();
    const stream = await startParkedLogin(windowA);

    const again = await request("POST", "/auth/oauth/start", {
      session: windowA,
      body: { provider: "openai" },
    });
    // Never "a login is already in progress".
    expect(again.status).toBe(202);
    await waitFor(() => count(stream, "auth_need_code") === 2);
    expect(await signInOf(windowA)).toBe("openai");

    // A different provider replaces it too: the window has moved on.
    const other = await request("POST", "/auth/oauth/start", {
      session: windowA,
      body: { provider: "xai" },
    });
    expect(other.status).toBe(202);
    await waitFor(async () => (await signInOf(windowA)) === "xai");
    // The window replaced its own sign-in: there is no error to show it.
    expect(authErrors(stream).filter((e) => e.reason === "replaced")).toEqual([]);
    await request("POST", "/auth/oauth/cancel", { session: windowA, body: {} });
  }, 90_000);

  it("cancels a sign-in that is waiting, so the next one starts at once", async () => {
    const windowA = await createSession();
    expect(await signInOf(windowA)).toBeNull();
    const stream = await startParkedLogin(windowA);
    expect(await signInOf(windowA)).toBe("openai");

    // A late cancel for some other provider must not stop this one.
    const wrong = await request("POST", "/auth/oauth/cancel", {
      session: windowA,
      body: { provider: "xai" },
    });
    expect(wrong.json).toEqual({ ok: true, cancelled: false });
    expect(await signInOf(windowA)).toBe("openai");

    const cancelled = await request("POST", "/auth/oauth/cancel", {
      session: windowA,
      body: { provider: "openai" },
    });
    expect(cancelled.json).toEqual({ ok: true, cancelled: true });
    await waitFor(() => authErrors(stream).length > 0);
    expect(authErrors(stream)).toEqual([
      { provider: "openai", reason: "cancelled", message: "Sign-in cancelled." },
    ]);
    expect(await signInOf(windowA)).toBeNull();

    // Before cancel existed, this start answered 409 until the app was restarted.
    const next = await request("POST", "/auth/oauth/start", {
      session: windowA,
      body: { provider: "openai" },
    });
    expect(next.status).toBe(202);
    await waitFor(() => count(stream, "auth_need_code") === 2);

    // Cancelling with nothing running is not an error: a closing window calls it.
    await request("POST", "/auth/oauth/cancel", { session: windowA, body: {} });
    await waitFor(async () => (await signInOf(windowA)) === null);
    const idle = await request("POST", "/auth/oauth/cancel", { session: windowA });
    expect(idle.status).toBe(200);
    expect(idle.json).toEqual({ ok: true, cancelled: false });
  }, 90_000);

  it("refuses a pasted code once the sign-in has been cancelled", async () => {
    const windowA = await createSession();
    await startParkedLogin(windowA);
    await request("POST", "/auth/oauth/cancel", { session: windowA, body: {} });
    await waitFor(async () => (await signInOf(windowA)) === null);

    const late = await request("POST", "/auth/oauth/code", {
      session: windowA,
      body: { code: "code=anything&state=state" },
    });
    expect(late.status).toBe(409);
  }, 90_000);

  it("stops a window's sign-in when the window's session is disposed", async () => {
    const windowA = await createSession();
    await startParkedLogin(windowA);

    const gone = await request("DELETE", `/session/${windowA}`);
    expect(gone.status).toBe(200);

    // The window is gone, so the outcome is read from the sidecar's own log.
    const logFile = path.join(tmpHome, ".gg", "gg-app-sidecar.log");
    const ended = (): Promise<boolean> =>
      fs.readFile(logFile, "utf-8").then(
        (text) => /sign-in ended.*openai.*cancelled/.test(text),
        () => false,
      );
    await waitFor(ended);
  }, 90_000);

  it("ends a sign-in nobody finishes at the time limit", async () => {
    await stopDaemon();
    await startDaemon({ GG_APP_SIGN_IN_LIMIT_MS: "1500" });
    const windowA = await createSession();
    const stream = await startParkedLogin(windowA);

    await waitFor(() => authErrors(stream).length > 0);
    expect(authErrors(stream)).toEqual([
      {
        provider: "openai",
        reason: "timeout",
        message: "The sign-in ran out of time. Try again.",
      },
    ]);
    expect(await signInOf(windowA)).toBeNull();

    const next = await request("POST", "/auth/oauth/start", {
      session: windowA,
      body: { provider: "openai" },
    });
    expect(next.status).toBe(202);
  }, 90_000);

  it("allows a different provider to log in concurrently", async () => {
    await restartWithGrokStub();
    const windowA = await createSession();
    const windowB = await createSession();
    await startParkedLogin(windowA);

    // The guard is per provider, not a global lock: connecting ChatGPT in
    // one window must not block connecting Grok in another.
    const other = await request("POST", "/auth/oauth/start", {
      session: windowB,
      body: { provider: "xai" },
    });
    expect(other.status).toBe(202);
  }, 90_000);

  it("reports a failed login only to the window that attempted it", async () => {
    const windowA = await createSession();
    const windowB = await createSession();
    const streamB = await openEventStream(windowB);
    const streamA = await startParkedLogin(windowA);

    // A malformed code fails the state check locally — no network needed.
    const sent = await request("POST", "/auth/oauth/code", {
      session: windowA,
      body: { code: "code=bogus&state=mismatch" },
    });
    expect(sent.status).toBe(200);
    await waitFor(() => streamA.types.includes("auth_error"));

    // Window B attempted nothing, so it has no failure to report. Its modal
    // correctly still offers to connect.
    expect(streamB.types).not.toContain("auth_error");
  }, 90_000);

  it("frees the provider again after a failed login", async () => {
    const windowA = await createSession();
    const windowB = await createSession();
    const streamA = await startParkedLogin(windowA);

    await request("POST", "/auth/oauth/code", {
      session: windowA,
      body: { code: "code=bogus&state=mismatch" },
    });
    await waitFor(() => streamA.types.includes("auth_error"));

    // A failed attempt must release the daemon-wide guard, or the provider
    // would be permanently unloggable until the app restarts.
    const retry = await request("POST", "/auth/oauth/start", {
      session: windowB,
      body: { provider: "openai" },
    });
    expect(retry.status).toBe(202);
  }, 90_000);
});

/**
 * Providers that accept subscription OAuth AND an API key (Kimi, Grok) hold two
 * independent credentials. The app renders a per-method comparison and per-method
 * disconnect from this payload, so a single "connected" bit is not enough.
 */
describe("dual-auth providers (OAuth + API key)", () => {
  async function providerStatus(session: string, value: string): Promise<Record<string, unknown>> {
    const res = await request("GET", "/auth/status", { session });
    expect(res.status).toBe(200);
    const providers = res.json.providers as Record<string, unknown>[];
    const found = providers.find((p) => p.value === value);
    expect(found).toBeDefined();
    return found!;
  }

  it("offers Grok both methods, with guidance and the priority rule", async () => {
    const session = await createSession();
    const xai = await providerStatus(session, "xai");

    expect(xai.methods).toEqual(["oauth", "apikey"]);
    expect(xai.connected).toBe(false);
    expect(xai.connectedMethods).toEqual([]);
    // The UI cannot invent this copy — the choice changes what the user is billed.
    const guidance = xai.methodGuidance as { method: string; billing: string }[];
    expect(guidance.map((g) => g.method)).toEqual(["oauth", "apikey"]);
    expect(String(xai.priorityNote)).toMatch(/first/i);
  }, 90_000);

  it("reports which method is connected and which one requests will use", async () => {
    const session = await createSession();
    await request("POST", "/auth/apikey", {
      session,
      body: { provider: "xai", key: "xai-test-key" },
    });

    const xai = await providerStatus(session, "xai");
    expect(xai.connected).toBe(true);
    // Key only: it is both connected and active, and OAuth is still on offer.
    expect(xai.connectedMethods).toEqual(["apikey"]);
    expect(xai.activeMethod).toBe("apikey");
    expect(xai.oauthExhaustedUntil).toBeUndefined();
  }, 90_000);

  it("disconnects one method without dropping the other", async () => {
    const session = await createSession();
    // Write both credentials directly: an OAuth login needs a real browser, and
    // what matters here is the two-credential state the app has to manage.
    await fs.writeFile(
      path.join(tmpHome, ".gg", "auth.json"),
      JSON.stringify({
        xai: { accessToken: "key", refreshToken: "", expiresAt: Date.now() + 1_000_000 },
        "xai-oauth": {
          accessToken: "oauth",
          refreshToken: "r",
          expiresAt: Date.now() + 1_000_000,
          baseUrl: "https://cli-chat-proxy.grok.com/v1",
        },
      }),
    );

    const both = await providerStatus(session, "xai");
    expect(both.connectedMethods).toEqual(["oauth", "apikey"]);
    // Both on file → the subscription is what actually gets used.
    expect(both.activeMethod).toBe("oauth");

    // Dropping a spent API key must not sign the user out of the subscription.
    const out = await request("POST", "/auth/logout", {
      session,
      body: { provider: "xai", method: "apikey" },
    });
    expect(out.status).toBe(200);

    const after = await providerStatus(session, "xai");
    expect(after.connectedMethods).toEqual(["oauth"]);
    expect(after.connected).toBe(true);
  }, 90_000);

  it("says whether Ollama is installed on the host, looked up on every ask", async () => {
    const session = await createSession();
    const installed = async (): Promise<unknown> =>
      ((await request("GET", "/local", { session })).json.ollama as { installed?: unknown })
        ?.installed;
    // The daemon runs with this test's environment and the temp home.
    const expected = ollamaInstalled({ env: { ...process.env, HOME: tmpHome }, home: tmpHome });
    expect(await installed()).toBe(expected);

    // Where this machine has no Ollama, installing it shows without a restart.
    if (!expected && process.platform === "darwin") {
      await fs.mkdir(path.join(tmpHome, "Applications", "Ollama.app"), { recursive: true });
      expect(await installed()).toBe(true);
    }
  }, 90_000);

  // Gemini is hidden (gg-core hidden-providers.ts): Google no longer serves
  // personal accounts over sign-in. Restore the dual-method test from git
  // history ("adds a Gemini API key beside the Google sign-in") when un-hiding.
  it("hides Gemini from the provider list and the model picker, even with a login on disk", async () => {
    const session = await createSession();
    await fs.writeFile(
      path.join(tmpHome, ".gg", "auth.json"),
      JSON.stringify({
        gemini: { accessToken: "oauth", refreshToken: "r", expiresAt: Date.now() + 1_000_000 },
        "gemini-api": { accessToken: "k", refreshToken: "", expiresAt: Date.now() + 1_000_000 },
      }),
    );
    const status = await request("GET", "/auth/status", { session });
    expect(status.status).toBe(200);
    const values = (status.json.providers as { value: string }[]).map((p) => p.value);
    expect(values).not.toContain("gemini");
    expect(values).toContain("xai");

    const models = await request("GET", "/models", { session });
    const providers = (models.json.models as { provider: string }[]).map((m) => m.provider);
    expect(providers).not.toContain("gemini");
  }, 90_000);

  it("counts a stale Ollama credential only while Ollama serves models", async () => {
    const session = await createSession();
    await fs.writeFile(
      path.join(tmpHome, ".gg", "auth.json"),
      JSON.stringify({
        "local:ollama": {
          accessToken: "local",
          refreshToken: "",
          expiresAt: Date.now() + 1_000_000,
          baseUrl: "http://127.0.0.1:11434/v1",
        },
      }),
    );
    // Holds whether or not this machine happens to be running Ollama.
    const local = await request("POST", "/local/scan", { session });
    const ollama = (
      local.json.endpoints as { id: string; reachable: boolean; models: unknown[] }[]
    ).find((e) => e.id === "ollama");
    const status = await request("GET", "/auth/status", { session });
    expect(status.json.localConnected).toBe(Boolean(ollama?.reachable && ollama.models.length));
  }, 90_000);

  it("counts a user-added local endpoint as connected without listing it as a tile", async () => {
    const session = await createSession();
    const added = await request("POST", "/local/endpoints", {
      session,
      body: { baseUrl: "http://127.0.0.1:9/v1", label: "Offline GW", apiKey: "sk-gateway" },
    });
    expect(added.status).toBe(200);
    const status = await request("GET", "/auth/status", { session });
    expect(status.status).toBe(200);
    expect(status.json.localConnected).toBe(true);
    const providers = status.json.providers as { value: string; connected: boolean }[];
    expect(providers.map((p) => p.value)).not.toContain("local");
    expect(providers.some((p) => p.connected)).toBe(false);
  }, 90_000);
});

describe("saved local model across restarts", () => {
  it("restores a local-only user's saved model once discovery finds it", async () => {
    // The gateway must be the first usable model, even on a Mac running Ollama.
    const fixture = new URL("./__fixtures__/unconfirmed-ollama.mjs", import.meta.url);
    const env = {
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${fixture.href}`.trim(),
    };
    await stopDaemon();
    await startDaemon(env);
    const gateway = http.createServer((req, res) => {
      res.writeHead(req.url === "/v1/models" ? 200 : 404, { "content-type": "application/json" });
      res.end(req.url === "/v1/models" ? JSON.stringify({ data: [{ id: "free-model" }] }) : "{}");
    });
    await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
    const gatewayPort = (gateway.address() as { port: number }).port;
    try {
      let session = await createSession();
      const added = await request("POST", "/local/endpoints", {
        session,
        body: { baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, label: "GW" },
      });
      expect(added.status).toBe(200);
      const saved = `local/${(added.json.endpoint as { id: string }).id}/free-model`;
      const chat = await request("POST", "/session", { body: { mode: "chat", cwd: tmpProject } });
      expect(
        (await request("GET", "/state", { session: String(chat.json.sessionId) })).json.model,
      ).toBe(saved);
      expect((await request("POST", "/model", { session, body: { model: saved } })).status).toBe(
        200,
      );

      const running = daemon!;
      await new Promise<void>((resolve) => {
        running.once("close", () => resolve());
        running.kill("SIGKILL");
      });
      await startDaemon(env);
      session = await createSession();

      // Boot picks a model before discovery; the saved one returns after the scan.
      let model = "";
      for (const deadline = Date.now() + 15_000; model !== saved && Date.now() < deadline;) {
        model = String((await request("GET", "/state", { session })).json.model);
        if (model !== saved) await new Promise((r) => setTimeout(r, 100));
      }
      expect(model).toBe(saved);
    } finally {
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
    }
  }, 90_000);
});

describe("starting a goal by typing", () => {
  it("starts a briefing goal when the user types to start it, not when they ask (#133)", async () => {
    const session = await createSession();
    const created = await request("POST", "/goals", {
      session,
      body: { name: "Typed start", goal: "Write hello.txt", context: [tmpProject] },
    });
    expect(created.status).toBe(200);
    const goalDir = path.join(tmpHome, ".gg", "goals", (created.json.goal as { id: string }).id);
    const opened = await request("POST", "/session", { body: { mode: "code", cwd: goalDir } });
    const goalSession = opened.json.sessionId as string;
    const startedAt = async (): Promise<unknown> =>
      (
        JSON.parse(await fs.readFile(path.join(goalDir, "goal.json"), "utf8")) as {
          startedAt?: unknown;
        }
      ).startedAt;

    await request("POST", "/prompt", {
      session: goalSession,
      body: { text: "Should we start the goal now?" },
    });
    expect(await startedAt()).toBeUndefined();

    await request("POST", "/prompt", {
      session: goalSession,
      body: { text: "Start the goal now" },
    });
    expect(typeof (await startedAt())).toBe("string");
  }, 90_000);
});

describe("a new window after picking a local model", () => {
  it("opens on the saved local model in a folder it has never seen (#133)", async () => {
    const gateway = http.createServer((req, res) => {
      res.writeHead(req.url === "/v1/models" ? 200 : 404, { "content-type": "application/json" });
      res.end(req.url === "/v1/models" ? JSON.stringify({ data: [{ id: "free-model" }] }) : "{}");
    });
    await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
    const gatewayPort = (gateway.address() as { port: number }).port;
    const otherFolder = await fs.mkdtemp(path.join(os.tmpdir(), "other-folder-"));
    try {
      let session = await createSession();
      const added = await request("POST", "/local/endpoints", {
        session,
        body: { baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, label: "GW" },
      });
      const saved = `local/${(added.json.endpoint as { id: string }).id}/free-model`;
      expect((await request("POST", "/model", { session, body: { model: saved } })).status).toBe(
        200,
      );

      const running = daemon!;
      await new Promise<void>((resolve) => {
        running.once("close", () => resolve());
        running.kill("SIGKILL");
      });
      await startDaemon();
      // A goal window, or any project opened for the first time, has no per-folder pick.
      const opened = await request("POST", "/session", {
        body: { mode: "code", cwd: otherFolder },
      });
      expect(opened.status).toBe(200);
      session = opened.json.sessionId as string;

      let model = "";
      for (const deadline = Date.now() + 15_000; model !== saved && Date.now() < deadline;) {
        model = String((await request("GET", "/state", { session })).json.model);
        if (model !== saved) await new Promise((r) => setTimeout(r, 100));
      }
      expect(model).toBe(saved);
    } finally {
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
      // The daemon still has a session (and its git polls) in this folder:
      // Windows refuses to remove it until those handles close.
      await removeWhenReleased(otherFolder);
    }
  }, 90_000);
});

describe("a run started right at boot", () => {
  it("waits for the saved local model instead of running on the fallback (#133)", async () => {
    const chatModels: string[] = [];
    let slowModels = false;
    const gateway = http.createServer((req, res) => {
      if (req.url === "/v1/models") {
        // Slower than the prompt below, like a goal's kickoff beating the scan.
        setTimeout(
          () => {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ data: [{ id: "free-model" }] }));
          },
          slowModels ? 700 : 0,
        );
        return;
      }
      if (req.url === "/v1/chat/completions") {
        let body = "";
        req.on("data", (chunk: Buffer) => (body += chunk.toString()));
        req.on("end", () => {
          chatModels.push(String((JSON.parse(body) as { model?: unknown }).model));
          res.writeHead(200, { "content-type": "text/event-stream" });
          const chunk = (d: unknown): void => void res.write(`data: ${JSON.stringify(d)}\n\n`);
          chunk({ id: "x", choices: [{ index: 0, delta: { role: "assistant", content: "ok" } }] });
          chunk({ id: "x", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
          res.end("data: [DONE]\n\n");
        });
        return;
      }
      res.writeHead(404).end("{}");
    });
    await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
    const gatewayPort = (gateway.address() as { port: number }).port;
    try {
      let session = await createSession();
      const added = await request("POST", "/local/endpoints", {
        session,
        body: { baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, label: "GW" },
      });
      const saved = `local/${(added.json.endpoint as { id: string }).id}/free-model`;
      expect((await request("POST", "/model", { session, body: { model: saved } })).status).toBe(
        200,
      );

      const running = daemon!;
      await new Promise<void>((resolve) => {
        running.once("close", () => resolve());
        running.kill("SIGKILL");
      });
      slowModels = true;
      await startDaemon();
      session = await createSession();
      expect((await request("POST", "/prompt", { session, body: { text: "hi" } })).status).toBe(
        202,
      );

      for (const deadline = Date.now() + 15_000; chatModels.length === 0;) {
        if (Date.now() > deadline) throw new Error("the prompt never reached the local model");
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(chatModels[0]).toBe("free-model");
    } finally {
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
    }
  }, 90_000);
});

it("validates and shares TLDR across Code windows, including reconnects", async () => {
  const session = await createSession();
  const other = await createSession();
  const stream = await openEventStream(other);
  expect((await request("GET", "/state", { session })).json.tldr).toBe(false);
  expect((await request("POST", "/tldr", { session, body: { enabled: "false" } })).status).toBe(
    400,
  );
  expect((await request("POST", "/tldr", { session, body: { enabled: true } })).json).toEqual({
    tldr: true,
  });
  await waitFor(() => stream.frames.some((f) => f.type === "tldr" && f.data?.tldr === true));
  expect((await request("GET", "/state", { session: other })).json.tldr).toBe(true);
  const chat = (await request("POST", "/session", { body: { mode: "chat", cwd: tmpProject } })).json
    .sessionId as string;
  expect((await request("GET", "/state", { session: chat })).json).not.toHaveProperty("tldr");
});

describe("login-specific models", () => {
  it("shares the refreshed ChatGPT catalog across paired clients, switch and reopen", async () => {
    await stopDaemon();
    const fixture = path.join(tmpHome, "models.cjs");
    await fs.writeFile(
      fixture,
      `
      globalThis.fetch = async (url, init) => {
        if (String(url) !== "https://api.openai.com/v1/models") throw new Error("offline");
        const fast = new Headers(init.headers).get("authorization") === "Bearer eligible";
        return Response.json({ models: [
          {slug: "gpt-6.2-astra", visibility: fast ? "list" : "hidden", service_tiers: [{id: "priority"}]},
          {slug: "gpt-6.2-sol", visibility: "list"},
        ] });
      };
    `,
    );
    await startDaemon({ NODE_OPTIONS: `--require "${fixture.replaceAll("\\", "/")}"` });
    const a = await createSession();
    const b = await createSession();
    const file = path.join(tmpHome, ".gg", "auth.json");
    const connect = (subject: string) =>
      fs.writeFile(
        file,
        JSON.stringify({
          openai: {
            accountId: `chatgpt:${subject}`,
            accessToken: subject,
            refreshToken: "offline",
            expiresAt: Date.now() + 3_600_000,
            chatgpt: {
              subject,
              clientId: "test",
              scopes: ["chatgpt.tokens.use.direct"],
              models: ["gpt-6-luna"],
            },
          },
        }),
      );
    const list = async (session: string) =>
      (
        (await request("GET", "/models", { session })).json.models as {
          provider: string;
          id: string;
        }[]
      )
        .filter((m) => m.provider === "openai")
        .map((m) => m.id);
    const model = "gpt-6.2-astra-fast";
    await connect("eligible");
    const [first, second] = await Promise.all([list(a), list(b)]);
    expect(first).toEqual(["gpt-6.2-astra", model, "gpt-6.2-sol"]);
    expect(second).toEqual(first);
    expect((await request("POST", "/model", { session: b, body: { model } })).status).toBe(200);
    const reopened = await createSession();
    expect((await request("GET", "/state", { session: reopened })).json.model).toBe(model);
    await connect("restricted");
    expect(await list(a)).toEqual(["gpt-6.2-sol"]);
    expect(await list(b)).toEqual(["gpt-6.2-sol"]);
    for (const id of [model, "gpt-6.2-astra", "gpt-6.2-sol-fast"]) {
      expect((await request("POST", "/model", { session: b, body: { model: id } })).status).toBe(
        409,
      );
      expect(
        (await request("POST", "/session", { body: { mode: "code", cwd: tmpProject, model: id } }))
          .status,
      ).toBe(409);
    }
  }, 90_000);

  it("enforces the same login for the picker, explicit startup, main and Helper", async () => {
    const session = await createSession();
    const key = { accessToken: "offline", refreshToken: "", expiresAt: Date.now() + 86_400_000 };
    const file = path.join(tmpHome, ".gg", "auth.json");
    const login = {
      moonshot: key,
      minimax: {
        ...key,
        accessToken: "sk-cp-offline",
        baseUrl: "https://api.minimax.io/anthropic",
      },
    };
    await fs.writeFile(file, JSON.stringify(login));
    const list = async () =>
      ((await request("GET", "/models", { session })).json.models as { id: string }[]).map(
        (m) => m.id,
      );
    const models = await list();
    expect(models).toEqual(
      expect.arrayContaining(["kimi-k3.1-pro", "kimi-k3", "MiniMax-M4", "MiniMax-M3.1-Flash"]),
    );
    for (const model of ["kimi-for-coding", "MiniMax-M3", "glm-5.4"]) {
      expect(models).not.toContain(model);
      for (const route of ["/model", "/ken/model"])
        expect((await request("POST", route, { session, body: { model } })).status).toBe(409);
      expect(
        (await request("POST", "/session", { body: { mode: "chat", cwd: tmpProject, model } }))
          .status,
      ).toBe(409);
    }
    await fs.writeFile(
      file,
      JSON.stringify({
        ...login,
        "moonshot-oauth": {
          ...key,
          refreshToken: "mock",
          baseUrl: "https://api.kimi.com/coding/v1",
        },
      }),
    );
    expect(await list()).toContain("kimi-for-coding");
    const pin = await request("POST", "/ken/model", {
      session,
      body: { model: "kimi-for-coding" },
    });
    expect(pin.json).toMatchObject({ kenModel: "kimi-for-coding", kenModelOverride: true });
    const events = await openEventStream(session);
    expect((await request("GET", "/state", { session })).json).toMatchObject({
      model: "claude-sonnet-5-6",
      requiresThinking: true,
      thinkingLevel: "medium",
    });
    const change = await request("POST", "/model", { session, body: { model: "kimi-k3.1-pro" } });
    expect(change.json).toMatchObject({
      requiresThinking: true,
      thinkingLevel: "high",
      supportedThinkingLevels: ["low", "high", "max"],
    });
    await waitFor(() => events.types.includes("model_change"));
    expect(events.frames.find((f) => f.type === "model_change")?.data).toMatchObject({
      requiresThinking: true,
      model: "kimi-k3.1-pro",
    });
    for (const thinkingLevel of ["max", "low"]) {
      expect((await request("POST", "/thinking", { session })).json).toMatchObject({
        requiresThinking: true,
        thinkingLevel,
      });
    }
    const state = (await request("GET", "/state", { session })).json;
    expect(state).not.toHaveProperty("cacheExpiry");
    expect(events.types).not.toContain("cache_expiry");
    expect(state).toMatchObject({ requiresThinking: true, kenModel: "kimi-for-coding" });
    const reconnect = await openEventStream(session);
    await waitFor(() => reconnect.types.includes("ready"));
    expect(reconnect.frames.find((f) => f.type === "ready")?.data).toMatchObject({
      requiresThinking: true,
      thinkingLevel: "low",
    });
  }, 90_000);
  it("resolves retired main and Helper picks without rewriting saved preferences", async () => {
    await stopDaemon();
    const pref = { provider: "moonshot", model: "kimi-k2.7-code", thinkingEnabled: false };
    const file = path.join(tmpHome, ".gg", "gg-app.json");
    const saved = JSON.stringify({
      projectModels: { [path.resolve(tmpProject)]: pref },
      kenModels: { [path.resolve(tmpProject)]: pref },
    });
    await fs.writeFile(file, saved);
    await fs.writeFile(
      path.join(tmpHome, ".gg", "auth.json"),
      JSON.stringify({
        moonshot: { accessToken: "offline", refreshToken: "", expiresAt: Date.now() + 86_400_000 },
      }),
    );
    await startDaemon();
    const session = await createSession();
    expect((await request("GET", "/state", { session })).json).toMatchObject({
      model: "kimi-k3.1-pro",
      thinkingLevel: "max",
      kenModel: "kimi-k3.1-pro",
      kenModelOverride: true,
    });
    expect(await fs.readFile(file, "utf-8")).toBe(saved);
  }, 90_000);
});

it("returns retryable model and Helper errors without stealing another settings writer's lock", async () => {
  await fs.writeFile(
    path.join(tmpHome, ".gg", "auth.json"),
    JSON.stringify({
      moonshot: { accessToken: "offline", refreshToken: "", expiresAt: Date.now() + 86_400_000 },
    }),
  );
  const session = await createSession();
  const lock = path.join(tmpHome, ".gg", "gg-app.json.lock");
  const owner = JSON.stringify({ pid: process.pid, timestamp: Date.now() });
  await fs.writeFile(lock, owner, { flag: "wx" });
  const responses = await Promise.all(
    ["/model", "/ken/model"].map((route) =>
      request("POST", route, { session, body: { model: "kimi-k3.1-pro" } }),
    ),
  );
  for (const response of responses) {
    expect(response.status).toBe(503);
    expect(response.json.error).toMatch(/try again/i);
  }
  expect(await fs.readFile(lock, "utf8")).toBe(owner);
  expect((await request("GET", "/state", { session })).json.kenModelOverride).toBe(false);
}, 90_000);
