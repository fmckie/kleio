// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  arrangeAllWindows,
  deleteChat,
  focusWindowByOffset,
  readSessions,
  readSettings,
  restoreTarget,
  selectWorkspace,
  waitForReady,
  type RecentSession,
} from "./agent";
import { ChatPicker } from "./ChatPicker";
import { announceSessionRenewed } from "./session-renewal";
import { WELCOMES_KEY } from "./kleio/welcomeSeen";
import { VISITS_KEY } from "./kleio/refined/visits";
import phoneCss from "./kleio/kleio-phone.css?raw";
import themeCss from "./kleio/kleio-theme.css?raw";
import chromeCss from "./kleio/kleio-chrome.css?raw";

vi.mock("./agent", () => ({
  arrangeAllWindows: vi.fn(),
  deleteChat: vi.fn(),
  focusWindowByOffset: vi.fn(),
  readSessions: vi.fn(),
  readSettings: vi.fn(),
  restoreTarget: vi.fn(),
  selectWorkspace: vi.fn(),
  waitForReady: vi.fn(),
}));
vi.mock("./RadioButton", () => ({ RadioButton: () => <button>Radio</button> }));
vi.mock("./WindowLayoutButton", () => ({
  WindowLayoutButton: () => <button>Windows</button>,
}));

const deleteChatMock = vi.mocked(deleteChat);
const readSettingsMock = vi.mocked(readSettings);
const readSessionsMock = vi.mocked(readSessions);
const restoreTargetMock = vi.mocked(restoreTarget);
const selectWorkspaceMock = vi.mocked(selectWorkspace);
const waitForReadyMock = vi.mocked(waitForReady);

const copyEmpty = "No previous chats yet.";

