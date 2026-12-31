import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Message } from "@kleio/ai";
import type { AgentSessionOptions } from "./agent-session.js";
import { kleioCapabilities } from "../app-sidecar/kleio-capabilities.js";
import type { AgentTool } from "@kleio/agent";
import type * as GgAgentModule from "@kleio/agent";
import type * as McpModule from "./mcp/index.js";
import type { McpToolRegistry } from "./agent-session/mcp-tools.js";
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
      "anthropic-api": {
        accessToken: "test-token",
        refreshToken: "",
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

async function createSession(
  getSystemPromptTail?: AgentSessionOptions["getSystemPromptTail"],
  extra: Partial<AgentSessionOptions> = {},
) {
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
    ...extra,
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

interface Internals {
  tools: AgentTool[];
  mcp: McpToolRegistry;
  promoteDeferredBuiltin(name: string): AgentTool | undefined;
  rebuildSystemPromptInPlace(): Promise<void>;
}

const ACTIVE = "Tools in this session:";
const ON_DEMAND = "On demand:";
const TO_DISCOVER = "MCP tools to discover with tool_search:";

const appTool = (name: string): AgentTool => ({
  name: `mcp__notes__${name}`,
  description: `Notes: ${name}`,
  parameters: z.object({}),
  execute: async () => "ok",
});

function listed(prompt: string | undefined, label: string): string[] {
  const line = prompt?.split("\n").find((text) => text.startsWith(label));
  return line ? line.slice(label.length).replace(/\.$/, "").trim().split(", ") : [];
}

async function withToolSession(
  run: (kit: Awaited<ReturnType<typeof openToolSession>>) => Promise<void>,
) {
  const kit = await openToolSession();
  try {
    await run(kit);
  } finally {
    await kit.session.dispose();
  }
}

async function openToolSession() {
  // The standard prompt: a fixed one is never rebuilt.
  const session = await createSession(kleioCapabilities, {
    systemPrompt: undefined,
    onEnterPlan: () => {},
    onExitPlan: async () => "",
  });
  const inner = session as unknown as Internals;
  const live = () => inner.tools.map((tool) => tool.name);
  const search = async (query: string) =>
    String(
      await inner.tools
        .find((tool) => tool.name === "tool_search")!
        .execute({ query }, { signal: new AbortController().signal, toolCallId: "search" }),
    );
  return { session, inner, live, search };
}

describe("tool lists in the system prompt", () => {
  it(
    "stay byte-identical while built-in tools load, repeatedly and several at once",
    () =>
      withToolSession(async ({ session, inner, live, search }) => {
        await session.prompt("one");
        expect(listed(observedPrompts[0], ON_DEMAND)).toEqual(
          expect.arrayContaining(["find", "ls"]),
        );
        const before = live();
        expect(await search("find")).toContain("- find:");
        await session.prompt("two");
        inner.promoteDeferredBuiltin("ls");
        inner.promoteDeferredBuiltin("web_fetch");
        inner.promoteDeferredBuiltin("find");
        expect(await search("find")).toContain("- find:");
        await session.prompt("three");
        expect(live()).toEqual([...before, "find", "ls", "web_fetch"]);
        expect(observedPrompts[1]).toBe(observedPrompts[0]);
        expect(observedPrompts[2]).toBe(observedPrompts[0]);
      }),
    20_000,
  );

  it(
    "stay byte-identical while app tools load, and every listed app tool can be found",
    () =>
      withToolSession(async ({ session, inner, live, search }) => {
        inner.mcp.addMcpTools([appTool("create"), appTool("archive")], true);
        await session.prompt("one");
        expect(await search("notes create")).toContain("mcp__notes__create");
        await session.prompt("two");
        expect(observedPrompts[1]).toBe(observedPrompts[0]);

        const loaded = live();
        expect(loaded).toContain("mcp__notes__create");
        expect(loaded).not.toContain("mcp__notes__archive");
        expect(await search("mcp__notes__create")).toContain("- mcp__notes__create:");
        expect(live()).toEqual(loaded);
        for (const name of listed(observedPrompts[1], TO_DISCOVER)) {
          expect(await search(name)).toContain(`- ${name}:`);
        }
        await session.prompt("three");
        expect(observedPrompts[2]).toBe(observedPrompts[0]);
      }),
    20_000,
  );

  it(
    "stay byte-identical when a tool is unknown or its app never connected",
    () =>
      withToolSession(async ({ session, inner, search }) => {
        // A cached stub: searchable, but no server has confirmed it.
        inner.mcp.addDeferred([appTool("offline")]);
        await session.prompt("one");
        inner.promoteDeferredBuiltin("find");
        expect(inner.promoteDeferredBuiltin("not_a_tool")).toBeUndefined();
        expect(await search("zzzz qqqq")).toContain("No tools matched");
        await search("notes offline");
        await session.prompt("two");
        expect(observedPrompts[1]).toBe(observedPrompts[0]);
        expect(observedPrompts[1]).toContain("No MCP tools confirmed yet");
      }),
    20_000,
  );

  it(
    "are brought up to date when an app connects later, without listing a tool twice",
    () =>
      withToolSession(async ({ session, inner, live, search }) => {
        inner.mcp.addDeferred([appTool("create")]);
        await session.prompt("one");
        inner.promoteDeferredBuiltin("find");
        await search("notes create");
        inner.mcp.addMcpTools([appTool("create"), appTool("archive")], true);
        await session.prompt("two");
        expect(observedPrompts[1]).toContain("MCP servers offering tools this session: notes.");
        expect(listed(observedPrompts[1], TO_DISCOVER)).toEqual(["mcp__notes__archive"]);
        expect(listed(observedPrompts[1], ACTIVE)).toContain("find");
        expect(listed(observedPrompts[1], ON_DEMAND)).not.toContain("find");
        await search("notes create");
        expect(live().filter((name) => name === "mcp__notes__create")).toHaveLength(1);
      }),
    20_000,
  );

  it(
    "drop removed tools, and offer a loaded tool again once it is unloaded",
    () =>
      withToolSession(async ({ session, inner, search }) => {
        const connect = () => inner.mcp.addMcpTools([appTool("create"), appTool("archive")], true);
        const disconnect = () => {
          inner.tools = inner.tools.filter((tool) => !tool.name.startsWith("mcp__"));
          inner.mcp.clearMcpTools();
        };
        connect();
        await search("notes create");
        await inner.rebuildSystemPromptInPlace();
        await session.prompt("one");
        expect(listed(observedPrompts[0], TO_DISCOVER)).toEqual(["mcp__notes__archive"]);

        // Reconnecting offers the same names, but the loaded one is no longer loaded.
        disconnect();
        connect();
        await session.prompt("two");
        expect(listed(observedPrompts[1], TO_DISCOVER)).toContain("mcp__notes__create");

        disconnect();
        await session.prompt("three");
        expect(observedPrompts[2]).not.toContain("mcp__notes__");
        expect(await search("mcp__notes__create")).not.toContain("- mcp__notes__create:");

        inner.tools = inner.tools.filter((tool) => tool.name !== "write");
        await session.prompt("four");
        expect(listed(observedPrompts[3], ACTIVE)).not.toContain("write");
      }),
    20_000,
  );

  it(
    "are brought up to date by plan mode, a rebuild and a new chat",
    () =>
      withToolSession(async ({ session, inner, live }) => {
        const expectCurrent = (prompt: string | undefined) => {
          expect(listed(prompt, ACTIVE)).toEqual(live());
          for (const name of live()) expect(listed(prompt, ON_DEMAND)).not.toContain(name);
        };
        await session.prompt("one");
        inner.promoteDeferredBuiltin("find");
        await session.setPlanMode(true);
        await session.prompt("two");
        expect(live()).toContain("exit_plan");
        expectCurrent(observedPrompts[1]);

        inner.promoteDeferredBuiltin("ls");
        await inner.rebuildSystemPromptInPlace();
        await session.prompt("three");
        expectCurrent(observedPrompts[2]);

        inner.promoteDeferredBuiltin("web_fetch");
        await session.newSession();
        await session.prompt("four");
        expectCurrent(observedPrompts[3]);
      }),
    20_000,
  );

  it(
    "give way to the no-tools notice for a text-only turn, then return unchanged",
    () =>
      withToolSession(async ({ session, inner }) => {
        await session.prompt("one");
        inner.promoteDeferredBuiltin("find");
        await session.prompt("text only", undefined, { disableTools: true });
        await session.prompt("two");
        expect(observedPrompts[1]).toContain("No tools are available for this turn.");
        expect(listed(observedPrompts[1], ACTIVE)).toEqual([]);
        expect(observedPrompts[2]).toBe(observedPrompts[0]);
      }),
    20_000,
  );
});
