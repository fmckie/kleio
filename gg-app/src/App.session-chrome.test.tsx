// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  // What the closed app still asks for is never answered.
  mockWindows("main");
  mockIPC(() => new Promise(() => {}));
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  if (scrollToDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

function open(
  restore: RestoreTarget | null,
  history: unknown[] = [],
  state: AgentState = STATE,
  more: Record<string, (args: unknown) => unknown> = {},
): HTMLElement {
  mockWindows("main");
  mockIPC((command, args) => {
    const own = more[command];
    if (own) return own(args);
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
    await waitFor(() => expect(container.querySelector(".rf-top")).toBeNull());
    expect(root(container).classList.contains("app-session")).toBe(false);
  });

  it("does not mark Home", async () => {
    const container = open(null);
    await waitFor(() => expect(container.querySelector(".kleio-home")).toBeTruthy());
    expect(root(container).classList.contains("app-session")).toBe(false);
  });
});

/** Opens the menu behind the session's title. */
async function openMenu(title: string): Promise<HTMLElement> {
  fireEvent.click(within(await screen.findByRole("heading", { name: title })).getByRole("button"));
  return screen.findByRole("dialog", { name: title });
}
const row = (menu: HTMLElement, name: RegExp): HTMLButtonElement =>
  within(menu).getByRole<HTMLButtonElement>("button", { name });