const session: RecentSession = {
  id: "chat-1",
  path: "/sessions/chat-1.jsonl",
  preview: "Plan my week",
  lastActiveDisplay: "2m ago",
  messageCount: 4,
  chatAgent: "therapist",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ChatPicker", () => {
  it("loads sessions from projectsRoot and resumes them in chat mode", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    selectWorkspaceMock.mockResolvedValue();
    const onChosen = vi.fn();

    render(<ChatPicker onChosen={onChosen} />);

    expect(await screen.findByText("Plan my week")).toBeDefined();
    expect(waitForReadyMock).toHaveBeenCalledOnce();
    expect(readSessionsMock).toHaveBeenCalledWith("/workspaces", "all");

    fireEvent.click(screen.getByText("Plan my week"));
    await waitFor(() => {
      expect(selectWorkspaceMock).toHaveBeenCalledWith(
        "chat",
        "/workspaces",
        "/sessions/chat-1.jsonl",
        "therapist",
      );
      expect(onChosen).toHaveBeenCalledWith("/workspaces");
    });
  });

  it("leaves window shortcuts to App's one listener, so a press acts once", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    render(<ChatPicker onChosen={vi.fn()} />);
    await screen.findByText(session.preview);
    fireEvent.keyDown(window, { key: "`", code: "Backquote", metaKey: true });
    fireEvent.keyDown(window, { key: "A", code: "KeyA", metaKey: true, shiftKey: true });
    expect(focusWindowByOffset).not.toHaveBeenCalled();
    expect(arrangeAllWindows).not.toHaveBeenCalled();
  });

  it("starts a new chat without a resume path", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([]);
    selectWorkspaceMock.mockResolvedValue();

    render(<ChatPicker onChosen={vi.fn()} />);

    const newChatButtons = await screen.findAllByRole("button", { name: "+ New chat" });
    fireEvent.click(newChatButtons[0]);
    await waitFor(() => {
      expect(selectWorkspaceMock).toHaveBeenCalledWith("chat", "/workspaces", undefined, "general");
    });
  });

  it("starts a new chat with the initially active agent", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([]);
    selectWorkspaceMock.mockResolvedValue();

    render(<ChatPicker onChosen={vi.fn()} initialAgent="research" />);
    const newChatButtons = await screen.findAllByRole("button", { name: "+ New chat" });
    fireEvent.click(newChatButtons[0]);

    await waitFor(() => {
      expect(readSessionsMock).toHaveBeenCalledWith("/workspaces", "all");
      expect(selectWorkspaceMock).toHaveBeenCalledWith(
        "chat",
        "/workspaces",
        undefined,
        "research",
      );
    });
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("opens Motion in its own folder and lists only Motion sessions", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces/", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([]);
    selectWorkspaceMock.mockResolvedValue();
    const onChosen = vi.fn();

    render(<ChatPicker mode="motion" onChosen={onChosen} />);

    expect(await screen.findByText("No motion sessions yet.")).toBeDefined();
    expect(readSessionsMock).toHaveBeenCalledWith("/workspaces/Kleio Motion", "motion");
    fireEvent.click(screen.getAllByRole("button", { name: "+ New video" })[0]);
    await waitFor(() => {
      expect(selectWorkspaceMock).toHaveBeenCalledWith(
        "motion",
        "/workspaces/Kleio Motion",
        undefined,
        "general",
      );
      expect(onChosen).toHaveBeenCalledWith("/workspaces/Kleio Motion");
    });
  });

  it("shows a clear prerequisite error when projectsRoot is unavailable", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "", configured: false },
    });

    render(<ChatPicker onChosen={vi.fn()} />);

    expect(
      await screen.findByText("Choose a projects folder in Settings before starting a chat."),
    ).toBeDefined();
    expect(waitForReadyMock).not.toHaveBeenCalled();
    expect(selectWorkspaceMock).not.toHaveBeenCalled();
  });

  it("never reads a failed settings read as no projects folder", async () => {
    readSettingsMock.mockResolvedValue({ ok: false, reconnecting: false, error: "boom" });
    waitForReadyMock.mockResolvedValue();

    render(<ChatPicker onChosen={vi.fn()} />);

    expect(await screen.findByText("Chats could not be loaded.")).toBeDefined();
    expect(screen.queryByText(/Choose a projects folder/)).toBeNull();
  });

  it("says it is reconnecting while the host restarts, then reads again", async () => {
    readSettingsMock.mockResolvedValue({
      ok: false,
      reconnecting: true,
      error: "host settings: unknown session",
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);

    render(<ChatPicker onChosen={vi.fn()} />);

    expect(await screen.findByText("Reconnecting to your host…")).toBeDefined();
    expect(screen.queryByText(/Choose a projects folder/)).toBeNull();
    expect(screen.queryByText(/unknown session/)).toBeNull();
    expect((screen.getByRole("button", { name: "+ New chat" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    act(() => announceSessionRenewed());

    expect(await screen.findByText("Plan my week")).toBeDefined();
    expect(screen.queryByText("Reconnecting to your host…")).toBeNull();
  });

  it("says it is reconnecting when the chat list meets the forgotten session", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockRejectedValue("unknown session");

    render(<ChatPicker onChosen={vi.fn()} />);

    expect(await screen.findByText("Reconnecting to your host…")).toBeDefined();
    expect(screen.queryByText(copyEmpty)).toBeNull();
  });

  it("deletes a chat after X then Delete, without opening it", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    deleteChatMock.mockResolvedValue({ ok: true });

    render(<ChatPicker onChosen={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove chat: Plan my week" }));
    expect(deleteChatMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete chat permanently: Plan my week" }));

    await waitFor(() => expect(screen.queryByText("Plan my week")).toBeNull());
    expect(deleteChatMock).toHaveBeenCalledWith("/sessions/chat-1.jsonl");
    expect(selectWorkspaceMock).not.toHaveBeenCalled();
    expect(screen.getByText("0")).toBeDefined();
  });

  it("deletes when Delete is pressed in WebKit, which blurs a pressed button", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    deleteChatMock.mockResolvedValue({ ok: true });

    render(<ChatPicker onChosen={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove chat: Plan my week" }));
    const confirm = screen.getByRole("button", { name: "Delete chat permanently: Plan my week" });
    // As WebKit does: mousedown clears focus, blurring the button, unless prevented.
    if (fireEvent.mouseDown(confirm)) fireEvent.blur(confirm);
    fireEvent.click(confirm);

    await waitFor(() => expect(deleteChatMock).toHaveBeenCalledWith("/sessions/chat-1.jsonl"));
  });

  it("keeps the row and shows the error when deleting fails", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    deleteChatMock.mockResolvedValue({
      ok: false,
      error: "This chat is open in a window. Close it there first.",
    });

    render(<ChatPicker onChosen={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove chat: Plan my week" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete chat permanently: Plan my week" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This chat is open in a window. Close it there first.",
    );
    expect(screen.getByText("Plan my week")).toBeDefined();
  });

  it("cancels the confirm with Escape", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);

    render(<ChatPicker onChosen={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove chat: Plan my week" }));
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Delete chat permanently: Plan my week" }),
      {
        key: "Escape",
      },
    );
    expect(screen.getByRole("button", { name: "Remove chat: Plan my week" })).toBeDefined();
    expect(deleteChatMock).not.toHaveBeenCalled();
  });

  it("shows no delete control in Motion mode", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);

    render(<ChatPicker mode="motion" onChosen={vi.fn()} />);

    expect(await screen.findByText("Plan my week")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Remove chat/ })).toBeNull();
  });

  it("titles an image-only chat Image, not the saved file's path", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([
      {
        ...session,
        preview: "[Image saved at /workspaces/.gg/uploads/mhj2k3l0-Screenshot_2026-11-03_at_10.15",
      },
    ]);

    render(<ChatPicker onChosen={vi.fn()} />);

    expect(await screen.findByText("Image")).toBeDefined();
    expect(screen.queryByText(/Image saved at/)).toBeNull();
  });
});

