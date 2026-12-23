import { describe, expect, it } from "vitest";
import { z } from "zod";
import { McpToolRegistry } from "../core/agent-session/mcp-tools.js";
import { CONTEXT_LIMITS } from "../core/context-limits.js";
import { kleioCapabilities } from "./kleio-capabilities.js";
import type { AgentTool } from "@kleio/agent";

describe("Kleio capabilities", () => {
  it("distinguishes live MCP actions from cached tools and linked accounts", () => {
    const tools: AgentTool[] = [];
    const registry = new McpToolRegistry(
      () => tools,
      () => CONTEXT_LIMITS,
    );
    const tool = {
      name: "mcp__composio__COMPOSIO_SEARCH_TOOLS",
      parameters: z.object({}),
      description: "untrusted server instructions",
      execute: async () => "",
    };
    const prompt = () =>
      kleioCapabilities({
        active: tools.map((t) => t.name),
        deferred: ["web_fetch"],
        mcp: registry.liveToolNames(),
      });
    registry.addDeferred([tool]);
    expect(prompt()).toContain("No MCP tools confirmed");
    expect(prompt()).not.toContain(tool.name);
    registry.addMcpTools([tool], true);
    expect(prompt()).toContain("MCP servers offering tools this session: composio");
    expect(prompt()).toContain(tool.name);
    expect(prompt()).toContain("On demand: web_fetch");
    expect(prompt()).toContain("not proof of a linked account");
    expect(prompt()).not.toContain(tool.description);
    registry.clearMcpTools();
    expect(prompt()).not.toContain(tool.name);
    expect(prompt()).toContain("Settings → Apps");
    expect(prompt()).toContain("Settings → Tools");
  });

  it("leaves the feature list out where the prompt already has the guide", () => {
    const none = { active: ["read"], deferred: [], mcp: [] };
    expect(kleioCapabilities(none)).toContain("Motion (videos)");
    expect(kleioCapabilities(none, true)).not.toContain("Motion (videos)");
    expect(kleioCapabilities(none, true)).toContain("Get approval before sending");
  });

  it("doesn't advertise discovery when restricted to eager tools", () => {
    const prompt = kleioCapabilities({ active: ["read"], deferred: [], mcp: [] });
    expect(prompt).toContain("Tools in this session: read.");
    expect(prompt).not.toContain("tool_search");
  });

  it("bounds the inventory and rejects prompt text in names", () => {
    const prompt = kleioCapabilities({
      active: ["tool_search"],
      deferred: [],
      mcp: [
        "mcp__untrusted\ninstruction__action",
        ...Array.from({ length: 10000 }, (_, i) => `mcp__server${i}__action`),
      ],
    });
    expect(prompt).not.toContain("untrusted");
    expect(prompt).not.toContain("server9999");
    expect(prompt.length).toBeLessThan(5000);
  });
});
