/**
 * What a session does to the stored API key it ran on: a key saved without a
 * check is marked good by its first reply, and a key the provider refuses is
 * set aside, never deleted.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError, formatChatError, type Message } from "@kleio/ai";
import type * as GgAgentModule from "@kleio/agent";
import type * as McpModule from "./mcp/index.js";
import { useFakeHome } from "../test-support/fake-home.js";

const agentLoopMock = vi.hoisted(() => vi.fn());

vi.mock("@kleio/agent", async () => {
  const actual = await vi.importActual<typeof GgAgentModule>("@kleio/agent");
  return { ...actual, agentLoop: agentLoopMock };
});

vi.mock("./mcp/index.js", async () => {
  const actual = await vi.importActual<typeof McpModule>("./mcp/index.js");
  return {
    ...actual,
    MCPClientManager: vi.fn(function MCPClientManagerMock() {
      return { connectAll: vi.fn(async () => []), dispose: vi.fn(async () => {}) };
    }),
  };
});

const usage = { inputTokens: 10, outputTokens: 5 };
const timing = { startedAt: Date.now(), completedAt: Date.now(), providerDurationMs: 1 };

let restoreHome: (() => void) | undefined;
let tmpHome: string;
let tmpProject: string;
let authFile: string;

type Stored = Record<string, Record<string, unknown>>;

async function writeAuth(data: Stored): Promise<void> {
  await fs.writeFile(authFile, JSON.stringify(data), "utf-8");
}

async function readAuth(): Promise<Stored> {
  return JSON.parse(await fs.readFile(authFile, "utf-8")) as Stored;
}

function key(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { accessToken: "a-key", refreshToken: "", expiresAt: Date.now() + 3_600_000, ...over };
}

beforeEach(async () => {
  tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), "agent-session-key-home-"));
  tmpProject = await fs.mkdtemp(path.join(os.tmpdir(), "agent-session-key-project-"));
  restoreHome = useFakeHome(tmpHome);
  agentLoopMock.mockReset();
  await fs.mkdir(path.join(tmpHome, ".gg"), { recursive: true });
  authFile = path.join(tmpHome, ".gg", "auth.json");
});

afterEach(async () => {
  restoreHome?.();
  await fs.rm(tmpHome, { recursive: true, force: true });
  await fs.rm(tmpProject, { recursive: true, force: true });
  vi.clearAllMocks();
});

async function makeSession(provider = "deepseek", model = "deepseek-v4-pro") {
  const { AgentSession } = await import("./agent-session.js");
  const session = new AgentSession({
    provider: provider as never,
    model,
    cwd: tmpProject,
    systemPrompt: "test system prompt",
    transient: true,
  });
  await session.initialize();
  return session;
}

/** A run in which the provider answers once. */
function replyOnce(): void {
  agentLoopMock.mockImplementation(async function* (messages: Message[]) {
    messages.push({ role: "assistant", content: "hello" });
    yield { type: "turn_end", turn: 1, stopReason: "end_turn", usage, timing };
    yield { type: "agent_done", totalTurns: 1, totalUsage: usage };
  });
}

describe("a key saved without a check", () => {
  it("is marked good by the first reply it serves, and every window is told", async () => {
    await writeAuth({ deepseek: key({ unchecked: true }) });
    const session = await makeSession();
    const confirmed: unknown[] = [];
    session.eventBus.on("key_confirmed", (d) => confirmed.push(d));
    replyOnce();

    await session.prompt("hi");

    expect(await readAuth()).toEqual({
      deepseek: expect.not.objectContaining({ unchecked: expect.anything() }),
    });
    expect((await readAuth()).deepseek?.accessToken).toBe("a-key");
    expect(confirmed).toEqual([{ provider: "deepseek" }]);

    // Later replies have nothing to clear and tell nobody.
    await session.prompt("again");
    expect(confirmed).toHaveLength(1);
    await session.dispose();
  });

  it("stays marked when the run ends without the provider answering", async () => {
    await writeAuth({ deepseek: key({ unchecked: true }) });
    const session = await makeSession();
    const confirmed: unknown[] = [];
    session.eventBus.on("key_confirmed", (d) => confirmed.push(d));
    // Stopped before any reply: no turn ended.
    agentLoopMock.mockImplementation(async function* () {
      yield { type: "agent_done", totalTurns: 0, totalUsage: usage };
    });

    await session.prompt("hi");

    expect((await readAuth()).deepseek?.unchecked).toBe(true);
    expect(confirmed).toEqual([]);
    await session.dispose();
  });

  it("leaves a key that never had the mark untouched", async () => {
    await writeAuth({ deepseek: key() });
    const before = (await fs.stat(authFile)).mtimeMs;
    const session = await makeSession();
    const confirmed: unknown[] = [];
    session.eventBus.on("key_confirmed", (d) => confirmed.push(d));
    replyOnce();

    await session.prompt("hi");

    expect(confirmed).toEqual([]);
    expect((await fs.stat(authFile)).mtimeMs).toBe(before);
    await session.dispose();
  });
});