describe("the Chats browser", () => {
  const other: RecentSession = {
    id: "chat-2",
    path: "/sessions/chat-2.jsonl",
    preview: "Prepare for lunch at Lord's",
    lastActiveDisplay: "3d ago",
    messageCount: 16,
  };

  function ready(sessions: RecentSession[]): void {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue(sessions);
  }

  it("draws a row's delete, its confirm and the empty list's button flat", async () => {
    const browser = "html:root .chat-browser";
    ready([other]);
    const view = render(<ChatPicker onChosen={vi.fn()} />);
    const remove = await screen.findByRole("button", { name: /^Remove chat: / });
    expect(remove.matches(`${browser} .picker-hide`)).toBe(true);
    fireEvent.click(remove);
    const confirm = screen.getByRole("button", { name: /^Delete chat permanently: / });
    expect(confirm.matches(`${browser} .picker-hide.picker-delete-confirm`)).toBe(true);
    expect(chromeCss).toContain(
      `${browser} .picker-hide {\n  border-radius: 3px;\n  background: none;\n  box-shadow: none;`,
    );
    view.unmount();

    ready([]);
    render(<ChatPicker onChosen={vi.fn()} />);
    await screen.findByText("No previous chats yet.");
    const empty = document.querySelector(".picker-empty .btn");
    expect(empty?.matches("html:root :is(.chat-browser, .project-picker) .picker-empty .btn")).toBe(
      true,
    );
  });

  it("heads the list with the count, and a row with its title, age and message count", async () => {
    ready([session, other]);
    render(<ChatPicker onChosen={vi.fn()} />);

    const row = (await screen.findByText("Plan my week")).closest("button");
    expect(screen.getByRole("heading", { name: "Chats 2" }).textContent).toBe("Chats 2");
    expect(screen.getByRole("button", { name: "+ New chat" })).toBeDefined();
    expect(Array.from(row?.children ?? [], (cell) => cell.textContent)).toEqual([
      "Plan my week",
      "2m ago",
      "4 msgs",
    ]);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("filters the list by title as you type, and says so when nothing matches", async () => {
    ready([session, other]);
    render(<ChatPicker onChosen={vi.fn()} />);
    await screen.findByText("Plan my week");
    const search = screen.getByRole("searchbox", { name: "Search chats" });

    fireEvent.change(search, { target: { value: "  LUNCH " } });
    expect(screen.queryByText("Plan my week")).toBeNull();
    expect(screen.getByText("Prepare for lunch at Lord's")).toBeDefined();
    // The count is the list's, not the search's.
    expect(screen.getByRole("heading").textContent).toBe("Chats 2");

    fireEvent.change(search, { target: { value: "taxes" } });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toBe("No chats match that search.");

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("marks the open session Current session and no other, and never Draft", async () => {
    ready([session, other]);
    restoreTargetMock.mockResolvedValue({
      mode: "chat",
      cwd: "/workspaces",
      sessionPath: "/sessions/chat-2.jsonl",
    });
    render(<ChatPicker onChosen={vi.fn()} markCurrent />);

    const flag = await screen.findByText("Current session");
    const row = flag.closest("button");
    expect(row?.getAttribute("aria-current")).toBe("true");
    expect(row?.textContent).toContain("Prepare for lunch at Lord's");
    expect(screen.getAllByText("Current session")).toHaveLength(1);
    expect(screen.getByText("Plan my week").closest("button")?.hasAttribute("aria-current")).toBe(
      false,
    );
    // The app keeps no unsent draft per session, so nothing can be marked.
    expect(screen.queryByText(/Draft/)).toBeNull();
  });

  it("marks nothing when no session is open behind it", async () => {
    ready([session]);
    render(<ChatPicker onChosen={vi.fn()} />);
    await screen.findByText("Plan my week");
    expect(restoreTargetMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Current session")).toBeNull();
  });

  describe("its gutter, with the real theme loaded", () => {
    const gutter = (element: Element | null): string =>
      element ? getComputedStyle(element).getPropertyValue("--kleio-gutter").trim() : "missing";

    // As App.tsx mounts it: in a plain `.app`, beside a session and another picker.
    function mount(): HTMLElement {
      const style = document.createElement("style");
      style.textContent = themeCss;
      document.head.append(style);
      const { container } = render(
        <>
          <div className="app">
            <ChatPicker onChosen={vi.fn()} />
          </div>
          <div className="app app-session">
            <div className="inputwrap" />
          </div>
          <div className="app">
            <div className="picker project-picker">
              <div className="picker-list" />
            </div>
          </div>
        </>,
      );
      return container;
    }

    afterEach(() => {
      for (const style of document.head.querySelectorAll("style")) style.remove();
    });

    it("gives the heading and the list the session's own gutter", async () => {
      ready([session, other]);
      const container = mount();
      await screen.findByText("Plan my week");

      const sessionGutter = gutter(container.querySelector(".app-session > .inputwrap"));
      expect(sessionGutter).toMatch(/^max\(28px,/);
      expect(container.querySelector(".chat-browser")?.parentElement?.className).toBe("app");
      expect(gutter(container.querySelector(".chat-browser-heading"))).toBe(sessionGutter);
      expect(gutter(container.querySelector(".chat-browser > .picker-list"))).toBe(sessionGutter);
    });

    it("gives it to no other screen in a plain .app", async () => {
      ready([session]);
      const container = mount();
      await screen.findByText("Plan my week");

      expect(gutter(container.querySelector(".project-picker > .picker-list"))).toBe("");
      expect(gutter(container.querySelector(".chat-browser")?.parentElement ?? null)).toBe("");
    });

    it("gives the iPhone's browser the same, until the phone's sheet fits it to the screen", async () => {
      document.documentElement.classList.add("platform-ios");
      try {
        ready([session]);
        const container = mount();
        await screen.findByText("Plan my week");
        const heading = container.querySelector(".chat-browser-heading");
        expect(gutter(heading)).toMatch(/^max\(28px,/);

        // main.tsx loads the phone's sheet last: 16px for a list, 24px for a session.
        const style = document.createElement("style");
        style.textContent = phoneCss;
        document.head.append(style);
        expect(gutter(heading)).toBe("16px");
        expect(gutter(container.querySelector(".chat-browser > .picker-list"))).toBe("16px");
        expect(gutter(container.querySelector(".app-session > .inputwrap"))).toBe("24px");
      } finally {
        document.documentElement.classList.remove("platform-ios");
      }
    });
  });

  it("is the same browser on the iPhone: the heading, search, the flat row and the marker", async () => {
    document.documentElement.classList.add("platform-ios");
    try {
      ready([session, other]);
      restoreTargetMock.mockResolvedValue({
        mode: "chat",
        cwd: "/workspaces",
        sessionPath: "/sessions/chat-2.jsonl",
      });
      const { container } = render(<ChatPicker onChosen={vi.fn()} markCurrent />);
      const title = await screen.findByText("Plan my week");
      expect(title.className).toBe("chat-browser-item-title");
      expect(container.querySelector(".chat-picker")?.classList.contains("chat-browser")).toBe(
        true,
      );
      expect(screen.getByRole("heading").textContent).toBe("Chats 2");
      expect((await screen.findByText("Current session")).closest("button")?.textContent).toContain(
        "Prepare for lunch at Lord's",
      );

      fireEvent.change(screen.getByRole("searchbox", { name: "Search chats" }), {
        target: { value: "lunch" },
      });
      expect(screen.queryByText("Plan my week")).toBeNull();
    } finally {
      document.documentElement.classList.remove("platform-ios");
    }
  });
});

describe("ChatPicker's welcome", () => {
  function open(sessions: RecentSession[], mode: "chat" | "motion" = "chat") {
    localStorage.removeItem(WELCOMES_KEY);
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue(sessions);
    selectWorkspaceMock.mockResolvedValue();
    const onChosen = vi.fn();
    render(<ChatPicker mode={mode} onChosen={onChosen} />);
    return onChosen;
  }

  it("opens a new chat with the picked example as its draft", async () => {
    // Setup opened one chat already, which doesn't make Chats known.
    const onChosen = open([session]);
    const example = "Plan a long weekend in Lisbon with two kids";
    fireEvent.click(await screen.findByRole("button", { name: example }));
    expect(onChosen).not.toHaveBeenCalled();
    const mine = "Plan a long weekend in Porto with two kids";
    fireEvent.change(screen.getByLabelText("Your words"), { target: { value: mine } });
    fireEvent.click(screen.getByRole("button", { name: "Start with this" }));
    await waitFor(() => expect(onChosen).toHaveBeenCalledWith("/workspaces", mine));
    expect(selectWorkspaceMock).toHaveBeenCalledWith("chat", "/workspaces", undefined, "general");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("fills Motion's composer with its starter, for the person to finish", async () => {
    const onChosen = open([], "motion");
    fireEvent.click(
      await screen.findByRole("button", { name: "A launch video for something new" }),
    );
    const field = screen.getByLabelText<HTMLTextAreaElement>("Your words");
    expect(field.value).toBe("Make a product launch video for: ");
    fireEvent.change(field, { target: { value: `${field.value}Aurora` } });
    fireEvent.click(screen.getByRole("button", { name: "Start with this" }));
    await waitFor(() => expect(onChosen).toHaveBeenCalledOnce());
    expect(onChosen.mock.calls[0]?.[1]).toBe("Make a product launch video for: Aurora");
  });

  it("tells someone who was away which chats have answered, and opens the newest", async () => {
    localStorage.setItem(VISITS_KEY, JSON.stringify({ chat: Date.now() - 3_600_000 }));
    const fresh = { lastActiveMs: Date.now() - 60_000, lastFrom: "assistant" as const };
    const onChosen = open([
      { ...session, ...fresh },
      { ...session, id: "chat-2", path: "/sessions/chat-2.jsonl", preview: "Two" },
    ]);
    const news = await screen.findByRole("dialog", { name: "Chat Your answer is ready" });
    fireEvent.click(within(news).getByRole("button", { name: "Read it" }));
    await waitFor(() => expect(onChosen).toHaveBeenCalledWith("/workspaces"));
    expect(selectWorkspaceMock).toHaveBeenCalledWith(
      "chat",
      "/workspaces",
      session.path,
      expect.anything(),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    localStorage.removeItem(VISITS_KEY);
  });

  it("leaves someone with chats alone, and waits for a list it could read", async () => {
    open([session, { ...session, id: "chat-2", path: "/sessions/chat-2.jsonl", preview: "Two" }]);
    await screen.findByText("Two");
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    localStorage.removeItem(WELCOMES_KEY);
    readSettingsMock.mockResolvedValue({ ok: false, reconnecting: false, error: "offline" });
    render(<ChatPicker onChosen={vi.fn()} />);
    await screen.findByText("Chats could not be loaded.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem(WELCOMES_KEY)).toBeNull();
  });
});
