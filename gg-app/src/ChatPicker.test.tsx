// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import {
  arrangeAllWindows,
  deleteChat,
  focusWindowByOffset,
  readSessions,
  readSettings,
  openSessionPath,
  selectWorkspace,
  waitForReady,
  type RecentSession,
} from "./agent";
import { ChatPicker } from "./ChatPicker";
import { announceSessionRenewed } from "./session-renewal";
import { WELCOMES_KEY } from "./kleio/welcomeSeen";
import { VISITS_KEY } from "./kleio/refined/visits";

vi.mock("./agent", () => ({
  arrangeAllWindows: vi.fn(),
  deleteChat: vi.fn(),
  focusWindowByOffset: vi.fn(),
  readSessions: vi.fn(),
  readSettings: vi.fn(),
  openSessionPath: vi.fn(),
  selectWorkspace: vi.fn(),
  waitForReady: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
vi.mock("./RadioButton", () => ({ RadioButton: () => <button>Radio</button> }));
vi.mock("./WindowLayoutButton", () => ({
  WindowLayoutButton: () => <button>Windows</button>,
}));

const deleteChatMock = vi.mocked(deleteChat);
const readSettingsMock = vi.mocked(readSettings);
const readSessionsMock = vi.mocked(readSessions);
const openSessionPathMock = vi.mocked(openSessionPath);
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

const nav = { home: vi.fn(), go: vi.fn(), settings: vi.fn(), crew: vi.fn() };
const invokeMock = vi.mocked(invoke);
/** A row's details, where it is renamed or deleted. */
const more = async (title: string): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name: `More about ${title}` }));
};

beforeEach(() => {
  // An older host: it can't rename or look inside, unless a test says so.
  invokeMock.mockRejectedValue(new Error("unknown command"));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.documentElement.classList.remove("platform-ios");
});

