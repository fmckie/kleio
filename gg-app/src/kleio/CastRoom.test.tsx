// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CAST_NOW, castGroup, type RoomSize } from "./castFixtures";
import { ROOM_CROWD_FROM, roomOf } from "./castLayout";
import type { AskUserPrompt } from "../ask-user";
import { CastRoom } from "./CastRoom";
import { FileViewerProvider } from "./FileViewerProvider";
import { callsIn, letGo, listed } from "./refined/cast/RoomCrew";
import { boldCalls } from "./refined/cast/RoomTalk";
import roomCss from "./refined/cast/room.css?raw";
import talkCss from "./refined/cast/talk.css?raw";
import teamCss from "./refined/cast/team.css?raw";
import {
  answerGroupAsk,
  createFileShow,
  listGroupMessages,
  sendGroupMessage,
  stopGroup,
  type Blob,
  type GroupMessage,
  type GroupMessagesPage,
  type GroupTurnOutcome,
} from "./kleioApi";
import type * as KleioApi from "./kleioApi";

// Replies render through Markdown, which reaches the Tauri bridge on import.
vi.mock("../agent", () => ({ openProjectPath: vi.fn(), sendPrompt: vi.fn() }));
vi.mock("../RadioButton", () => ({ RadioButton: () => null }));
vi.mock("../WindowLayoutButton", () => ({ WindowLayoutButton: () => null }));
vi.mock("./kleioApi", async (importOriginal) => ({
  ...(await importOriginal<typeof KleioApi>()),
  listGroupMessages: vi.fn(),
  sendGroupMessage: vi.fn(),
  stopGroup: vi.fn(),
  newGroupSession: vi.fn(),
  answerGroupAsk: vi.fn(),
  createFileShow: vi.fn(),
}));

const onBack = vi.fn();
const onEdit = vi.fn();
const onDeleted = vi.fn();

/** The mockup's room of `size`, with the host's page changed by `over`. */
async function draw(
  size: RoomSize = 4,
  over: Partial<GroupMessagesPage> = {},
  change: (room: ReturnType<typeof castGroup>) => void = () => undefined,
): Promise<void> {
  const room = castGroup(size);
  change(room);
  vi.mocked(listGroupMessages).mockResolvedValue({ ...room.page, ...over });
  await act(async () => {
    render(
      <FileViewerProvider>
        <CastRoom
          group={room.group}
          blobs={room.blobs}
          onBack={onBack}
          onEdit={onEdit}
          onDeleted={onDeleted}
        />
      </FileViewerProvider>,
    );
  });
}

/** A quiet room: the conversation so far, nobody replying. */
const QUIET: Partial<GroupMessagesPage> = { typing: [], activity: {} };

const stage = (): HTMLElement => screen.getByRole("group", { name: "Members" });
const member = (name: string): HTMLElement =>
  within(stage()).getByRole("button", { name: new RegExp(`^Mention ${name}\\b`) });
const labels = (): (string | null)[] =>
  within(stage())
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));
const log = (): HTMLElement => screen.getByRole("log", { name: "Lisbon offsite conversation" });
const draft = (): HTMLTextAreaElement => screen.getByLabelText("Message Lisbon offsite");
/** What there is to know about the group, beside its room. */
const about = (): HTMLElement =>
  screen.getByRole("complementary", { name: "About Lisbon offsite" });
/** Tucked away, it is still in the page, but nothing in it can be reached. */
const tuckedAway = (): boolean =>
  about().querySelector(".rf-side-in")?.hasAttribute("inert") ?? false;
/** One of its tabs. It opens on the one looked at last, whichever group that was. */
const tab = (name: "Who’s in" | "Files" | "Setup", side = about()): HTMLElement =>
  within(side).getByRole("button", { name: new RegExp(`^${name}`) });
const showTab = (name: "Who’s in" | "Files" | "Setup", side?: HTMLElement): void => {
  fireEvent.click(tab(name, side));
};
const showButton = (): HTMLElement =>
  screen.getByRole("button", { name: /^Show about Lisbon offsite$/i });
const tuckButton = (): HTMLElement =>
  within(about()).getByRole("button", { name: /^Tuck away: about Lisbon offsite$/i });
const keptSides = (): unknown => JSON.parse(localStorage.getItem("kleio.sides") ?? "null");
/** Open what the group's name at the top holds. */
function titleMenu(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Lisbon offsite" }));
  return screen.getByRole("dialog", { name: "Lisbon offsite" });
}
/** Who stands out on the message box; nobody does when all are in full colour. */
const lit = (): string[] =>
  stage().classList.contains("has-lit")
    ? [...stage().querySelectorAll(".rf-room-mate.is-lit")].map(
        (b) => /^Mention ([^.]+)/.exec(b.getAttribute("aria-label") ?? "")?.[1] ?? "",
      )
    : [];
/** The line beside them. */
const words = (): string | null | undefined =>
  document.querySelector(".rf-room-perch .rf-talk-state")?.textContent;
const box = (): HTMLElement => draft().closest(".rf-room-box") as HTMLElement;
/** How the group stands, under its name beside the room. */
const standing = (): string | null | undefined =>
  about().querySelector(".rf-about > h2 + p")?.textContent;
