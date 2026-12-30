/**
 * Claude in a real session, from auth.json to the socket: a loopback server
 * stands in for the API and every other connection is refused, so a request
 * that shouldn't be made fails the test wherever it comes from.
 */
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatChatError } from "@kleio/ai";
import { blockNetwork, type NetworkBlock } from "../test-support/block-network.js";
import { useFakeHome } from "../test-support/fake-home.js";
import { AuthStorage } from "./auth-storage.js";
import type * as McpModule from "./mcp/index.js";
import { completeOnce } from "./one-shot-complete.js";

vi.mock("./mcp/index.js", async () => {
  const actual = await vi.importActual<typeof McpModule>("./mcp/index.js");
  return {
    ...actual,
    MCPClientManager: vi.fn(function MCPClientManagerMock() {
      return { connectAll: vi.fn(async () => []), dispose: vi.fn(async () => {}) };
    }),
  };
});

const MODEL = "claude-opus-5-6";
const FAR = 4_000_000_000_000;
const token = (kind: string, name: string): string => ["sk", "ant", kind, name].join("-");
/** Long expired, so anything that still refreshed sign-ins would try to. */
const SIGN_IN = {
  accessToken: token("oat01", "synthetic"),
  refreshToken: token("ort01", "synthetic"),
  expiresAt: 1,
};
const key = (name: string): Record<string, unknown> => ({
  accessToken: token("api03", name),
  refreshToken: "",
  expiresAt: FAR,
  baseUrl: origin,
});

interface Received {
  headers: http.IncomingHttpHeaders;
  body: { system?: unknown; messages?: { role: string; content: unknown }[] };
}

let restoreHome: () => void;
let home: string;
let project: string;
let authFile: string;
let network: NetworkBlock;
let server: http.Server;
let origin: string;
let received: Received[];
let replies: ((res: http.ServerResponse) => void)[];

const event = (e: Record<string, unknown>): string =>
  `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`;
function answer(block: Record<string, unknown>, delta: Record<string, unknown>, reason: string) {
  return (res: http.ServerResponse): void => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      event({
        type: "message_start",
        message: { id: "m", role: "assistant", content: [], usage: { input_tokens: 7 } },
      }) +
        event({ type: "content_block_start", index: 0, content_block: block }) +
        event({ type: "content_block_delta", index: 0, delta }) +
        event({ type: "content_block_stop", index: 0 }) +
        event({
          type: "message_delta",
          delta: { stop_reason: reason },
          usage: { output_tokens: 3 },
        }) +
        event({ type: "message_stop" }),
    );
  };
}
const says = (text: string) =>
  answer({ type: "text", text: "" }, { type: "text_delta", text }, "end_turn");
const reads = (file: string) =>
  answer(
    { type: "tool_use", id: "t1", name: "read", input: {} },
    { type: "input_json_delta", partial_json: JSON.stringify({ file_path: file }) },
    "tool_use",
  );
const refuses = (res: http.ServerResponse): void => {
  res.writeHead(401, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      type: "error",
      error: { type: "authentication_error", message: "invalid x-api-key" },
    }),
  );
};

const save = (data: Record<string, unknown>): Promise<void> =>
  fs.writeFile(authFile, JSON.stringify(data));
const saved = async (): Promise<Record<string, unknown>> =>
  JSON.parse(await fs.readFile(authFile, "utf-8")) as Record<string, unknown>;
const keysSent = (): unknown[] => received.map((r) => r.headers["x-api-key"]);

async function openSession() {
  const { AgentSession } = await import("./agent-session.js");
  const session = new AgentSession({
    provider: "anthropic",
    model: MODEL,
    cwd: project,
    systemPrompt: "You are Kleio Coder.",
    transient: true,
    selfCorrectionHooks: false,
  });
  await session.initialize();
  return session;
}
const failure = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error,
  );

