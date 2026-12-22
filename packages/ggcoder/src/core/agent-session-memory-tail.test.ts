import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@kleio/ai";
import type { AgentSessionOptions } from "./agent-session.js";
import { kleioCapabilities } from "../app-sidecar/kleio-capabilities.js";
import type * as GgAgentModule from "@kleio/agent";
import type * as McpModule from "./mcp/index.js";
import { useFakeHome } from "../test-support/fake-home.js";

const observedPrompts = vi.hoisted(() => [] as string[]);
const agentLoopMock = vi.hoisted(() =>
  vi.fn((messages: Message[]) => {
    observedPrompts.push(String(messages[0]?.content ?? ""));
    return (async function* emptyLoop() {})();
  }),
);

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

let restoreHome: (() => void) | undefined;
let tempHome: string;
let tempProject: string;

beforeEach(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), "agent-tail-home-"));
  tempProject = await fs.mkdtemp(path.join(os.tmpdir(), "agent-tail-project-"));
  restoreHome = useFakeHome(tempHome);
  observedPrompts.length = 0;
  agentLoopMock.mockClear();
  await fs.mkdir(path.join(tempHome, ".gg"), { recursive: true });
  await fs.writeFile(
    path.join(tempHome, ".gg", "auth.json"),
    JSON.stringify({
      anthropic: {
        accessToken: "test-token",
        refreshToken: "test-refresh",
        expiresAt: Date.now() + 3_600_000,
      },
    }),
  );
});

afterEach(async () => {
  restoreHome?.();
  await Promise.all([
    fs.rm(tempHome, { recursive: true, force: true }),
    fs.rm(tempProject, { recursive: true, force: true }),
  ]);
  vi.clearAllMocks();
});

async function createSession(getSystemPromptTail?: AgentSessionOptions["getSystemPromptTail"]) {
  const { AgentSession } = await import("./agent-session.js");
  const session = new AgentSession({
    provider: "anthropic",
    model: "claude-test",
    cwd: tempProject,
    systemPrompt: "stable role prompt",
    getSystemPromptTail,
    transient: true,
    projectCustomization: false,
    loadExtensions: false,
    orchestrationPrompt: false,
    selfCorrectionHooks: false,
  });
  await session.initialize();
  return session;
}

describe("AgentSession dynamic system prompt tail", () => {
  it("places the volatile tail after the cache marker during initialization", async () => {
    const session = await createSession(() => "memory v1");
    try {
      expect(session.getMessages()[0]?.content).toBe(
        "stable role prompt\n\n<!-- uncached -->\nmemory v1",
      );
    } finally {
      await session.dispose();
    }
  }, 15_000);

  it("refreshes changed memory immediately before every run", async () => {
    let memory = "memory v1";
    const session = await createSession(() => memory);
    try {
      memory = "memory v2";
      await session.prompt("first turn");
      memory = "memory v3";
      await session.prompt("second turn");
      expect(observedPrompts).toEqual([
        "stable role prompt\n\n<!-- uncached -->\nmemory v2",
        "stable role prompt\n\n<!-- uncached -->\nmemory v3",
      ]);
      expect(observedPrompts[1]?.match(/<!-- uncached -->/g)).toHaveLength(1);
    } finally {
      await session.dispose();
    }
  });

  it("rebuilds the tail for a fresh session", async () => {
    let memory = "old memory";
    const session = await createSession(() => memory);
    try {
      memory = "new memory";
      await session.newSession();
      expect(session.getMessages()[0]?.content).toBe(
        "stable role prompt\n\n<!-- uncached -->\nnew memory",
      );
    } finally {
      await session.dispose();
    }
  });

  it("refreshes Kleio's inventory before each turn, including tool-free turns", async () => {
    const session = await createSession(kleioCapabilities);
    try {
      await session.prompt("what can you do?");
      await session.prompt("text only", undefined, { disableTools: true });
      await session.prompt("and now?");
      expect(observedPrompts[0]).toContain("Tools in this session:");
      expect(observedPrompts[0]).toContain("Settings → Apps");
      expect(observedPrompts[1]).toContain("No tools are available for this turn.");
      expect(observedPrompts[1]).not.toContain("Tools in this session:");
      expect(observedPrompts[2]).toBe(observedPrompts[0]);
    } finally {
      await session.dispose();
    }
  });

  it("leaves ordinary sessions byte-for-byte unchanged", async () => {
    const session = await createSession();
    try {
      expect(session.getMessages()[0]?.content).toBe("stable role prompt");
      await session.prompt("ordinary turn");
      expect(observedPrompts).toEqual(["stable role prompt"]);
    } finally {
      await session.dispose();
    }
  });
});

it("switches TLDR instructions on the next model request without changing the prefix", async () => {
  const { tldrInstructions } = await import("../app-sidecar/app-settings.js");
  let enabled = false;
  const session = await createSession(() => (enabled ? tldrInstructions : ""));
  try {
    await session.prompt("before");
    enabled = true;
    await session.prompt("during");
    enabled = false;
    await session.prompt("after");
    expect(observedPrompts).toEqual([
      "stable role prompt",
      `stable role prompt\n\n<!-- uncached -->\n${tldrInstructions}`,
      "stable role prompt",
    ]);
  } finally {
    await session.dispose();
  }
});
