// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openSessionPath } from "./agent";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main" }),
}));
vi.mock("@tauri-apps/plugin-log", () => ({ error: vi.fn(async () => undefined) }));

const answers = (state: unknown, target: unknown): void => {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "agent_state") {
      if (state instanceof Error) throw state;
      return state;
    }
    return target;
  });
};

describe("openSessionPath", () => {
  beforeEach(() => vi.clearAllMocks());

  // A new session was listed twice: the window's own target still had no path for it.
  it("asks the session itself, whose window may not know its file yet", async () => {
    answers({ sessionPath: "/s/new.jsonl" }, { sessionPath: null });
    expect(await openSessionPath()).toBe("/s/new.jsonl");
  });

  it("has none until the session is saved, whatever the window had before", async () => {
    answers({ sessionPath: "" }, { sessionPath: "/s/last.jsonl" });
    expect(await openSessionPath()).toBeNull();
  });

  it("falls back to the window's target when the session can't be asked", async () => {
    answers(new Error("session not ready"), { sessionPath: "/s/last.jsonl" });
    expect(await openSessionPath()).toBe("/s/last.jsonl");
    answers({ model: "m" }, null);
    expect(await openSessionPath()).toBeNull();
  });
});
