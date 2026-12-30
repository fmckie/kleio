// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState } from "./agent";

// kleio: the host's engine restarted, and Rust started this window's session
// again (window-session-renewed). Install native mocks before importing the app.
mockWindows("main");
mockIPC(() => new Promise(() => {}));
const { default: App } = await import("./App");
const { announceSessionRenewed } = await import("./session-renewal");
const scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

beforeEach(() => {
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
  // What the closed app still asks for is never answered.
  mockWindows("main");
  mockIPC(() => new Promise(() => {}));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  if (scrollToDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

const INTERRUPTED = {
  role: "assistant",
  text: "",
  error: {
    scope: "interrupted_run",
    headline: "A run was interrupted",
    message: "The app closed while this run was working.",
  },
};

interface Host {
  state: AgentState;
  history: unknown[];
  prompt: () => unknown;
  cancel: () => unknown;
}

async function setup(host: Host): Promise<{
  input: HTMLTextAreaElement;
  historyAsked: ReturnType<typeof vi.fn>;
}> {
  const stateAsked = vi.fn();
  const historyAsked = vi.fn();
  mockWindows("main");
  mockIPC((command) => {
    switch (command) {
      case "window_restore_target":
        return { mode: "code", cwd: host.state.cwd, sessionPath: null };
      case "sidecar_port":
        return 12345;
      case "agent_state":
        stateAsked();
        return host.state;
      case "agent_models":
        return { models: [{ id: host.state.model, provider: host.state.provider }] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [] };
      case "agent_history":
        historyAsked();
        return { history: host.history };
      case "agent_prompt":
        return host.prompt();
      case "agent_cancel":
        return host.cancel();
      case "plugin:log|log":
        return null;
      default:
        return new Promise(() => {});
    }
  });
  render(<App />);
  const input = await screen.findByRole<HTMLTextAreaElement>("textbox");
  await waitFor(() => expect(stateAsked).toHaveBeenCalled());
  return { input, historyAsked };
}

const idle = (): AgentState => ({
  cwd: "/workspaces/renewed",
  mode: "code",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  running: false,
});

describe("after the host's engine restarts", () => {
  it("a send that met the forgotten session says to send it again and gives the message back", async () => {
    const host: Host = {
      state: idle(),
      history: [],
      prompt: () => Promise.reject("agent_prompt failed: unknown session"),
      cancel: () => ({ ok: true }),
    };
    const { input, historyAsked } = await setup(host);
    fireEvent.change(input, { target: { value: "Count to fifty" } });
    fireEvent.click(screen.getByTitle("Send"));
    await waitFor(() => expect(input.value).toBe(""));
    expect(screen.queryByText("Your message wasn't sent")).toBeNull();

    act(() => announceSessionRenewed());

    expect(await screen.findByText("Kleio restarted on your host. Send it again.")).toBeTruthy();
    expect(historyAsked).toHaveBeenCalledTimes(2);
    expect(input.value).toBe("Count to fifty");
    expect(screen.queryByText(/unknown session/)).toBeNull();
  });

  it("a reply cut off mid-run ends, and the transcript shows the engine's interrupted row", async () => {
    const host: Host = {
      state: { ...idle(), running: true, runState: "running" },
      history: [{ role: "user", text: "Count to fifty" }],
      prompt: () => null,
      cancel: () => Promise.reject("agent_cancel failed: unknown session"),
    };
    await setup(host);
    expect(await screen.findByTitle("Stop the run")).toBeTruthy();

    // The restarted engine resumed the conversation and noted the cut-off run.
    host.state = idle();
    host.history = [{ role: "user", text: "Count to fifty" }, INTERRUPTED];
    act(() => announceSessionRenewed());

    expect(await screen.findByText("A run was interrupted")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTitle("Stop the run")).toBeNull());
  });

  it("Stop on the forgotten session ends the run instead of failing", async () => {
    const host: Host = {
      state: { ...idle(), running: true, runState: "running" },
      history: [{ role: "user", text: "Count to fifty" }],
      prompt: () => null,
      cancel: () => Promise.reject("agent_cancel failed: unknown session"),
    };
    await setup(host);
    fireEvent.click(await screen.findByTitle("Stop the run"));
    await waitFor(() => expect(screen.queryByTitle("Stop the run")).toBeNull());
    expect(screen.queryByText(/cancellation failed/)).toBeNull();

    host.state = idle();
    act(() => announceSessionRenewed());
    expect(await screen.findByText("Kleio restarted on your host. Send it again.")).toBeTruthy();
  });
});
