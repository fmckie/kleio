// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FileViewerProvider } from "./FileViewerProvider";
import { GroupsPage } from "./GroupsPage";
import {
  createFileShow,
  createGroup,
  deleteGroup,
  listBlobs,
  listGroupMessages,
  listGroups,
  listModels,
  newGroupSession,
  answerGroupAsk,
  type Blob,
  type Group,
  stopGroup,
} from "./kleioApi";
import type * as KleioApi from "./kleioApi";

// Replies render through Markdown, which reaches the Tauri bridge on import.
vi.mock("../agent", () => ({ openProjectPath: vi.fn(), sendPrompt: vi.fn() }));
vi.mock("../RadioButton", () => ({ RadioButton: () => <button type="button">Radio</button> }));
vi.mock("../WindowLayoutButton", () => ({
  WindowLayoutButton: () => <button type="button">Windows</button>,
}));
vi.mock("./kleioApi", async (importOriginal) => {
  const real = await importOriginal<typeof KleioApi>();
  return {
    ...real,
    listBlobs: vi.fn(),
    listGroups: vi.fn(),
    listModels: vi.fn(),
    listGroupMessages: vi.fn(),
    sendGroupMessage: vi.fn(),
    stopGroup: vi.fn(),
    createGroup: vi.fn(),
    updateGroup: vi.fn(),
    deleteGroup: vi.fn(),
    newGroupSession: vi.fn(),
    answerGroupAsk: vi.fn(),
    createFileShow: vi.fn(),
  };
});

function agent(id: string, name: string): Blob {
  return {
    id,
    name,
    emoji: "🫧",
    color: "sky",
    job: `${name}'s job`,
    model: null,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
    schedules: [],
    running: false,
  };
}

const AGENTS = Array.from({ length: 9 }, (_, i) => agent(`b${i + 1}`, `Agent ${i + 1}`));

const DESK: Group = {
  id: "g1",
  name: "Morning Desk",
  emoji: "☕️",
  color: "lemon",
  members: ["b1", "b2"],
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  typing: [],
  lastMessage: {
    seq: 2,
    id: "m2",
    author: "b2",
    authorName: "Agent 2",
    emoji: "🫧",
    text: "Two emails need replies.",
    at: "2026-09-01T09:00:00Z",
  },
};

async function renderPage(
  props: Partial<React.ComponentProps<typeof GroupsPage>> = {},
): Promise<void> {
  await act(async () => {
    render(<GroupsPage onClose={() => undefined} {...props} />);
  });
}