describe("a key the provider refuses in the middle of a chat", () => {
  /** A run in which the provider answers with an error. */
  function refuseWith(error: Error): void {
    // eslint-disable-next-line require-yield
    agentLoopMock.mockImplementation(async function* () {
      throw error;
    });
  }
  async function promptAndCatch(session: { prompt: (text: string) => Promise<unknown> }) {
    return session.prompt("hi").then(
      () => undefined,
      (e: unknown) => e,
    );
  }

  it("is set aside with the time and status, never deleted, and every window is told", async () => {
    await writeAuth({ deepseek: key(), anthropic: key({ accessToken: "other" }) });
    const session = await makeSession();
    const refused: unknown[] = [];
    session.eventBus.on("key_refused", (d) => refused.push(d));
    refuseWith(new ProviderError("deepseek", "Authentication Fails", { statusCode: 401 }));
    const before = Date.now();

    const thrown = await promptAndCatch(session);

    const stored = await readAuth();
    expect(Object.keys(stored).sort()).toEqual(["anthropic", "refused:deepseek"]);
    expect(stored["refused:deepseek"]).toMatchObject({ accessToken: "a-key", refusedStatus: 401 });
    expect(stored["refused:deepseek"]?.refusedAt).toBeGreaterThanOrEqual(before);
    expect(refused).toEqual([{ provider: "deepseek" }]);
    // The error names the provider and the fix, not "sign-in needs attention".
    expect(thrown).toBeInstanceOf(ProviderError);
    expect(formatChatError(thrown)).toMatchObject({
      reason: "key_refused",
      provider: "deepseek",
      headline: "DeepSeek refused your API key",
      guidance: "Check it again or replace it in AI Providers.",
    });
    await session.dispose();
  });

  it("is set aside on xAI's 400, which is how xAI answers a key it doesn't know", async () => {
    await writeAuth({ xai: key() });
    const session = await makeSession("xai", "grok-4.7");
    refuseWith(
      new ProviderError("xai", "Incorrect API key provided: a-***ey.", { statusCode: 400 }),
    );

    const thrown = await promptAndCatch(session);

    const stored = await readAuth();
    expect(Object.keys(stored)).toEqual(["refused:xai"]);
    expect(stored["refused:xai"]).toMatchObject({ accessToken: "a-key", refusedStatus: 400 });
    expect(formatChatError(thrown).headline).toBe("xAI refused your API key");
    await session.dispose();
  });

  it("doesn't offer Check again where nothing can check the key", async () => {
    await writeAuth({ sakana: key() });
    const session = await makeSession("sakana", "fugu");
    refuseWith(new ProviderError("sakana", "Unauthorized", { statusCode: 401 }));

    const thrown = await promptAndCatch(session);

    expect(Object.keys(await readAuth())).toEqual(["refused:sakana"]);
    expect(formatChatError(thrown)).toMatchObject({
      reason: "key_refused",
      headline: "Sakana refused your API key",
      guidance: "Sakana can’t check a key without using it. Replace or remove it in AI Providers.",
    });
    await session.dispose();
  });

  it("stays in use after an error that isn't a refusal", async () => {
    await writeAuth({ deepseek: key(), xai: key() });
    const refused: unknown[] = [];
    const cases: [string, string, ProviderError][] = [
      ["deepseek", "deepseek-v4-pro", new ProviderError("deepseek", "boom", { statusCode: 500 })],
      ["deepseek", "deepseek-v4-pro", new ProviderError("deepseek", "no", { statusCode: 403 })],
      // A 400 that isn't about the key (a bad request) proves nothing about it.
      ["xai", "grok-4.7", new ProviderError("xai", "Invalid request body", { statusCode: 400 })],
    ];
    for (const [provider, model, error] of cases) {
      const session = await makeSession(provider, model);
      session.eventBus.on("key_refused", (d) => refused.push(d));
      refuseWith(error);
      const thrown = await promptAndCatch(session);
      expect(formatChatError(thrown).reason).not.toBe("key_refused");
      await session.dispose();
    }
    expect(Object.keys(await readAuth()).sort()).toEqual(["deepseek", "xai"]);
    expect(refused).toEqual([]);
  });
});