describe("the session's title", () => {
  it("reads New chat before a first message, and Back opens the chats", async () => {
    const container = open({ mode: "chat", cwd: STATE.cwd, sessionPath: null });
    expect(await screen.findByRole("heading", { name: "New chat" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Back to chats" }));
    await waitFor(() => expect(container.querySelector(".rf-room")).toBeTruthy());
    expect(container.querySelector(".rf-top")).toBeNull();
  });

  it("doesn't call a chat new while its messages are still on their way", async () => {
    let arrive = (_: unknown): void => {};
    open({ mode: "chat", cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [], undefined, {
      agent_history: () => new Promise((r) => (arrive = r)),
    });
    expect(await screen.findByRole("heading", { name: "Opening…" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "New chat" })).toBeNull();
    arrive({ history: [{ role: "user", text: "Plan my week" }] });
    expect(await screen.findByRole("heading", { name: "Plan my week" })).toBeDefined();
  });

  it.each(["chat", "code"] as const)("is the first message of a %s session", async (mode) => {
    open({ mode, cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [
      { role: "user", text: "Plan my week" },
      { role: "assistant", text: "Gladly." },
      { role: "user", text: "And the weekend" },
    ]);
    expect(await screen.findByRole("heading", { name: "Plan my week" })).toBeDefined();
  });

  it.each([STATE.cwd, "C:\\Users\\x\\chrome"])(
    "leaves the folder's name to the project side: %s",
    async (cwd) => {
      open({ mode: "code", cwd, sessionPath: null }, [], { ...STATE, cwd });
      expect(await screen.findByRole("heading", { name: "New session" })).toBeDefined();
      fireEvent.click(await screen.findByRole("button", { name: "Show project" }));
      const name = await screen.findByRole("button", { name: "chrome" });
      expect(name.title).toBe(`Open ${cwd}`);
    },
  );
});

describe("the title's menu", () => {
  it("asks before a new session, and starts it only on yes", async () => {
    const fresh = vi.fn(() => null);
    open({ mode: "code", cwd: STATE.cwd, sessionPath: null }, [], STATE, {
      agent_new_session: fresh,
    });
    await screen.findByRole("button", { name: "Show project" });
    fireEvent.click(row(await openMenu("New session"), /^New session/));
    expect(screen.queryByRole("dialog", { name: "New session" })).toBeNull();
    let ask = await screen.findByRole("dialog", { name: "New Session" });
    expect(within(ask).getByText("Start fresh? This conversation stays saved.")).toBeDefined();
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New Session" })).toBeNull());
    expect(fresh).not.toHaveBeenCalled();

    fireEvent.click(row(await openMenu("New session"), /^New session/));
    ask = await screen.findByRole("dialog", { name: "New Session" });
    fireEvent.click(within(ask).getByRole("button", { name: "New Session" }));
    await waitFor(() => expect(fresh).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New Session" })).toBeNull());
  });

  it("can't start a new session during a run", async () => {
    open({ mode: "code", cwd: STATE.cwd, sessionPath: null }, [], { ...STATE, running: true });
    const menu = await openMenu("New session");
    await waitFor(() => expect(row(menu, /^New session/).disabled).toBe(true));
  });

  it("saves as a document only once there is something to save", async () => {
    open({ mode: "chat", cwd: STATE.cwd, sessionPath: null });
    expect(row(await openMenu("New chat"), /^Save as a document/).disabled).toBe(true);
    cleanup();
    open({ mode: "chat", cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [
      { role: "user", text: "Plan my week" },
      { role: "assistant", text: "Gladly." },
    ]);
    expect(row(await openMenu("Plan my week"), /^Save as a document/).disabled).toBe(false);
  });

  it("doesn't offer to save on the iPhone, which has nowhere to save to", async () => {
    document.documentElement.classList.add("platform-ios");
    try {
      open({ mode: "chat", cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [
        { role: "user", text: "Plan my week" },
      ]);
      const menu = await openMenu("Plan my week");
      expect(row(menu, /^New chat/)).toBeDefined();
      expect(within(menu).queryByRole("button", { name: /^Save as a document/ })).toBeNull();
    } finally {
      document.documentElement.classList.remove("platform-ios");
    }
  });

  it.each([
    ["code", "New session", true],
    ["motion", "New video", true],
    ["chat", "New chat", false],
  ] as const)("opens the folder of what has one: %s", async (mode, title, has) => {
    open({ mode, cwd: STATE.cwd, sessionPath: null }, [], { ...STATE, mode });
    const menu = await openMenu(title);
    await waitFor(() =>
      expect(within(menu).queryAllByRole("button", { name: "Open its folder" })).toHaveLength(
        has ? 1 : 0,
      ),
    );
  });

  it("closes on Escape with the draft kept, and gives its button the focus back", async () => {
    const container = open({ mode: "code", cwd: STATE.cwd, sessionPath: null });
    await screen.findByRole("button", { name: "Show project" });
    const title = container.querySelector<HTMLButtonElement>(".rf-title")!;
    const draft = screen.getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(draft, { target: { value: "half a thought" } });
    title.focus();
    await openMenu("New session");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New session" })).toBeNull());
    expect(document.activeElement).toBe(title);
    expect(draft.value).toBe("half a thought");
  });
});

describe("the message box", () => {
  it("is ready even when an older host reports an expired 159K prompt", async () => {
    const legacy = {
      ...STATE,
      cacheExpiry: { expired: true, prefixTokens: 159_000, minTokens: 40_000, reason: "idle" },
    };
    open({ mode: "code", cwd: STATE.cwd, sessionPath: null }, [], legacy);
    await screen.findByRole("button", { name: "Show project" });
    const draft = screen.getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(draft, { target: { value: "Continue where we left off" } });
    expect(draft.value).toBe("Continue where we left off");
    expect(screen.queryByRole("status", { name: "Prompt cache expired" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compact first" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send anyway" })).toBeNull();
  });

  it("has /commit in its / menu, and not the older /setup-commit beside it", async () => {
    open({ mode: "code", cwd: STATE.cwd, sessionPath: null }, [], STATE, {
      agent_commands: () => ({
        commands: [
          { name: "commit", aliases: [], description: "Commit the work" },
          { name: "setup-commit", aliases: [], description: "Set up commits" },
        ],
      }),
    });
    await screen.findByRole("button", { name: "Show project" });
    const draft = screen.getByRole<HTMLTextAreaElement>("textbox");
    // jsdom has no layout, so no scrollIntoView: the open menu calls it.
    Element.prototype.scrollIntoView = vi.fn();
    fireEvent.change(draft, { target: { value: "/" } });
    expect(await screen.findByRole("button", { name: /^\/commit/ })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^\/setup-commit/ })).toBeNull();
  });
});

describe("an empty chat", () => {
  it("has its second line, which a chat with messages doesn't", async () => {
    const container = open({ mode: "chat", cwd: STATE.cwd, sessionPath: null });
    await waitFor(() =>
      expect(container.querySelector(".wake-screen > .wake-sub")?.textContent).toBe(
        "A new conversation.",
      ),
    );
    cleanup();
    const filled = open({ mode: "chat", cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [
      { role: "user", text: "Plan my week" },
      { role: "assistant", text: "Gladly." },
    ]);
    await screen.findByRole("heading", { name: "Plan my week" });
    await waitFor(() => expect(filled.querySelector(".wake-screen")).toBeNull());
  });
});

it.each([true, false])("updates TLDR only if saved (initial %s)", async (tldr) => {
  open({ mode: "code", cwd: STATE.cwd, sessionPath: null }, [], { ...STATE, tldr });
  const button = await screen.findByRole("switch", { name: "TLDR", checked: tldr });
  fireEvent.click(button);
  if (tldr) await screen.findByText(/Couldn't save TLDR/, { selector: ".toast-msg" });
  await waitFor(() => expect(button.getAttribute("aria-checked")).toBe("true"));
});

describe("a session that didn't open", () => {
  const start = (reason: string, sidecar: () => string): { retried: () => number } => {
    let failing = true;
    let retried = 0;
    open({ mode: "chat", cwd: STATE.cwd, sessionPath: "/sessions/a.jsonl" }, [], undefined, {
      sidecar_port: () => {
        if (failing) throw new Error(reason);
        return 12345;
      },
      kleio_api: () => ({ status: 200, body: { sidecar: sidecar(), devices: 1 } }),
      retry_window_session: () => {
        retried += 1;
        failing = false;
      },
    });
    return { retried: () => retried };
  };

  it("opens by itself once the host answers, and not before", async () => {
    let up = "down";
    const { retried } = start(
      "error sending request for url (http://127.0.0.1:1/session)",
      () => up,
    );
    expect(await screen.findByText(/^Your host isn't answering/)).toBeDefined();
    expect(screen.queryByText(/127\.0\.0\.1/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Opening…" })).toBeDefined();
    await new Promise((r) => setTimeout(r, 2_300));
    expect(retried()).toBe(0);
    up = "up";
    await waitFor(() => expect(retried()).toBe(1), { timeout: 6_000 });
    await waitFor(() => expect(screen.queryByText(/^Your host isn't answering/)).toBeNull());
    expect(await screen.findByRole("heading", { name: "New chat" })).toBeDefined();
  }, 12_000);

  it("says what else went wrong, and leaves trying again to you", async () => {
    const { retried } = start("the folder is gone", () => "up");
    expect(await screen.findByText("This didn't open: the folder is gone")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Didn't open" })).toBeDefined();
    await new Promise((r) => setTimeout(r, 2_300));
    expect(retried()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(retried()).toBe(1));
  });
});
