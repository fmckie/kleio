// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState, RestoreTarget } from "./agent";
import { SETUP_SEEN_KEY } from "./app-entry-view";

mockWindows("main");
mockIPC(() => new Promise(() => {}));
const { default: App } = await import("./App");
const scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

const STATE: AgentState = {
  cwd: "/workspaces/chrome",
  mode: "code",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  running: false,
};

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  // Setup already seen, so a window with no session opens on Home.
  localStorage.setItem(SETUP_SEEN_KEY, "1");
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  localStorage.clear();
  if (scrollToDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

function open(
  restore: RestoreTarget | null,
  history: unknown[] = [],
  state: AgentState = STATE,
): HTMLElement {
  mockWindows("main");
  mockIPC((command) => {
    switch (command) {
      case "window_restore_target":
        return restore;
      case "sidecar_port":
        return 12345;
      case "agent_state":
        return state;
      case "agent_tldr_set":
        if (state.tldr) throw new Error("write failed");
        return { tldr: true };
      case "agent_models":
        return { models: [{ id: STATE.model, provider: STATE.provider }] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [] };
      case "agent_history":
        return { history };
      case "plugin:log|log":
        return null;
      default:
        return new Promise(() => {});
    }
  });
  return render(<App />).container;
}

const root = (container: HTMLElement): HTMLElement => {
  const app = container.querySelector<HTMLElement>(".app");
  if (!app) throw new Error("no .app root");
  return app;
};

// kleio-theme.css scopes the session chrome and surface under `.app.app-session`.
describe("session chrome scope", () => {
  it("marks the session root, and not the picker reopened over it", async () => {
    const container = open({ mode: "code", cwd: STATE.cwd, sessionPath: null });
    const back = await screen.findByRole("button", { name: "Back to this project's sessions" });
    expect(root(container).classList.contains("app-session")).toBe(true);

    expect(screen.queryByRole("button", { name: "TLDR" })).toBeNull();
    fireEvent.click(back);
    await waitFor(() => expect(container.querySelector(".chat-head")).toBeNull());
    expect(root(container).classList.contains("app-session")).toBe(false);
  });

  it("does not mark Home", async () => {
    const container = open(null);
    await waitFor(() => expect(container.querySelector(".kleio-home")).toBeTruthy());
    expect(root(container).classList.contains("app-session")).toBe(false);
  });
});

describe("a Chat's title", () => {
  it("reads Chats / Untitled chat before a first message, and Chats opens the browser", async () => {
    const container = open({ mode: "chat", cwd: STATE.cwd, sessionPath: null });
    const chats = await screen.findByRole("button", { name: "Chats" });
    expect(screen.getByRole("navigation", { name: "Chat identity" }).textContent).toBe(
      "Chats/Untitled chat",
    );

    fireEvent.click(chats);
    await waitFor(() => expect(container.querySelector(".chat-browser")).toBeTruthy());
    expect(container.querySelector(".chat-head")).toBeNull();
  });

  it("takes the title from the chat's first message", async () => {
    open({ mode: "chat", cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [
      { role: "user", text: "Plan my week" },
      { role: "assistant", text: "Gladly." },
      { role: "user", text: "And the weekend" },
    ]);
    expect(await screen.findByRole("heading", { name: "Plan my week" })).toBeDefined();
  });

  it("leaves a Code session's title as its folder", async () => {
    open({ mode: "code", cwd: STATE.cwd, sessionPath: null });
    await screen.findByRole("button", { name: "Back to this project's sessions" });
    // The folder comes with the agent's state, which lands after the chrome is up.
    expect(await screen.findByText("chrome")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Chats" })).toBeNull();
  });

  it("names the folder of a Windows path too", async () => {
    const cwd = "C:\\Users\\x\\chrome";
    open({ mode: "code", cwd, sessionPath: null }, [], { ...STATE, cwd });
    expect((await screen.findByText("chrome")).title).toBe(`${cwd} — open folder`);
  });
});

describe("the composer's trigger row and More", () => {
  const openCode = async (): Promise<HTMLElement> => {
    const container = open({ mode: "code", cwd: STATE.cwd, sessionPath: null });
    await screen.findByRole("button", { name: "Back to this project's sessions" });
    return container;
  };

  it("keeps the composer ready even when an older host reports an expired 159K prompt", async () => {
    const legacy = {
      ...STATE,
      cacheExpiry: { expired: true, prefixTokens: 159_000, minTokens: 40_000, reason: "idle" },
    };
    const container = open({ mode: "code", cwd: STATE.cwd, sessionPath: null }, [], legacy);
    await screen.findByText("chrome");
    const draft = container.querySelector<HTMLTextAreaElement>(".inputwrap textarea")!;
    fireEvent.change(draft, { target: { value: "Continue where we left off" } });
    expect(draft.value).toBe("Continue where we left off");
    expect(screen.queryByRole("status", { name: "Prompt cache expired" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compact first" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send anyway" })).toBeNull();
  });

  it("ends the composer of a Code session with one trigger, More", async () => {
    const container = await openCode();
    const row = screen.getByRole("navigation", { name: "Composer panel entries" });
    expect(container.querySelector(".inputwrap")?.lastElementChild).toBe(row);
    expect([...row.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "More ···",
    ]);
    expect(container.querySelector(".more-panel")).toBeNull();
  });

  it("puts More in the composer's place with the draft kept, and Escape gives it back", async () => {
    const container = await openCode();
    const draft = container.querySelector<HTMLTextAreaElement>(".inputwrap textarea")!;
    fireEvent.change(draft, { target: { value: "half a thought" } });
    const more = screen.getByRole("button", { name: "More" });

    fireEvent.click(more);
    const panel = screen.getByRole("region", { name: "More" });
    // The same mechanism as the Model panel: a sibling just above the composer.
    expect(panel.nextElementSibling).toBe(container.querySelector(".inputwrap"));
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.getAttribute("aria-controls")).toBe(panel.id);
    expect(screen.queryByText("Project Health")).toBeNull();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(container.querySelector(".more-panel")).toBeNull();
    expect(container.querySelector(".inputwrap textarea")).toBe(draft);
    expect(draft.value).toBe("half a thought");
    expect(document.activeElement).toBe(more);

    fireEvent.click(more);
    fireEvent.click(more);
    expect(container.querySelector(".more-panel")).toBeNull();
    expect(draft.value).toBe("half a thought");
  });

  it("opens the app's checklist from More, and is closed on the way back", async () => {
    const container = await openCode();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const panel = screen.getByRole("region", { name: "More" });
    fireEvent.click(panel.querySelector<HTMLButtonElement>(".priority-action")!);
    await screen.findByRole("button", { name: "Back to chat" });
    expect(container.querySelector(".more-panel")).toBeNull();
  });

  it("shows no trigger row in a Chat, where More would hold nothing", async () => {
    open({ mode: "chat", cwd: STATE.cwd, sessionPath: null });
    await screen.findByRole("button", { name: "Chats" });
    expect(screen.queryByRole("navigation", { name: "Composer panel entries" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });

  it("opens Helper directly and keeps unconfirmed choices separate across tabs", async () => {
    const container = await openCode();
    const trigger = await waitFor(() => {
      const buttons = container.querySelectorAll<HTMLButtonElement>(
        ".model-trigger:not(:disabled)",
      );
      expect(buttons).toHaveLength(2);
      return buttons[1]!;
    });
    fireEvent.click(trigger);
    const helper = screen.getByRole("tab", { name: "Helper" });
    const kleio = screen.getByRole("tab", { name: "Kleio" });
    expect(helper.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: "Helper" }).id).toBe(
      helper.getAttribute("aria-controls"),
    );
    fireEvent.click(container.querySelector("[data-model]")!);
    expect(container.querySelector(".model-use:enabled")).not.toBeNull();
    fireEvent.keyDown(helper, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(kleio);
    expect(kleio.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector(".model-use:disabled")).not.toBeNull();
    fireEvent.keyDown(kleio, { key: "End" });
    expect(document.activeElement).toBe(helper);
    expect(container.querySelector(".model-use:disabled")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(trigger);
  });

  it("shows one panel at a time: Model puts More away, and More puts Model away", async () => {
    const container = await openCode();
    const more = screen.getByRole("button", { name: "More" });
    const model = await waitFor(() => {
      const trigger = container.querySelector<HTMLButtonElement>(".model-trigger:not(:disabled)");
      if (!trigger) throw new Error("no model trigger yet");
      return trigger;
    });
    fireEvent.click(more);
    fireEvent.click(model);
    expect(container.querySelector(".more-panel")).toBeNull();
    expect(container.querySelector(".model-panel")).not.toBeNull();
    fireEvent.click(more);
    expect(container.querySelector(".model-panel")).toBeNull();
    expect(container.querySelector(".more-panel")).not.toBeNull();
  });
});

describe("the empty chat and the idle line", () => {
  const idleLine = (container: HTMLElement) =>
    container.querySelector(".task-activity .activity-label-reveal")?.textContent;

  it("reads Ready for your next message under a reopened chat's messages", async () => {
    const container = open({ mode: "chat", cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [
      { role: "user", text: "Plan my week" },
      { role: "assistant", text: "Gladly." },
    ]);
    await screen.findByRole("heading", { name: "Plan my week" });
    await waitFor(() => expect(idleLine(container)).toBe("Ready for your next message"));
    expect(container.querySelector(".wake-screen")).toBeNull();
  });

  it("shows the second line in a chat with no messages, over a rotating idle line", async () => {
    const container = open({ mode: "chat", cwd: STATE.cwd, sessionPath: null });
    await screen.findByRole("button", { name: "Chats" });
    await waitFor(() =>
      expect(container.querySelector(".wake-screen > .wake-sub")?.textContent).toBe(
        "A new conversation in this project.",
      ),
    );
    expect(idleLine(container)).toBeTruthy();
    expect(idleLine(container)).not.toBe("Ready for your next message");
  });
});

it.each([true, false])("updates TLDR only if saved (initial %s)", async (tldr) => {
  open({ mode: "code", cwd: STATE.cwd, sessionPath: null }, [], { ...STATE, tldr });
  const button = await screen.findByRole("button", { name: "TLDR", pressed: tldr });
  fireEvent.click(button);
  if (tldr) await screen.findByText(/Couldn't save TLDR/, { selector: ".toast-msg" });
  await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
});