const endings = (): (string | null)[] =>
  [...log().querySelectorAll(".rf-room-endings p")].map((p) => p.textContent);
const choice = (id: string, question: string, options: string[]): AskUserPrompt => ({
  id,
  questions: [{ id: "q1", question, kind: "choice", options: options.map((label) => ({ label })) }],
});

/** jsdom lays nothing out: give the page a width, so its side has room beside it or hasn't. */
function pageWidth(px: number): void {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: px });
}

beforeEach(() => {
  localStorage.clear();
  pageWidth(1240);
  vi.useFakeTimers({ now: CAST_NOW, toFake: ["Date"] });
});
afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

describe("the room, mid-turn", () => {
  it("stands the four members on the message box, each saying what it is doing", async () => {
    await draw();
    expect(labels()).toEqual([
      "Mention Scout. Replied",
      "Mention Ledger. Replied · handed over",
      "Mention Quill. Replying…",
      `Mention Courier. ${castGroup(4).blobs[3]?.job}`,
    ]);
    expect(stage().closest(".kleio-composer")).toBeTruthy();
    expect(stage().querySelectorAll(".rf-room-mate > .rf-god")).toHaveLength(4);
    // Quill is answering: it stands out, and nobody else does.
    expect(lit()).toEqual(["Quill"]);
  });

  it("says who is answering, and that Ledger, whose @mention called on it, handed over", async () => {
    await draw();
    expect(words()).toBe("Quill is answering, handed over by Ledger");
    // Never cut short, however narrow: the specialist's two-line limit is lifted.
    expect(roomCss).toMatch(
      /\.rf-room-perch > \.rf-talk-state > span:first-child \{\s*display: block;/,
    );
    // The conversation says it to a screen reader, so this line doesn't say it twice.
    expect(document.querySelector(".rf-room-perch .rf-talk-state")?.ariaHidden).toBe("true");
  });

  it("says beside the room that the group is answering, and goes back or to its form", async () => {
    await draw();
    expect(screen.getByRole("heading", { name: "Lisbon offsite", level: 1 })).toBeTruthy();
    expect(standing()).toBe("Answering");
    fireEvent.click(within(titleMenu()).getByRole("button", { name: /^Edit/ }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Back to groups" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("shows the conversation with who spoke and when, and Quill's steps as it replies", async () => {
    await draw();
    const mine = within(log()).getByText(/^Dinner for 12 on Saturday/);
    expect(mine.className).toBe("user-msg cast-bub");
    expect(mine.parentElement?.className).toBe("cast-msg is-you rf-room-yours");
    expect(mine.parentElement?.querySelector("time")?.textContent).toBe("14:05");

    const places = within(log()).getByText("Taberna do Largo");
    expect(places.tagName).toBe("STRONG");
    const scout = places.closest(".cast-msg") as HTMLElement;
    expect(scout.querySelector(".cast-msg-who")?.textContent).toBe("Scout14:07");
    expect(scout.querySelector(".assistant-text > .cast-bub")).toBeTruthy();
    expect(scout.querySelector(".cast-msg-who > .rf-god")).toBeTruthy();

    const replying = within(log()).getByRole("status");
    expect(replying.className).toBe("cast-msg");
    expect(replying.querySelector(".cast-msg-who")?.textContent).toBe("Quill is answering");
    expect(replying.querySelector(".cast-msg-who > .rf-god")).toBeTruthy();
    // One line says the newest; it opens into them all.
    const line = within(replying).getByRole("button", { name: /invite-draft\.md/ });
    expect(line.textContent).toContain("3 steps");
    fireEvent.click(line);
    const steps = within(replying).getByRole("list", { name: "What Quill is doing" });
    const rows = within(steps).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toMatch(/dinner-options\.md.*1s$/);
    expect(rows[2]?.textContent).toMatch(/invite-draft\.md.*live · 4s$/);
  });

  it("puts your message's time beside its bubble, not across the page from it", async () => {
    // The app's own bubble takes all the room to its left; this one leaves that to its row.
    render(<style>{`.user-msg { margin: 8px 0 8px auto; }${talkCss}${roomCss}`}</style>);
    document.body.classList.add("kleio-screen");
    await draw();
    const bubble = within(log()).getByText(/^Dinner for 12/);
    const row = getComputedStyle(bubble.parentElement as HTMLElement);
    const { marginLeft } = getComputedStyle(bubble);
    document.body.classList.remove("kleio-screen");
    expect([row.display, row.justifyContent, marginLeft]).toEqual(["flex", "flex-end", "0px"]);
  });

  it("marks the @Names in a reply in bold, and makes no link of them", async () => {
    await draw();
    const called = within(log()).getByText("@Quill");
    expect(called.tagName).toBe("STRONG");
    expect(called.closest("a")).toBeNull();
    expect(called.closest("p")?.textContent).toMatch(/^@Quill over to you for the invite/);
  });

  it("offers Stop while anyone replies, and stops the group", async () => {
    vi.mocked(stopGroup).mockResolvedValue(undefined);
    await draw();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(stopGroup).toHaveBeenCalledWith("lisbon"));
    expect(box().className).toContain("is-busy");
  });
});

describe("the room on the iPhone", () => {
  afterEach(() => document.documentElement.classList.remove("platform-ios"));

  it("keeps the head to one row: what can be done is under its name, the rest in a sheet", async () => {
    document.documentElement.classList.add("platform-ios");
    await draw();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Files/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "About Lisbon offsite" }));
    const sheet = screen.getByRole("dialog", { name: "Lisbon offsite" });
    expect(sheet.querySelector(".rf-about > h2 + p")?.textContent).toBe("Answering");
    showTab("Files", sheet);
    expect(within(sheet).getAllByRole("button", { name: /^Open .*, from/ })).toHaveLength(5);
    // Calling on someone puts the sheet away, back to the message it wrote in.
    showTab("Who’s in", sheet);
    fireEvent.click(within(sheet).getByRole("button", { name: /^Call on Scout\./ }));
    expect(draft().value).toBe("@Scout ");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const menu = titleMenu();
    expect(
      within(menu)
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual([
      expect.stringMatching(/^New conversation/),
      expect.stringMatching(/^Edit/),
      "Delete",
    ]);
    fireEvent.click(within(menu).getByRole("button", { name: /^Edit/ }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    // Each member is still the button that mentions them.
    fireEvent.click(member("Quill"));
    expect(draft().value).toBe("@Scout @Quill ");
  });
});

describe("the room at rest", () => {
  it("keeps one copy of each message when a poll answers with ones it already has", async () => {
    vi.useFakeTimers({ now: CAST_NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    await draw(4, QUIET);
    const count = log().querySelectorAll(".cast-msg").length;
    expect(count).toBeGreaterThan(0);
    // The host is asked again, and (as when two polls overlap) sends them all.
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(listGroupMessages).toHaveBeenCalledTimes(3);
    expect(log().querySelectorAll(".cast-msg")).toHaveLength(count);
  });

  it("shows nobody busy and no steps, and counts its members beside the room", async () => {
    await draw(4, QUIET);
    expect(lit()).toEqual([]);
    expect(box().className).not.toContain("is-busy");
    expect(within(log()).queryByRole("status")).toBeNull();
    expect(log().querySelector(".rf-talk-steps")).toBeNull();
    expect(standing()).toBe("4 members");
    expect(words()).toBe("Pick who answers");
    expect(labels().slice(0, 2)).toEqual(["Mention Scout. Replied", "Mention Ledger. Replied"]);
  });

  it("writes an @Name when you tap someone, and takes it out when you tap again", async () => {
    await draw(4, QUIET);
    fireEvent.click(member("Scout"));
    expect(draft().value).toBe("@Scout ");
    expect(document.activeElement).toBe(draft());
    expect(member("Scout").getAttribute("aria-pressed")).toBe("true");
    expect(lit()).toEqual(["Scout"]);
    expect(words()).toBe("Scout will answer");

    fireEvent.click(member("Quill"));
    expect(draft().value).toBe("@Scout @Quill ");
    fireEvent.click(member("Courier"));
    expect(words()).toBe("Scout answers, then Quill and Courier");

    fireEvent.click(member("Quill"));
    expect(draft().value).toBe("@Scout @Courier ");
    expect(member("Quill").getAttribute("aria-pressed")).toBe("false");
    expect(lit()).toEqual(["Scout", "Courier"]);
    // What you wrote around the names stays.
    fireEvent.change(draft(), { target: { value: "@Scout and @courier, find a table" } });
    fireEvent.click(member("Courier"));
    expect(draft().value).toBe("@Scout and , find a table");
    fireEvent.click(member("Scout"));
    expect(draft().value).toBe("and , find a table");
    expect(lit()).toEqual([]);
    expect(words()).toBe("Pick who answers");
  });

  it("keeps the group draft free of horizontal scrollbars while long drafts scroll vertically", async () => {
    render(<style>{talkCss + roomCss}</style>);
    await draw(4, QUIET);
    const field = draft();
    expect(getComputedStyle(field).overflowX).toBe("hidden");
    Object.defineProperty(field, "scrollHeight", { value: 440 });
    fireEvent.change(field, { target: { value: "A line of text\n".repeat(20) } });
    expect(getComputedStyle(field).overflowX).toBe("hidden");
    expect(getComputedStyle(field).overflowY).toBe("auto");
  });

  it("sends what you type, and only then", async () => {
    vi.mocked(sendGroupMessage).mockResolvedValue({} as GroupMessage);
    await draw(4, QUIET);
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    fireEvent.change(draft(), { target: { value: "  Book Taberna do Largo.  " } });
    expect(send.disabled).toBe(false);
    await act(async () => {
      fireEvent.keyDown(draft(), { key: "Enter" });
    });
    expect(sendGroupMessage).toHaveBeenCalledWith("lisbon", "Book Taberna do Largo.");
    expect(draft().value).toBe("");
  });

  it("sends a ready-made line as it is, and puts it in the message box if that fails", async () => {
    vi.mocked(sendGroupMessage).mockResolvedValueOnce({} as GroupMessage);
    await draw(4, { messages: [], typing: [], lastSeq: 0, outcomes: {}, activity: {} });
    await act(async () => {
      fireEvent.click(within(log()).getByRole("button", { name: "Introduce yourselves" }));
    });
    expect(sendGroupMessage).toHaveBeenCalledWith("lisbon", "Introduce yourselves");
    expect(draft().value).toBe("");

    // One that didn't arrive goes in the message box, to try again.
    vi.mocked(sendGroupMessage).mockRejectedValueOnce(new Error("Your host is asleep."));
    await act(async () => {
      fireEvent.click(within(log()).getByRole("button", { name: "What should we start with?" }));
    });
    expect(sendGroupMessage).toHaveBeenLastCalledWith("lisbon", "What should we start with?");
    expect(draft().value).toBe("What should we start with?");
    expect(screen.getByRole("alert").textContent).toBe("Your host is asleep.");
  });

  it("says it is opening, then greets an empty conversation with nobody greyed out", async () => {
    let land: (page: GroupMessagesPage) => void = () => undefined;
    const room = castGroup(4);
    vi.mocked(listGroupMessages).mockReturnValue(new Promise((resolve) => (land = resolve)));
    render(
      <CastRoom
        group={room.group}
        blobs={room.blobs}
        onBack={onBack}
        onEdit={onEdit}
        onDeleted={onDeleted}
      />,
    );
    expect(within(log()).getByText("Opening…")).toBeTruthy();
    await act(async () => land({ messages: [], typing: [], lastSeq: 0 }));
    expect(within(log()).getByText(/^Say hello\. The best-placed specialist starts/)).toBeTruthy();
    expect(within(log()).getByRole("heading", { name: "Lisbon offsite" })).toBeTruthy();
    expect(within(log()).getByText("Scout, Ledger, Quill and Courier, in one place.")).toBeTruthy();
    // They stand in the middle of the page, once, and nobody has had a turn: all in colour.
    expect(log().contains(stage())).toBe(true);
    expect(lit()).toEqual([]);
    expect(labels()).toEqual(room.blobs.map((b) => `Mention ${b.name}. ${b.job}`));
    fireEvent.click(within(log()).getByRole("button", { name: "Change who’s in" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("says why when the host can't be reached", async () => {
    const room = castGroup(4);
    vi.mocked(listGroupMessages).mockRejectedValue(new Error("Your host is asleep."));
    await act(async () => {
      render(
        <CastRoom
          group={room.group}
          blobs={room.blobs}
          onBack={onBack}
          onEdit={onEdit}
          onDeleted={onDeleted}
        />,
      );
    });
    expect(screen.getByRole("alert").textContent).toBe("Your host is asleep.");
    expect(within(log()).queryByText("Opening…")).toBeNull();
  });
});

describe("how a turn ended", () => {
  const ended = (outcomes: Record<string, GroupTurnOutcome>): Partial<GroupMessagesPage> => ({
    ...QUIET,
    outcomes,
  });

  it("says each ending in the conversation, with a stop's reason", async () => {
    await draw(
      4,
      ended({
        scout: { kind: "passed", reason: "" },
        ledger: { kind: "timed_out", reason: "took over 2 min" },
        quill: { kind: "budget_exhausted", reason: "the group's turns ran out" },
        courier: { kind: "unavailable", reason: "" },
      }),
    );
    expect(labels()).toEqual([
      "Mention Scout. Passed",
      "Mention Ledger. Stopped: took over 2 min",
      "Mention Quill. Not reached: the group's turns ran out",
      "Mention Courier. Couldn't start",
    ]);
    expect(endings()).toEqual([
      "Scout had nothing to add",
      "Ledger stopped: took over 2 min",
      "Quill didn’t get a turn: the group's turns ran out",
      "Courier couldn’t start",
    ]);
    expect(lit()).toEqual([]);
  });

  it("puts those with nothing to add on one line, and says nothing of those who replied", async () => {
    const passed: GroupTurnOutcome = { kind: "passed", reason: "" };
    await draw(4, ended({ scout: { kind: "replied", reason: "" }, ledger: passed, quill: passed }));
    expect(endings()).toEqual(["Ledger and Quill had nothing to add"]);
  });

  it("words a failed turn and an ending this build doesn't know", async () => {
    await draw(
      4,
      ended({
        scout: { kind: "failed", reason: "Gmail needs signing in" },
        ledger: { kind: "left_early", reason: "" } as unknown as GroupTurnOutcome,
      }),
    );
    expect(labels().slice(0, 2)).toEqual([
      "Mention Scout. Failed: Gmail needs signing in",
      "Mention Ledger. Ended",
    ]);
    expect(endings()).toEqual([
      "Scout couldn’t finish: Gmail needs signing in",
      "Ledger’s turn ended",
    ]);
  });
});

describe("several at once", () => {
  it("lights each one answering, with its own steps, and names nobody without a handoff", async () => {
    const quill = castGroup(4).page.activity?.quill ?? [];
    await draw(4, {
      typing: ["scout", "quill"],
      outcomes: {},
      activity: { quill },
      // The newest message is yours: you chose who replies, nobody handed over.
      messages: castGroup(4).page.messages.slice(0, 5),
    });
    expect(lit()).toEqual(["Scout", "Quill"]);
    expect(words()).toBe("Scout and Quill are answering");
    const replying = within(log()).getAllByRole("status");
    expect(replying.map((r) => r.querySelector(".cast-msg-who")?.textContent)).toEqual([
      "Scout is answering",
      "Quill is answering",
    ]);
    // Scout has made no tool call yet, so it has no steps to show.
    expect(replying[0]?.querySelector(".rf-talk-steps")).toBeNull();
    expect(replying[1]?.querySelector(".rf-talk-steps")).toBeTruthy();
  });

  it("shows a member's question in place of its steps, and sends your pick", async () => {
    vi.mocked(answerGroupAsk).mockResolvedValue(undefined);
    await draw(4, {
      typing: ["scout", "quill"],
      asks: { quill: choice("ask-7", "Which evening?", ["Friday", "Saturday"]) },
    });
    expect(asks("Quill").querySelector(".cast-msg-who")?.textContent).toBe("Quill asks");
    expect(
      within(log())
        .getAllByRole("status")
        .map((r) => r.querySelector(".cast-msg-who")?.textContent),
    ).toEqual(["Scout is answering"]);
    fireEvent.click(within(log()).getByRole("button", { name: /Saturday/ }));
    await waitFor(() =>
      expect(answerGroupAsk).toHaveBeenCalledWith("lisbon", "ask-7", "answer", { q1: "Saturday" }),
    );
  });
});

const asks = (name: string): HTMLElement =>
  within(log()).getByRole("group", { name: `${name} needs your answer` });

describe("a question waiting on you", () => {
  const evening = choice("ask-7", "Which evening?", ["Friday", "Saturday"]);
  const waiting = (quill: AskUserPrompt): Partial<GroupMessagesPage> => ({
    typing: ["quill"],
    activity: {},
    asks: { quill },
  });

  it("says who waits for you, with nobody dimmed and no busy ring", async () => {
    await draw(4, waiting(evening));
    expect(words()).toBe("Quill is waiting for you");
    expect(standing()).toBe("Waiting for you");
    expect(lit()).toEqual([]);
    expect(member("Quill").getAttribute("aria-label")).toBe("Mention Quill. Waiting for you");
    expect(box().className).not.toContain("is-busy");
    // Nor does calling on someone dim the rest while it waits.
    fireEvent.click(member("Scout"));
    expect(lit()).toEqual([]);
  });

  it("can be stopped with nothing written, and keeps its answers to press", async () => {
    vi.mocked(stopGroup).mockResolvedValue(undefined);
    await draw(4, waiting(evening));
    expect(box().className).not.toContain("is-empty");
    expect(within(asks("Quill")).getByRole("button", { name: /Saturday/ })).toBeTruthy();
    fireEvent.change(draft(), { target: { value: "Sunday" } });
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    fireEvent.change(draft(), { target: { value: "" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    });
    expect(stopGroup).toHaveBeenCalledWith("lisbon");
  });

  it("says are, not is, with two questions open, and a number key answers only the first", async () => {
    vi.mocked(answerGroupAsk).mockResolvedValue(undefined);
    await draw(4, {
      typing: ["scout", "quill"],
      asks: { scout: choice("ask-6", "Which hotel?", ["Bairro", "Chiado"]), quill: evening },
    });
    expect(words()).toBe("Scout and Quill are waiting for you");
    // What you type answers the first, so only that one offers it.
    expect(
      within(asks("Scout")).getByText("Press 1 or 2, or type your own answer below."),
    ).toBeTruthy();
    expect(within(asks("Quill")).getByText("Press 1 or 2 to choose.")).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "2" });
    });
    expect(answerGroupAsk).toHaveBeenCalledTimes(1);
    expect(answerGroupAsk).toHaveBeenCalledWith("lisbon", "ask-6", "answer", { q1: "Chiado" });
    expect(words()).toBe("Quill is waiting for you");
  });

  it("draws each answer as a quiet button, with its hint and which one is recommended", async () => {
    await draw(
      4,
      waiting({
        id: "ask-8",
        questions: [
          {
            id: "q1",
            question: "Which table?",
            kind: "choice",
            detail: "Both have a view.",
            options: [
              { label: "Inside", hint: "Quieter", recommended: true },
              { label: "Outside" },
            ],
          },
        ],
      }),
    );
    const options = within(within(asks("Quill")).getByRole("group", { name: "Which table?" }));
    const buttons = options.getAllByRole("button");
    expect(buttons.map((b) => b.className)).toEqual(["rf-quiet", "rf-quiet"]);
    expect(buttons[0]?.textContent).toBe("1InsideQuieterRecommended");
    expect(within(asks("Quill")).getByText("Both have a view.")).toBeTruthy();
    expect(asks("Quill").querySelector(".ask-band, .btn")).toBeNull();
  });

  it("sends once every question has an answer: several picks, then typed words", async () => {
    vi.mocked(answerGroupAsk).mockReturnValue(new Promise(() => {}));
    await draw(
      4,
      waiting({
        id: "ask-9",
        questions: [
          {
            id: "who",
            question: "Who is coming?",
            kind: "multi",
            options: [{ label: "Mara", value: "mara" }, { label: "Jon" }, { label: "Priya" }],
          },
          { id: "where", question: "Which hotel?", kind: "text" },
        ],
      }),
    );
    const ask = within(asks("Quill"));
    expect(ask.getByText("1. Who is coming?")).toBeTruthy();
    const none = ask.getByRole("button", { name: "Choose at least one" }) as HTMLButtonElement;
    expect(none.disabled).toBe(true);
    for (const name of ["Mara", "Jon", "Priya", "Jon"])
      fireEvent.click(ask.getByRole("button", { name }));
    expect(ask.getByRole("button", { name: "Mara" }).getAttribute("aria-pressed")).toBe("true");
    expect(ask.getByRole("button", { name: "Jon" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(ask.getByRole("button", { name: "Confirm 2 selected" }));
    // A change of mind after confirming is what gets sent.
    fireEvent.click(ask.getByRole("button", { name: "Priya" }));
    expect(answerGroupAsk).not.toHaveBeenCalled();

    const field = ask.getByRole("textbox", { name: "Which hotel?" });
    expect((ask.getByRole("button", { name: "Answer" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "  Bairro Alto " } });
    fireEvent.click(ask.getByRole("button", { name: "Answer" }));
    expect(answerGroupAsk).toHaveBeenCalledWith("lisbon", "ask-9", "answer", {
      who: ["mara"],
      where: "Bairro Alto",
    });
    // On its way: your answers, and nothing left to press.
    expect(asks("Quill").querySelector(".user-msg")?.textContent).toBe("mara · Bairro Alto");
    expect(ask.queryAllByRole("button")).toEqual([]);
  });

  it("takes what you type in the message box as the answer, and a letter goes there", async () => {
    vi.mocked(answerGroupAsk).mockResolvedValue(undefined);
    await draw(4, waiting(evening));
    fireEvent.keyDown(document.body, { key: "S" });
    expect(draft().value).toBe("S");
    expect(document.activeElement).toBe(draft());
    fireEvent.change(draft(), { target: { value: "Sunday" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    expect(answerGroupAsk).toHaveBeenCalledWith("lisbon", "ask-7", "answer", { q1: "Sunday" });
    expect(sendGroupMessage).not.toHaveBeenCalled();
    expect(within(log()).queryByText("Which evening?")).toBeNull();
  });

  it("says so when your answer doesn't arrive, and lets you pick again", async () => {
    vi.mocked(answerGroupAsk).mockRejectedValueOnce(new Error("Your host is asleep."));
    await draw(4, waiting(evening));
    await act(async () => {
      fireEvent.click(within(log()).getByRole("button", { name: /Friday/ }));
    });
    expect(within(asks("Quill")).getByRole("alert").textContent).toBe(
      "Your answer didn’t send: Your host is asleep.",
    );
    vi.mocked(answerGroupAsk).mockResolvedValue(undefined);
    await act(async () => {
      fireEvent.click(within(log()).getByRole("button", { name: /Saturday/ }));
    });
    expect(answerGroupAsk).toHaveBeenLastCalledWith("lisbon", "ask-7", "answer", {
      q1: "Saturday",
    });
  });
});

describe("a full room", () => {
  it("stands eight closer together, with only those in the turn saying anything", async () => {
    await draw(8);
    // Seven gaps between eight: their step narrows with each one more.
    expect(stage().style.getPropertyValue("--gaps")).toBe("7");
    expect(document.querySelector(".rf-room-perch")?.classList.contains("is-many")).toBe(true);
    expect(labels()).toEqual([
      "Mention Scout. Replied",
      "Mention Ledger. Handed over",
      "Mention Courier",
      "Mention Atlas",
      "Mention Tempo",
      "Mention Chef",
      "Mention Quill. Replying…",
      "Mention Concierge",
    ]);
    expect(lit()).toEqual(["Quill"]);
    expect(words()).toBe("Quill is answering, handed over by Ledger");
  });

  it("calls on any of the eight, in the order you tap them", async () => {
    await draw(8, QUIET);
    fireEvent.click(member("Concierge"));
    fireEvent.click(member("Atlas"));
    expect(draft().value).toBe("@Concierge @Atlas ");
    expect(words()).toBe("Concierge answers, then Atlas");
  });
});

describe("the names in a message", () => {
  const four = castGroup(4).blobs;
  const ann = { ...four[0], id: "ann", name: "Ann" } as Blob;
  const annLee = { ...four[1], id: "ann-lee", name: "Ann Lee" } as Blob;

  it("reads them as the host does: the longest first, whole, in any case", () => {
    const called = (text: string): string[] => callsIn(text, [ann, annLee]).map((c) => c.blob.id);
    expect(called("@ann lee, then @Ann")).toEqual(["ann-lee", "ann"]);
    expect(called("@Anna and @Ann_1")).toEqual([]);
    expect(letGo("@Ann Lee hello @Ann", ann, [ann, annLee])).toBe("@Ann Lee hello ");
    expect(listed(["Ann", "Bo", "Cy"])).toBe("Ann, Bo and Cy");
  });

  it("bolds them in a reply, but never inside code, a link or an address", () => {
    const bold = (text: string): string => boldCalls(text, [ann, annLee]);
    expect(bold("so @Ann, ask @Ann Lee.")).toBe("so **@Ann**, ask **@Ann Lee**.");
    for (const same of [
      "run `@Ann` now",
      "```\n@Ann\n```",
      "text\n\n    @Ann\n",
      "[her](https://x.com/@Ann)",
      "https://x.com/@Ann",
      "me@Ann",
      "\\@Ann",
    ])
      expect(bold(same), same).toBe(same);
  });
});

describe("the room's rules", () => {
  const blobs = (size: RoomSize): Blob[] => castGroup(size).blobs;
  const says = (author: string, text: string): GroupMessage => ({
    seq: 1,
    id: "m1",
    author,
    authorName: author,
    emoji: "",
    text,
    at: CAST_NOW.toISOString(),
  });
  const room = (
    members: Blob[],
    typing: string[],
    messages: GroupMessage[] = [],
  ): ReturnType<typeof roomOf> => roomOf(members, { typing, outcomes: {}, messages });

  it("is a full room from six members", () => {
    expect(ROOM_CROWD_FROM).toBe(6);
    const eight = blobs(8);
    expect(room(eight.slice(0, 5), []).crowd).toBe(false);
    expect(room(eight.slice(0, 6), []).crowd).toBe(true);
    expect(room([], []).members).toEqual([]);
  });

  it("reads a handoff only from a member's newest message to one now replying", () => {
    const four = blobs(4);
    expect(room(four, ["quill"], [says("ledger", "@Quill over to you.")]).handoff).toEqual({
      from: 1,
      to: 2,
    });
    // Back along the shelf.
    expect(room(four, ["scout"], [says("courier", "@scout, one more check?")]).handoff).toEqual({
      from: 3,
      to: 0,
    });
    // Yours hands over to nobody; nor does a mention of someone who isn't replying,
    // of itself, or of a longer name that only starts the same.
    expect(room(four, ["quill"], [says("you", "@Quill please")]).handoff).toBeNull();
    expect(room(four, ["scout"], [says("ledger", "@Quill over to you.")]).handoff).toBeNull();
    expect(room(four, ["ledger"], [says("ledger", "@Ledger again")]).handoff).toBeNull();
    expect(room(four, ["quill"], [says("ledger", "@Quillon is not here")]).handoff).toBeNull();
    expect(room(four, ["quill"]).handoff).toBeNull();
  });

  it("marks who handed over even before the host reports how its turn ended", () => {
    const state = (size: RoomSize): string | undefined =>
      room(blobs(size), ["quill"], [says("ledger", "@Quill over to you.")]).members[1]?.state;
    expect(state(4)).toBe("Handed over");
    expect(state(8)).toBe("Handed over");
  });
});

describe("the side about the group", () => {
  it("lists what was shared in rows, newest first, each with who shared it", async () => {
    await draw();
    showTab("Files");
    expect(tab("Files").textContent).toBe("Files5");
    const rows = within(
      within(about()).getByRole("list", {
        name: "Files, newest first",
      }),
    ).getAllByRole("button");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Open Offsite budget, from Ledger",
      "Open Dinner options, from Scout",
      "Open Late arrivals, from Courier",
      "Open Lisbon agenda (draft), from Quill",
      "Open Chiado walking map, from Scout",
    ]);
    expect(rows.map((r) => r.querySelector(".rf-item-under")?.textContent)).toEqual([
      "From Ledger",
      "From Scout",
      "From Courier",
      "From Quill",
      "From Scout",
    ]);
    // A sheet, words, a table, a document and a site: each kind has its own picture.
    const kinds = rows.map((r) => r.querySelector(":scope > svg")?.innerHTML);
    expect(kinds.every(Boolean)).toBe(true);
    expect(new Set(kinds).size).toBe(5);
    for (const r of rows) expect(r.querySelector(".rf-about-god > .rf-god")).toBeTruthy();
    expect(rows[0]?.getAttribute("title")).toBe("out/offsite-budget.xlsx");
  });

  it("opens a row's file in the viewer, asked of the host as that member's in the group", async () => {
    vi.mocked(createFileShow).mockReturnValue(new Promise(() => {}));
    await draw();
    showTab("Files");
    fireEvent.click(screen.getByRole("button", { name: "Open Dinner options, from Scout" }));
    expect(await screen.findByRole("dialog", { name: "Dinner options" })).toBeTruthy();
    expect(createFileShow).toHaveBeenCalledWith({
      source: "group",
      id: "lisbon",
      member: "scout",
      path: "out/dinner-options.md",
    });
  });

  it("tucks away and comes back from the head, and remembers", async () => {
    await draw();
    expect(about().className).toBe("rf-side is-right is-open");
    expect(tuckedAway()).toBe(false);
    expect(showButton().getAttribute("aria-controls")).toBe(about().id);
    expect(showButton().getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(tuckButton());
    expect(about().className).toBe("rf-side is-right");
    expect(tuckedAway()).toBe(true);
    expect(showButton().getAttribute("aria-expanded")).toBe("false");
    expect(showButton().hasAttribute("inert")).toBe(false);
    expect(keptSides()).toEqual({ right: false });
    // The room is all still there.
    expect(labels()).toHaveLength(4);

    fireEvent.click(showButton());
    expect(about().className).toBe("rf-side is-right is-open");
    expect(tuckedAway()).toBe(false);
    expect(keptSides()).toEqual({ right: true });
  });

  it("stays away when it was left away", async () => {
    localStorage.setItem("kleio.sides", JSON.stringify({ right: false }));
    await draw();
    expect(tuckedAway()).toBe(true);
    expect(showButton().getAttribute("aria-expanded")).toBe("false");
  });

  it("says what Files is for before anything is shared", async () => {
    await draw(4, { messages: castGroup(4).page.messages.slice(0, 1) });
    showTab("Files");
    expect(
      within(about()).getByText("Nothing yet. What they make together is kept here."),
    ).toBeTruthy();
    expect(tab("Files").textContent).toBe("Files");
    expect(within(about()).queryByRole("list")).toBeNull();
  });

  it("lies over the room in a narrow window, away until asked for, and Escape or a press outside puts it away", async () => {
    pageWidth(1000);
    await draw();
    expect(tuckedAway()).toBe(true);
    fireEvent.click(showButton());
    expect(about().className).toBe("rf-side is-right is-over");
    expect(tuckedAway()).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(tuckedAway()).toBe(true);

    fireEvent.click(showButton());
    expect(tuckedAway()).toBe(false);
    fireEvent.pointerDown(log());
    expect(tuckedAway()).toBe(true);
    // A narrow window's choice is for now only.
    expect(keptSides()).toBeNull();
  });
});

describe("a member who has gone", () => {
  it("says a specialist was deleted, and keeps its old messages readable", async () => {
    await draw(4, QUIET, (room) => {
      room.group.members.push("retired");
      room.blobs.splice(0, 1);
    });
    // Over the conversation, and under those who are still in it.
    const said = "2 deleted specialists. Edit the group to remove them.";
    expect(document.querySelector(".cast-room-main > .rf-room-note")?.textContent).toBe(said);
    showTab("Who’s in");
    expect(within(about()).getByText(said)).toBeTruthy();
    expect(labels()).toHaveLength(3);
    expect(standing()).toBe("5 members");
    // Scout is gone, its messages stay, with an empty place for its face.
    const scout = within(log()).getByText("Taberna do Largo").closest(".cast-msg") as HTMLElement;
    expect(scout.querySelector(".cast-msg-who > .kleio-member-gone")).toBeTruthy();
    expect(scout.querySelector(".cast-msg-who")?.textContent).toBe("Scout14:07");
  });

  it("asks nobody to pick in a group of one", async () => {
    await draw(4, QUIET, (room) => {
      room.group.members.splice(1);
      room.blobs.splice(1);
    });
    expect(labels()).toHaveLength(1);
    expect(words()).toBe("");
    fireEvent.click(member("Scout"));
    expect(words()).toBe("Scout will answer");
  });
});

describe("the room with reduced motion", () => {
  const still = (css: string): string =>
    [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{\n([\s\S]*?)\n\}/g)]
      .map((m) => m[1])
      .join("\n");

  it("holds everything in the room still", async () => {
    /** The rules of a stylesheet, or of one of its blocks, that set `property`. */
    const setting = (css: string, property: string): string[] =>
      [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, , body = ""]) => new RegExp(`(^|[\\s;])${property}:`).test(body))
        .flatMap(([, selectors = ""]) => selectors.split(/,(?![^(]*\))/).map((s) => s.trim()));
    const welcome = /@media \(prefers-reduced-motion: no-preference\) \{\n([\s\S]*?)\n\}/g;
    const less = /@media \(prefers-reduced-motion: reduce\) \{\n[\s\S]*?\n\}/g;
    const sheets = [teamCss, roomCss, talkCss].map((css) => css.replace(/\/\*[\s\S]*?\*\//g, ""));
    for (const css of sheets) {
      const always = css.replace(welcome, "").replace(less, "");
      // What turns or breathes does so only where motion is welcome.
      expect(setting(always, "animation")).toEqual([]);
      // What eases is told not to where it isn't.
      const stopped = [...still(css).matchAll(/([^{}]+)\{\s*transition: none;/g)].map((m) =>
        (m[1] ?? "").trim(),
      );
      expect(stopped).toEqual(setting(always, "transition"));
    }
    expect(sheets.flatMap((css) => setting(still(css), "transition"))).toEqual([
      ".rf-room-mate > .rf-god",
      ".rf-talk-box",
    ]);
    const moving = sheets.flatMap((css) =>
      [...css.matchAll(welcome)].flatMap((m) => setting(m[1] ?? "", "animation")),
    );
    expect(moving).toEqual(
      expect.arrayContaining([".rf-talk-box.is-busy::before", ".rf-talk-working"]),
    );
    // Those are what the room draws.
    await draw();
    for (const sel of [".rf-room-mate > .rf-god", ".rf-talk-working", ".rf-talk-box.is-busy"])
      expect(document.querySelectorAll(sel).length, sel).toBeGreaterThan(0);
  });

  it("declares no animation or easing in the room's styles on anything outside it", () => {
    const styles = roomCss
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g, "");
    const moving = (property: string): string[] =>
      [...styles.matchAll(new RegExp(`([^{}]+)\\{[^{}]*\\b${property}:`, "g"))].map((m) =>
        (m[1] ?? "").trim(),
      );
    expect(moving("animation")).toEqual([]);
    expect(moving("transition")).toEqual([".rf-room-mate > .rf-god"]);
    expect(still(roomCss)).toMatch(/\.rf-room-mate > \.rf-god \{\s*transition: none;/);
  });
});
