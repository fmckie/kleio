// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({ error: vi.fn() }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main" }),
}));
import { readMcpServers, listMcpServers, readSteroidsStatus, getSteroidsStatus } from "./agent";

it.each(["sidecar_port", "agent_mcp_list", "agent_steroids_status"])(
  "keeps %s failures distinct from empty results for Settings",
  async (command) => {
    vi.mocked(invoke).mockImplementation(async (name) => {
      if (name === command) throw new Error("offline");
      return 1234;
    });
    if (command !== "agent_steroids_status") {
      await expect(readMcpServers()).rejects.toThrow("offline");
      await expect(listMcpServers()).resolves.toEqual([]);
    }
    if (command !== "agent_mcp_list") {
      await expect(readSteroidsStatus()).rejects.toThrow("offline");
      await expect(getSteroidsStatus()).resolves.toEqual({ installed: false, connected: false });
    }
  },
);