describe("ChatPicker", () => {
  it("opens one new video, unsent, on a request from a reply", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([]);
    selectWorkspaceMock.mockResolvedValue();
    const onChosen = vi.fn();
    render(<ChatPicker mode="motion" nav={nav} onChosen={onChosen} asked="A launch video" />);
    await waitFor(() =>
      expect(onChosen).toHaveBeenCalledWith(expect.any(String), "A launch video"),
    );
    expect(selectWorkspaceMock).toHaveBeenCalledOnce();
  });

  it("says a silent host in plain words, and reads again once the session is back", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockRejectedValueOnce(
      new Error("error sending request for url (http://127.0.0.1:1/session)"),
    );
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    expect(await screen.findByText("Chats could not be loaded.")).toBeDefined();
    expect(screen.queryByText(/error sending request/)).toBeNull();

    act(() => announceSessionRenewed());
    expect(await screen.findByText("Plan my week")).toBeDefined();
  });

  it("loads sessions from projectsRoot and resumes them in chat mode", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    selectWorkspaceMock.mockResolvedValue();
    const onChosen = vi.fn();

    render(<ChatPicker nav={nav} onChosen={onChosen} />);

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
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    await screen.findByText(copyEmpty);
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} initialAgent="research" />);
    await screen.findByText(copyEmpty);
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));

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

    render(<ChatPicker nav={nav} mode="motion" onChosen={onChosen} />);

    expect(await screen.findByText("No videos yet.")).toBeDefined();
    expect(readSessionsMock).toHaveBeenCalledWith("/workspaces/Kleio Motion", "motion");
    fireEvent.click(screen.getAllByRole("button", { name: "New video" })[0]);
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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    expect(
      await screen.findByText("Choose a projects folder in Settings before starting a chat."),
    ).toBeDefined();
    expect(waitForReadyMock).not.toHaveBeenCalled();
    expect(selectWorkspaceMock).not.toHaveBeenCalled();
  });

  it("never reads a failed settings read as no projects folder", async () => {
    readSettingsMock.mockResolvedValue({ ok: false, reconnecting: false, error: "boom" });
    waitForReadyMock.mockResolvedValue();

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    expect(await screen.findByText("Reconnecting to your host…")).toBeDefined();
    expect(screen.queryByText(/Choose a projects folder/)).toBeNull();
    expect(screen.queryByText(/unknown session/)).toBeNull();
    expect((screen.getByRole("button", { name: "New chat" }) as HTMLButtonElement).disabled).toBe(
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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    expect(await screen.findByText("Reconnecting to your host…")).toBeDefined();
    expect(screen.queryByText(copyEmpty)).toBeNull();
  });

  it("deletes a chat after asking once, without opening it", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    deleteChatMock.mockResolvedValue({ ok: true });

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    await more("Plan my week");
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Plan my week" }));
    expect(screen.getByText("Delete this chat for good?")).toBeDefined();
    expect(deleteChatMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete it: Delete chat: Plan my week" }));

    await waitFor(() => expect(screen.queryByText("Plan my week")).toBeNull());
    expect(deleteChatMock).toHaveBeenCalledWith("/sessions/chat-1.jsonl");
    expect(selectWorkspaceMock).not.toHaveBeenCalled();
    expect(screen.getByText(copyEmpty)).toBeDefined();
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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    await more("Plan my week");
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Plan my week" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete it: Delete chat: Plan my week" }));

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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    await more("Plan my week");
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Plan my week" }));
    // It starts on the way out, so pressing Return by habit keeps the chat.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep it" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByText("Delete this chat for good?")).toBeNull();
    expect(screen.getByRole("button", { name: "Delete chat: Plan my week" })).toBeDefined();
    expect(deleteChatMock).not.toHaveBeenCalled();
  });

  it("keeps asking while Delete is pressed in WebKit, which focuses the page around it", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    deleteChatMock.mockResolvedValue({ ok: true });
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    await more("Plan my week");
    fireEvent.click(screen.getByRole("button", { name: "Delete chat: Plan my week" }));
    const page = screen.getByRole("region", { name: "Chat, scrollable" });
    act(() => page.focus());
    fireEvent.click(screen.getByRole("button", { name: "Delete it: Delete chat: Plan my week" }));
    await waitFor(() => expect(deleteChatMock).toHaveBeenCalledWith("/sessions/chat-1.jsonl"));
  });

  it("doesn't find a video by its count of messages", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);
    render(<ChatPicker nav={nav} mode="motion" onChosen={vi.fn()} />);
    await screen.findByText("Plan my week");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "messages" } });
    expect(screen.queryByText("Plan my week")).toBeNull();
  });

  it("shows no delete control in Motion mode", async () => {
    readSettingsMock.mockResolvedValue({
      ok: true,
      settings: { projectsRoot: "/workspaces", configured: true },
    });
    waitForReadyMock.mockResolvedValue();
    readSessionsMock.mockResolvedValue([session]);

    render(<ChatPicker nav={nav} mode="motion" onChosen={vi.fn()} />);

    expect(await screen.findByText("Plan my week")).toBeDefined();
    await more("Plan my week");
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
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

    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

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

  it("shows each chat's title and age, and says how many there are and how long each is", async () => {
    ready([session, other]);
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);

    const row = (await screen.findByText("Plan my week")).closest("button");
    expect(screen.getByRole("heading", { name: "Chat" })).toBeDefined();
    expect(screen.getByRole("searchbox").getAttribute("placeholder")).toBe("Search 2 chats");
    expect(Array.from(row?.children ?? [], (cell) => cell.textContent)).toEqual([
      "Plan my week",
      "2m",
    ]);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    await more("Plan my week");
    expect(screen.getByText("4 messages")).toBeDefined();
  });

  it("keeps the older ones behind one press, and finds them all the same", async () => {
    const day = 86_400_000;
    ready(
      Array.from({ length: 9 }, (_, i) => ({
        ...session,
        id: `c${i}`,
        path: `/sessions/c${i}.jsonl`,
        preview: `Chat ${i}`,
        lastActiveMs: Date.now() - i * 2 * day,
      })),
    );
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    await screen.findByText("Chat 0");
    expect(screen.queryByText("Chat 5")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "chat 8" } });
    expect(screen.getByText("Chat 8")).toBeDefined();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Show 4 earlier" }));
    expect(screen.getByText("Chat 8")).toBeDefined();
  });

  it("goes home from its header, and tells what this section is", async () => {
    ready([session, other]);
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    await screen.findByText("Plan my week");
    fireEvent.click(screen.getByRole("button", { name: "Chat: about this section" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to Home" }));
    expect(nav.home).toHaveBeenCalledOnce();
  });

  it("says why a chat couldn't be opened, and lets another be tried", async () => {
    ready([session, other]);
    selectWorkspaceMock.mockRejectedValue(new Error("The agent is taking too long to start."));
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    fireEvent.click(await screen.findByText("Plan my week"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The agent is taking too long to start.",
    );
    expect(screen.getByText("Plan my week").closest("button")?.disabled).toBe(false);
  });

  describe("on a host that can rename", () => {
    const renamed = vi.fn<(body: unknown) => { status: number; body: unknown }>();
    beforeEach(() => {
      renamed.mockReset().mockReturnValue({ status: 200, body: { ok: true } });
      invokeMock.mockImplementation(async (_command, args) => {
        const { path, body } = args as { path: string; body: unknown };
        if (path === "/sessions/rename") return renamed(body);
        return {
          status: 200,
          body: {
            last: path.endsWith("=") ? null : { role: "assistant", text: "**Tuesday** it is." },
          },
        };
      });
    });

    it("shows the last thing said once a row is opened, and not before", async () => {
      ready([session]);
      render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      await screen.findByText("Plan my week");
      expect(screen.queryByText(/Tuesday/)).toBeNull();
      await more("Plan my week");
      expect(await screen.findByText("Tuesday it is.")).toBeDefined();
    });

    it("renames a chat in its row", async () => {
      ready([session]);
      render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      await screen.findByText("Plan my week");
      await more("Plan my week");
      fireEvent.click(await screen.findByRole("button", { name: "Rename Plan my week" }));
      const field = screen.getByRole("textbox", { name: "New name for Plan my week" });
      expect(document.activeElement).toBe(field);
      fireEvent.change(field, { target: { value: "  Week 51  " } });
      fireEvent.submit(field.closest("form")!);
      expect(await screen.findByText("Week 51")).toBeDefined();
      expect(renamed).toHaveBeenCalledWith({ path: "/sessions/chat-1.jsonl", name: "Week 51" });
      expect(selectWorkspaceMock).not.toHaveBeenCalled();
    });

    it("keeps what was typed and says why when the name is refused", async () => {
      ready([session]);
      renamed.mockReturnValue({ status: 500, body: { error: "The names could not be read." } });
      render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      await screen.findByText("Plan my week");
      await more("Plan my week");
      fireEvent.click(await screen.findByRole("button", { name: "Rename Plan my week" }));
      const field = screen.getByRole<HTMLInputElement>("textbox");
      fireEvent.change(field, { target: { value: "Week 51" } });
      fireEvent.submit(field.closest("form")!);
      expect((await screen.findByRole("alert")).textContent).toBe("The names could not be read.");
      expect(field.value).toBe("Week 51");
    });
  });

  it("offers no new name on a host that can't keep one", async () => {
    ready([session]);
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    await more("Plan my week");
    expect(screen.queryByRole("button", { name: /^Rename/ })).toBeNull();
  });

  it("filters the list by title as you type, and says so when nothing matches", async () => {
    ready([session, other]);
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    await screen.findByText("Plan my week");
    const search = screen.getByRole("searchbox", { name: "Search chats" });

    fireEvent.change(search, { target: { value: "  LUNCH " } });
    expect(screen.queryByText("Plan my week")).toBeNull();
    expect(screen.getByText("Prepare for lunch at Lord's")).toBeDefined();
    fireEvent.change(search, { target: { value: "taxes" } });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toBe("No chats match that search.");

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("marks the open session Current session and no other, and never Draft", async () => {
    ready([session, other]);
    openSessionPathMock.mockResolvedValue("/sessions/chat-2.jsonl");
    render(<ChatPicker nav={nav} onChosen={vi.fn()} markCurrent />);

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
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    await screen.findByText("Plan my week");
    expect(openSessionPathMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Current session")).toBeNull();
  });

  describe("on the iPhone", () => {
    beforeEach(() => document.documentElement.classList.add("platform-ios"));

    it("groups the chats, marks the open one and finds by title", async () => {
      ready([
        { ...session, lastActiveMs: Date.now() },
        { ...other, lastActiveMs: 1 },
      ]);
      openSessionPathMock.mockResolvedValue("/sessions/chat-2.jsonl");
      render(<ChatPicker nav={nav} onChosen={vi.fn()} markCurrent />);
      await screen.findByText("Plan my week");
      const today = screen.getByRole("region", { name: "Today" });
      expect(within(today).getByText("Plan my week")).toBeDefined();
      const earlier = screen.getByRole("region", { name: "Earlier" });
      expect((await within(earlier).findByText("Current session")).closest("button")).toBe(
        within(earlier).getByText("Prepare for lunch at Lord's").closest("button"),
      );
      fireEvent.change(screen.getByRole("searchbox", { name: "Search chats" }), {
        target: { value: "lunch" },
      });
      expect(screen.queryByText("Plan my week")).toBeNull();
    });

    it("puts the keyboard away with Search, and clears what was typed", async () => {
      ready([session, other]);
      render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      await screen.findByText("Plan my week");
      const find = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search chats" });
      find.focus();
      fireEvent.change(find, { target: { value: "lunch" } });
      fireEvent.keyDown(find, { key: "Enter" });
      expect(document.activeElement).not.toBe(find);
      expect(find.value).toBe("lunch");
      fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
      expect(await screen.findByText("Plan my week")).toBeDefined();
      expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    });

    it("pins a chat from its choices, and remembers it", async () => {
      ready([session, other]);
      const view = render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      await screen.findByText("Plan my week");
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      await more("Prepare for lunch at Lord's");
      fireEvent.click(screen.getByRole("button", { name: "Pin to the top" }));
      const pinned = await screen.findByRole("region", { name: "Pinned" });
      expect(within(pinned).getByText("Prepare for lunch at Lord's")).toBeDefined();
      view.unmount();
      render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      expect(await screen.findByRole("region", { name: "Pinned" })).toBeDefined();
      localStorage.removeItem("kleio.pins");
    });

    it("asks once before deleting, in the same sheet", async () => {
      ready([session, other]);
      deleteChatMock.mockResolvedValue({ ok: true });
      render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      await screen.findByText("Plan my week");
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      await more("Plan my week");
      fireEvent.click(screen.getByRole("button", { name: "Delete chat: Plan my week" }));
      expect(deleteChatMock).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Delete it: Delete chat: Plan my week" }));
      await waitFor(() => expect(screen.queryByText("Plan my week")).toBeNull());
      expect(deleteChatMock).toHaveBeenCalledWith("/sessions/chat-1.jsonl");
    });

    it("goes to the other places from its bar", async () => {
      ready([session, other]);
      render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
      await screen.findByText("Plan my week");
      const bar = screen.getByRole("navigation", { name: "Kleio" });
      expect(within(bar).getByText("Chat").closest("button")?.getAttribute("aria-current")).toBe(
        "page",
      );
      fireEvent.click(within(bar).getByText("Goals"));
      expect(nav.go).toHaveBeenCalledWith("goals");
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      expect(nav.settings).toHaveBeenCalledOnce();
    });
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
    render(<ChatPicker nav={nav} mode={mode} onChosen={onChosen} />);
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
    render(<ChatPicker nav={nav} onChosen={vi.fn()} />);
    await screen.findByText("Chats could not be loaded.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem(WELCOMES_KEY)).toBeNull();
  });
});
