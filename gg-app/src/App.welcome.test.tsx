// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentState } from "./agent";
import { SETUP_SEEN_KEY } from "./app-entry-view";

// Install native mocks before importing the real app (as App.introduce.test.tsx).
mockWindows("main");
mockIPC(() => new Promise(() => {}));
const { default: App } = await import("./App");
const scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

const ROOT = "/synthetic/projects";
const STATE: AgentState = {
  cwd: ROOT,
  mode: "chat",
  chatAgent: "general",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  running: false,
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(SETUP_SEEN_KEY, "1");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  if (scrollToDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

it("puts a picked example in the new chat's composer and never sends it", async () => {
  const sends = vi.fn();
  mockIPC((command, payload) => {
    switch (command) {
      case "window_restore_target":
        return null;
      case "app_settings_get":
        return { projectsRoot: ROOT, configured: true };
      case "app_auth_status":
        return { providers: [{ connected: true, value: "anthropic" }] };
      case "agent_local":
        return { endpoints: [] };
      case "agent_sessions":
        return { sessions: [] };
      case "select_project":
        return null;
      case "sidecar_port":
        return 12345;
      case "agent_state":
        return STATE;
      case "agent_models":
        return { models: [{ id: STATE.model, provider: STATE.provider }] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [] };
      case "agent_history":
        return { history: [] };
      case "agent_prompt":
        sends(payload);
        return null;
      case "plugin:log|log":
        return null;
      default:
        return new Promise(() => {});
    }
  });
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Chat" }));
  const example = "Turn my whiteboard photos into tidy meeting notes";
  fireEvent.click(await screen.findByRole("button", { name: example }));
  fireEvent.click(screen.getByRole("button", { name: "Start with this" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(screen.getByDisplayValue(example).tagName).toBe("TEXTAREA"));
  expect(sends).not.toHaveBeenCalled();
});