beforeEach(async () => {
  for (const name of ["API_KEY", "AUTH_TOKEN", "BASE_URL", "CUSTOM_HEADERS"])
    vi.stubEnv(`ANTHROPIC_${name}`, undefined);
  home = await fs.mkdtemp(path.join(os.tmpdir(), "anthropic-key-home-"));
  project = await fs.mkdtemp(path.join(os.tmpdir(), "anthropic-key-project-"));
  restoreHome = useFakeHome(home);
  await fs.mkdir(path.join(home, ".gg"), { recursive: true });
  authFile = path.join(home, ".gg", "auth.json");
  network = blockNetwork();
  received = [];
  replies = [];
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      received.push({ headers: req.headers, body: JSON.parse(raw || "{}") as Received["body"] });
      (replies.shift() ?? says("Hello there"))(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  network.restore();
  vi.unstubAllEnvs();
  restoreHome();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(home, { recursive: true, force: true });
  await fs.rm(project, { recursive: true, force: true });
  expect(network.attempts).toEqual([]);
});

describe("Claude with only an old sign-in on file", () => {
  it("asks for an API key, sends nothing and leaves the sign-in as it was", async () => {
    // Pointed at the server, so using it at all would show up there.
    await save({ anthropic: { ...SIGN_IN, baseUrl: origin } });
    const before = await fs.readFile(authFile, "utf-8");
    const session = await openSession();
    try {
      const thrown = await failure(session.prompt("hi"));
      expect(String(thrown)).toContain("Kleio no longer uses Claude sign-ins.");
      expect(formatChatError(thrown)).toMatchObject({
        headline: "Claude needs an Anthropic API key",
        guidance: expect.stringMatching(/AI Providers.*another provider.*separately/),
      });
      await failure(session.compact());
      await failure(session.enhancePrompt("fix bug"));
      await failure(session.prewarm());
    } finally {
      await session.dispose();
    }
    expect(received).toEqual([]);
    expect(await fs.readFile(authFile, "utf-8")).toBe(before);
  });

  it("refuses background work that asks for one reply", async () => {
    await save({ anthropic: { ...SIGN_IN, baseUrl: origin } });
    const auth = new AuthStorage(authFile);
    await auth.load();
    const thrown = await failure(
      completeOnce({
        auth,
        provider: "anthropic",
        model: MODEL,
        prompt: "hi",
        maxTokens: 10,
        timeoutMs: 5_000,
      }),
    );
    expect(String(thrown)).toContain("Claude needs an Anthropic API key");
    expect(received).toEqual([]);
  });

  it("still lets the conversation go on with another provider", async () => {
    await save({ anthropic: SIGN_IN, deepseek: key("deepseek") });
    const session = await openSession();
    try {
      await failure(session.prompt("hi"));
      await session.switchModel("deepseek", "deepseek-v4-pro");
      expect(session.getState()).toMatchObject({ provider: "deepseek" });
      expect(JSON.stringify(session.getMessages())).toContain("hi");
      await expect(session.switchModel("anthropic", MODEL)).rejects.toThrow(/Anthropic API key/);
    } finally {
      await session.dispose();
    }
  });
});

describe("Claude with an API key", () => {
  it("answers and uses tools as Kleio, with the old sign-in untouched beside it", async () => {
    const file = path.join(project, "a.txt");
    await fs.writeFile(file, "the file's own words");
    const stored = { anthropic: SIGN_IN, "anthropic-api": key("main") };
    await save(stored);
    replies = [reads(file), says("Done reading")];
    const session = await openSession();
    try {
      await session.prompt("read a.txt");
      expect(JSON.stringify(session.getMessages().at(-1))).toContain("Done reading");
    } finally {
      await session.dispose();
    }
    expect(keysSent()).toEqual([token("api03", "main"), token("api03", "main")]);
    expect(JSON.stringify(received[1]?.body.messages)).toContain("the file's own words");
    for (const request of received) {
      expect(request.headers["user-agent"]).toBe("KleioCoder/1.0");
      expect(request.headers).not.toHaveProperty("authorization");
      expect(request.headers).not.toHaveProperty("x-app");
      expect(JSON.stringify(request.headers)).not.toMatch(/oauth|claude-code|claude-cli/i);
      expect(JSON.stringify(request.body.system)).not.toMatch(/claude code|official CLI/i);
    }
    expect(await saved()).toEqual(stored);
  });

  it("sets a refused key aside and tries nothing else, not even an older key", async () => {
    await save({ anthropic: key("older"), "anthropic-api": key("main") });
    replies = [refuses];
    const session = await openSession();
    try {
      const thrown = await failure(session.prompt("hi"));
      expect(formatChatError(thrown).headline).toBe("Anthropic refused your API key");
      expect(JSON.stringify([String(thrown), formatChatError(thrown)])).not.toContain("api03");
      expect(String(await failure(session.prompt("again")))).toContain("Anthropic API key");
    } finally {
      await session.dispose();
    }
    expect(keysSent()).toEqual([token("api03", "main")]);
    expect(await saved()).toEqual({
      anthropic: key("older"),
      "refused:anthropic-api": expect.objectContaining({
        accessToken: token("api03", "main"),
        refusedStatus: 401,
      }),
    });
  });

  it("never reaches for the old sign-in when the key is refused", async () => {
    await save({ anthropic: SIGN_IN, "anthropic-api": key("main") });
    replies = [refuses];
    const session = await openSession();
    try {
      await failure(session.prompt("hi"));
      await failure(session.prompt("again"));
    } finally {
      await session.dispose();
    }
    expect(keysSent()).toEqual([token("api03", "main")]);
    expect(await saved()).toMatchObject({ anthropic: SIGN_IN });
  });

  it("sends a key added mid-run to its own endpoint, never to the old key's gateway", async () => {
    await fs.writeFile(path.join(project, "note.txt"), "hi");
    const direct: unknown[] = [];
    const console_ = http.createServer((req, res) => {
      direct.push(req.headers["x-api-key"]);
      req.resume();
      says("Done")(res);
    });
    await new Promise<void>((resolve) => console_.listen(0, "127.0.0.1", resolve));
    const port = (console_.address() as AddressInfo).port;
    await save({ anthropic: key("gateway") });
    const session = await openSession();
    replies = [
      (res) =>
        void new AuthStorage(authFile)
          .setCredentials("anthropic-api", {
            ...key("console"),
            baseUrl: `http://127.0.0.1:${port}`,
          } as never)
          .then(() => reads(path.join(project, "note.txt"))(res)),
    ];
    try {
      await session.prompt("read it");
    } finally {
      await session.dispose();
      console_.closeAllConnections();
      await new Promise((resolve) => console_.close(resolve));
    }
    expect(keysSent()).toEqual([token("api03", "gateway")]);
    expect(direct).toEqual([token("api03", "console")]);
  });

  it("never pairs one provider's key with another when the model is switched mid-run", async () => {
    await fs.writeFile(path.join(project, "note.txt"), "hi");
    await save({ "anthropic-api": key("main"), deepseek: key("deepseek") });
    const session = await openSession();
    let refused: unknown;
    replies = [
      (res) =>
        void failure(session.switchModel("deepseek", "deepseek-v4-pro")).then((error) => {
          refused = error;
          reads(path.join(project, "note.txt"))(res);
        }),
    ];
    try {
      await session.prompt("read it");
      expect(String(refused)).toContain("Finish or stop the current reply");
      expect(session.getState()).toMatchObject({ provider: "anthropic", model: MODEL });
      expect(keysSent()).toEqual([token("api03", "main"), token("api03", "main")]);
      await session.switchModel("deepseek", "deepseek-v4-pro");
      expect(session.getState()).toMatchObject({ provider: "deepseek" });
    } finally {
      await session.dispose();
    }
  });

  it("doesn't summarise a long chat with a key that was removed during the run", async () => {
    await save({ anthropic: SIGN_IN, "anthropic-api": key("first") });
    const session = await openSession();
    try {
      await session.prompt("one");
      await new AuthStorage(authFile).clearCredentials("anthropic");
      const started = { accessToken: token("api03", "first"), baseUrl: origin };
      expect(String(await failure(session.compact(started, "forced")))).toContain(
        "Anthropic API key",
      );
    } finally {
      await session.dispose();
    }
    expect(keysSent()).toEqual([token("api03", "first")]);
  });

  it("follows a key changed or removed in another window, without a restart", async () => {
    await save({ anthropic: SIGN_IN, "anthropic-api": key("first") });
    const session = await openSession();
    const other = new AuthStorage(authFile);
    try {
      await session.prompt("one");
      await other.setCredentials("anthropic-api", key("second") as never);
      await session.prompt("two");
      await other.clearCredentials("anthropic");
      expect(String(await failure(session.prompt("three")))).toContain("Anthropic API key");
    } finally {
      await session.dispose();
    }
    expect(keysSent()).toEqual([token("api03", "first"), token("api03", "second")]);
    expect(await saved()).toEqual({ anthropic: SIGN_IN });
  });
});