beforeEach(() => {
  vi.mocked(listBlobs).mockResolvedValue(AGENTS);
  vi.mocked(listGroups).mockResolvedValue([DESK]);
  vi.mocked(listModels).mockResolvedValue({ models: [], defaultBlobModel: "" });
  vi.mocked(listGroupMessages).mockResolvedValue({
    messages: [
      {
        seq: 1,
        id: "m1",
        author: "b1",
        authorName: "Agent 1",
        emoji: "🫧",
        text: "VanMoof closed a **€40M** round.",
        at: "2026-09-01T08:00:00Z",
      },
    ],
    typing: [],
    lastSeq: 1,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.documentElement.classList.remove("platform-ios");
});

/** The Cast is one for both: what it draws is checked on each. */
const DEVICES = [
  ["the desktop", null],
  ["the iPhone", "platform-ios"],
] as const;

/** The composer's beam reads matchMedia once a member is replying. */
function stubMatchMedia(): void {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

/** Open Morning Desk's room from the temple: the click chooses it, and its card's
 *  button opens it. */
function openDesk(): void {
  fireEvent.click(screen.getByRole("button", { name: /^Morning Desk\./ }));
  fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
}

/** Open what the name at the top of the room holds: a panel, or a sheet on the iPhone. */
function titleMenu(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Morning Desk" }));
  return screen.getByRole("dialog", { name: "Morning Desk" });
}
/** What there is to know about the group, beside its room. */
const about = (): HTMLElement => screen.getByRole("complementary", { name: "About Morning Desk" });
/** Show one of its tabs. It opens on the one looked at last. */
function showTab(tab: "Who’s in" | "Files" | "Setup", side: HTMLElement): void {
  fireEvent.click(within(side).getByRole("button", { name: new RegExp(`^${tab}`) }));
}

describe("GroupsPage", () => {
  it.each(DEVICES)("stands the groups in the temple, on %s", async (_device, platform) => {
    if (platform) document.documentElement.classList.add(platform);
    await renderPage();
    const desk = screen.getByRole("button", { name: /^Morning Desk\./ });
    expect(desk.matches(".rf-temple .rf-band")).toBe(true);
    // A click chooses; nothing opens until the card's button is pressed.
    fireEvent.click(desk);
    expect(desk.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("log")).toBeNull();
    const card = screen.getByRole("region", { name: "Morning Desk" });
    expect(within(card).getByText(/Two emails need replies\./)).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Open chat" }));
    await screen.findByRole("log", { name: "Morning Desk conversation" });
  });

  it.each(DEVICES)("makes a new group in the form, on %s", async (_device, platform) => {
    if (platform) document.documentElement.classList.add(platform);
    await renderPage();
    if (platform) {
      // By the thumb, under the list.
      const dock = document.querySelector<HTMLElement>(".rf-dock") as HTMLElement;
      fireEvent.click(within(dock).getByRole("button", { name: "New group" }));
    } else fireEvent.click(screen.getAllByRole("button", { name: "New group" })[0] as HTMLElement);
    expect(screen.getByRole("form", { name: "New group" })).toBeTruthy();
    // Ready to type on a Mac; on the iPhone the keyboard waits until it is asked for.
    if (!platform) expect(document.activeElement).toBe(screen.getByLabelText("Name"));
    await act(async () => undefined);
  });

  it("from the temple, Edit opens the form and Cancel comes back to it", async () => {
    await renderPage();
    const card = screen.getByRole("region", { name: "Morning Desk" });
    fireEvent.click(within(card).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("heading", { name: "Edit Morning Desk", level: 1 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: "Groups", level: 1 })).toBeTruthy();
    // From the room, Cancel still goes back to the room.
    openDesk();
    await screen.findByRole("log", { name: "Morning Desk conversation" });
    fireEvent.click(within(titleMenu()).getByRole("button", { name: /^Edit/ }));
    expect(screen.getByRole("heading", { name: "Edit Morning Desk", level: 1 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("log", { name: "Morning Desk conversation" });
  });

  it("opens a group into its room, with replies formatted and the members on its message box", async () => {
    await renderPage();
    openDesk();
    const log = await screen.findByRole("log", { name: "Morning Desk conversation" });
    await waitFor(() => expect(within(log).getByText("€40M").tagName).toBe("STRONG"));
    const members = screen.getByRole("group", { name: "Members" });
    expect(within(members).getAllByRole("button")).toHaveLength(2);
  });

  it.each(DEVICES)("draws the Cast's room, on %s", async (_device, platform) => {
    if (platform) document.documentElement.classList.add(platform);
    await renderPage();
    openDesk();
    await screen.findByRole("log", { name: "Morning Desk conversation" });
    const members = screen.getByRole("group", { name: "Members" });
    expect(members.matches(".rf-crew .kleio-composer .rf-room-crew")).toBe(true);
    expect(document.querySelector(".kleio-split, .kleio-chat")).toBeNull();
    // The head is a specialist's chat's: the way back, then the name with what it holds.
    const heading = screen.getByRole("heading", { name: "Morning Desk", level: 1 });
    expect(heading.matches(".rf-crew > .rf-top > .rf-top-title")).toBe(true);
    expect(screen.getByRole("button", { name: "Back to groups" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    // How the group stands is beside the room, or in the iPhone's sheet.
    let side: HTMLElement;
    if (platform) {
      expect(screen.queryByRole("complementary")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "About Morning Desk" }));
      side = screen.getByRole("dialog", { name: "Morning Desk" });
    } else {
      expect(screen.queryByRole("button", { name: "About Morning Desk" })).toBeNull();
      side = about();
    }
    expect(side.querySelector(".rf-about > h2 + p")?.textContent).toBe("2 members");
    if (platform) {
      fireEvent.keyDown(side, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(
      within(titleMenu())
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual([
      expect.stringMatching(/^New conversation/),
      expect.stringMatching(/^Edit/),
      "Delete",
    ]);
  });

  it("goes back from Edit to the group's own chat, and says so", async () => {
    await renderPage({ open: { id: "g1", key: 1 } });
    await screen.findByRole("log", { name: "Morning Desk conversation" });
    fireEvent.click(within(titleMenu()).getByRole("button", { name: /^Edit/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Back to Morning Desk" }));
    expect(await screen.findByRole("log", { name: "Morning Desk conversation" })).toBeTruthy();
  });

  it("opens a member's own chat from who's in", async () => {
    const onSpecialist = vi.fn();
    await renderPage({ onSpecialist, open: { id: "g1", key: 1 } });
    await screen.findByRole("log", { name: "Morning Desk conversation" });
    showTab("Who’s in", about());
    fireEvent.click(within(about()).getByRole("button", { name: "Open Agent 1’s own chat" }));
    expect(onSpecialist).toHaveBeenCalledExactlyOnceWith("b1");
  });

  it("builds a new group from ticked agents, up to eight", async () => {
    vi.mocked(createGroup).mockResolvedValue({ ...DESK, id: "g2", name: "Crew", members: [] });
    await renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: "New group" })[0] as HTMLElement);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Crew" } });
    const picks = screen.getByRole("region", { name: "Who’s in" });
    const rows = within(picks).getAllByRole("button");
    for (const row of rows.slice(0, 8)) fireEvent.click(row);
    expect(screen.getByText("8 of 8. The group is full")).toBeTruthy();
    expect((rows[8] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Bring them together" }));
    await waitFor(() =>
      expect(createGroup).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Crew", members: AGENTS.slice(0, 8).map((a) => a.id) }),
      ),
    );
  });

  it("asks once, in place, before deleting a group from its room", async () => {
    vi.mocked(deleteGroup).mockResolvedValue(undefined);
    await renderPage();
    openDesk();
    fireEvent.click(within(titleMenu()).getByRole("button", { name: "Delete" }));
    // Asked where it is set up, not in a pop-up.
    expect(screen.queryByRole("dialog")).toBeNull();
    const question = within(about()).getByRole("group", { name: /^Delete Morning Desk/ });
    expect(deleteGroup).not.toHaveBeenCalled();
    vi.mocked(listGroups).mockResolvedValue([]);
    fireEvent.click(within(question).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteGroup).toHaveBeenCalledWith("g1"));
    // Gone, so it goes back to the list.
    expect(await screen.findByRole("heading", { name: "No groups yet" })).toBeTruthy();
  });

  it("asks before deleting a group from its form", async () => {
    vi.mocked(deleteGroup).mockResolvedValue(undefined);
    await renderPage();
    openDesk();
    fireEvent.click(within(titleMenu()).getByRole("button", { name: /^Edit/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(deleteGroup).not.toHaveBeenCalled();
    const confirm = screen.getByRole("dialog", { name: "Delete Morning Desk?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteGroup).toHaveBeenCalledWith("g1"));
  });

  it("starts a new conversation from its name's menu, after asking, and clears the old one", async () => {
    vi.mocked(newGroupSession).mockResolvedValue({ ...DESK, clearedThrough: 1 });
    await renderPage();
    openDesk();
    const log = await screen.findByRole("log", { name: "Morning Desk conversation" });
    await waitFor(() => expect(within(log).getByText("€40M")).toBeTruthy());

    fireEvent.click(within(titleMenu()).getByRole("button", { name: /^New conversation/ }));
    expect(newGroupSession).not.toHaveBeenCalled();
    const confirm = screen.getByRole("dialog", { name: "Start a new conversation?" });
    // A later poll still returns the old message: it stays cleared.
    vi.mocked(listGroupMessages).mockResolvedValue({
      messages: [],
      typing: [],
      lastSeq: 1,
      clearedThrough: 1,
    });
    fireEvent.click(within(confirm).getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(newGroupSession).toHaveBeenCalledWith("g1"));
    await waitFor(() => expect(within(log).queryByText("€40M")).toBeNull());
    expect(screen.queryByRole("dialog", { name: "Start a new conversation?" })).toBeNull();
  });

  it("shows a member's question with its buttons, says who asks, and sends your pick", async () => {
    stubMatchMedia();
    vi.mocked(answerGroupAsk).mockResolvedValue(undefined);
    vi.mocked(listGroupMessages).mockResolvedValue({
      messages: [],
      typing: ["b2"],
      lastSeq: 0,
      asks: {
        b2: {
          id: "ask-7",
          questions: [
            {
              id: "q1",
              question: "Which market?",
              kind: "choice",
              options: [{ label: "Lagos" }, { label: "Nairobi" }],
            },
          ],
        },
      },
    });
    await renderPage();
    openDesk();
    const log = await screen.findByRole("log", { name: "Morning Desk conversation" });
    await within(log).findByText("Which market?");
    const ask = within(log).getByRole("group", { name: "Agent 2 needs your answer" });
    expect(ask.querySelector(".cast-msg-who")?.textContent).toBe("Agent 2 asks");
    // While it waits on you, the question replaces "is answering".
    expect(within(log).queryByText(/is answering/)).toBeNull();

    fireEvent.click(within(log).getByRole("button", { name: /Nairobi/ }));
    await waitFor(() =>
      expect(answerGroupAsk).toHaveBeenCalledWith("g1", "ask-7", "answer", { q1: "Nairobi" }),
    );
  });

  it("drops messages another device's new session cleared", async () => {
    await renderPage();
    openDesk();
    const log = await screen.findByRole("log", { name: "Morning Desk conversation" });
    await waitFor(() => expect(within(log).getByText("€40M")).toBeTruthy());

    vi.mocked(listGroupMessages).mockResolvedValue({
      messages: [
        {
          seq: 2,
          id: "m2",
          author: "you",
          authorName: "You",
          emoji: "🙂",
          text: "Fresh start",
          at: "",
        },
      ],
      typing: [],
      lastSeq: 2,
      clearedThrough: 1,
    });
    await waitFor(() => expect(within(log).getByText("Fresh start")).toBeTruthy(), {
      timeout: 3000,
    });
    expect(within(log).queryByText("€40M")).toBeNull();
  });

  it("stops the group from the composer while a member is replying", async () => {
    stubMatchMedia();
    vi.mocked(stopGroup).mockResolvedValue(undefined);
    vi.mocked(listGroupMessages).mockResolvedValue({ messages: [], typing: ["b1"], lastSeq: 0 });
    await renderPage();
    openDesk();
    const stop = await screen.findByRole("button", { name: "Stop" });
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    await act(async () => {
      fireEvent.click(stop);
    });
    expect(stopGroup).toHaveBeenCalledWith("g1");
  });

  it("shows Send, not Stop, when nobody is replying", async () => {
    await renderPage();
    openDesk();
    await screen.findByRole("button", { name: "Send" });
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("points you to specialists first when there are none", async () => {
    vi.mocked(listBlobs).mockResolvedValue([]);
    vi.mocked(listGroups).mockResolvedValue([]);
    await renderPage();
    expect(screen.getByRole("heading", { name: "No groups yet" })).toBeTruthy();
    expect(screen.getByText(/Create a specialist first/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "New group" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe("a member's file link in a group", () => {
  it("opens the file in the viewer, asked of the host as that member's in the group", async () => {
    vi.mocked(listGroupMessages).mockResolvedValue({
      messages: [
        {
          seq: 1,
          id: "m1",
          author: "b1",
          authorName: "Agent 1",
          emoji: "🫧",
          text: "Drafted [the plan](out/plan.md).",
          at: "2026-09-01T08:00:00Z",
        },
      ],
      typing: [],
      lastSeq: 1,
    });
    vi.mocked(createFileShow).mockReturnValue(new Promise(() => {}));
    await act(async () => {
      render(
        <FileViewerProvider>
          <GroupsPage onClose={() => undefined} />
        </FileViewerProvider>,
      );
    });
    openDesk();
    fireEvent.click(await screen.findByRole("link", { name: "the plan" }));
    expect(await screen.findByRole("dialog", { name: "plan.md" })).toBeTruthy();
    expect(createFileShow).toHaveBeenCalledWith({
      source: "group",
      id: "g1",
      member: "b1",
      path: "out/plan.md",
    });
  });
});
