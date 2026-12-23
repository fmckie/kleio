// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listBlobs, listGroups, type Blob, type Group, type Schedule } from "../../../kleioApi";
import type { SideDockControl } from "../../SideDock";
import { AsideContext, type Aside } from "./aside";
import { LeftSide } from "./LeftSide";
import { SideCall } from "./SideCall";
import { forgetCrew, SideCrew, type CrewPick } from "./SideCrew";

vi.mock("../../../kleioApi", async (original) => ({
  ...(await original<object>()),
  listBlobs: vi.fn(),
  listGroups: vi.fn(),
}));
vi.mock("../../../../RadioButton", () => ({ RadioButton: () => null }));
vi.mock("../../../../WindowLayoutButton", () => ({ WindowLayoutButton: () => null }));
vi.mock("../../../../ChatPicker", () => ({ ChatPicker: () => <p>The chats</p> }));

const blobsMock = vi.mocked(listBlobs);
const groupsMock = vi.mocked(listGroups);
const nav = { home: vi.fn(), go: vi.fn(), settings: vi.fn(), crew: vi.fn() };

const NOW = new Date(2026, 11, 23, 12, 0);
const at = (hour: number): string => new Date(2026, 11, 23, hour, 0).toISOString();
const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: "s1",
  label: "Morning news",
  prompt: "News",
  kind: "daily",
  time: "15:00",
  timezone: "Europe/London",
  enabled: true,
  notify: true,
  nextRunAt: at(15),
  ...over,
});
const blob = (name: string, over: Partial<Blob> = {}): Blob => ({
  id: name.toLowerCase(),
  name,
  emoji: "",
  color: "sky",
  job: `The job of ${name}`,
  model: null,
  createdAt: at(1),
  updatedAt: at(1),
  schedules: [],
  running: false,
  ...over,
});
const failed = (error?: string): Partial<Blob> => ({
  lastRun: {
    id: "r1",
    blobId: "x",
    scheduleId: null,
    label: "News",
    startedAt: at(8),
    endedAt: at(9),
    outcome: "error",
    ...(error ? { error } : {}),
  },
});
const group = (name: string, over: Partial<Group> & { waiting?: boolean } = {}): Group => ({
  id: name.toLowerCase(),
  name,
  emoji: "",
  color: "sky",
  members: ["eos", "nyx"],
  createdAt: at(1),
  updatedAt: at(1),
  typing: [],
  ...over,
});
const said = (text: string): Partial<Group> => ({
  lastMessage: { seq: 1, id: "m1", author: "eos", authorName: "Eos", emoji: "", text, at: at(9) },
});

const slot = document.createElement("span");
const tree = (current?: CrewPick, stamp = 0): React.ReactElement => {
  const aside: Aside = {
    slot,
    stamp,
    here: "specialists",
    title: "",
    live: null,
    seeAll: vi.fn(),
  };
  return (
    <AsideContext.Provider value={aside}>
      <SideCrew nav={nav} current={current} />
    </AsideContext.Provider>
  );
};
const settle = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
async function show(current?: CrewPick): Promise<ReturnType<typeof render>> {
  const view = render(tree(current));
  await settle();
  return view;
}
const row = (name: string): HTMLElement => screen.getByTitle(name);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  document.body.append(slot);
  blobsMock.mockResolvedValue([blob("Eos"), blob("Nyx")]);
  groupsMock.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  forgetCrew();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("SideCrew", () => {
  it("lists the groups first, and names no group when there are none", async () => {
    const view = await show();
    expect(screen.queryByRole("region", { name: "Groups" })).toBeNull();
    groupsMock.mockResolvedValue([group("Council", said("**Two** ideas"))]);
    view.rerender(tree(undefined, 1));
    await settle();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Groups",
      "Specialists",
    ]);
    expect(within(row("Council")).getByText("Eos: Two ideas")).toBeDefined();
    expect(row("Council").querySelectorAll("canvas")).toHaveLength(2);
    expect(row("Nyx").querySelectorAll("canvas")).toHaveLength(1);
  });

  it("draws at most three of a group, and says when nobody has spoken", async () => {
    blobsMock.mockResolvedValue(["Eos", "Nyx", "Pan", "Iris"].map((name) => blob(name)));
    groupsMock.mockResolvedValue([group("Council", { members: ["eos", "nyx", "pan", "iris"] })]);
    await show();
    expect(row("Council").querySelectorAll("canvas")).toHaveLength(3);
    expect(within(row("Council")).getByText("No messages yet")).toBeDefined();
  });

  it.each<[string, Partial<Blob>, string]>([
    [
      "a question",
      { waiting: { kind: "question", text: "Which one?", since: at(9) } },
      "Which one?",
    ],
    [
      "an app",
      { waiting: { kind: "app", toolkit: "gmail", name: "Gmail", since: at(9) } },
      "Sign in to Gmail",
    ],
    ["a failure", failed("No key."), "Last run failed: No key."],
    ["a failure without words", failed(), "Last run failed"],
    ["its next run", { schedules: [schedule()] }, "Next today 15:00"],
    ["a pause", { schedules: [schedule({ enabled: false })] }, "Paused"],
    ["nothing", {}, "Ready when you ask"],
  ])("says how a specialist is: %s", async (_, over, words) => {
    blobsMock.mockResolvedValue([blob("Eos", over)]);
    await show();
    expect(within(row("Eos")).getByText(words)).toBeDefined();
  });

  it("marks who is working and who needs you", async () => {
    blobsMock.mockResolvedValue([
      blob("Eos", { running: true }),
      blob("Nyx", { waiting: { kind: "question", text: "Which one?", since: at(9) } }),
      blob("Pan"),
    ]);
    groupsMock.mockResolvedValue([
      group("Council", { typing: ["eos"] }),
      group("Choir", { waiting: true }),
    ]);
    await show();
    for (const name of ["Eos", "Council"])
      expect(row(name).querySelector(".rf-side-busy")?.textContent).toBe("Working");
    for (const name of ["Nyx", "Choir"])
      expect(within(row(name)).getByText("Needs you")).toBeDefined();
    expect(row("Pan").querySelector(".rf-side-busy, .rf-side-dot")).toBeNull();
  });

  it("opens another one, and leaves the current one alone", async () => {
    // A group and a specialist with one id are still two different things.
    groupsMock.mockResolvedValue([group("Council", { id: "eos" })]);
    await show({ kind: "specialist", id: "eos" });
    expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
    expect(row("Eos").getAttribute("aria-current")).toBe("true");
    expect(row("Eos").closest("li")?.className).toContain("is-on");
    fireEvent.click(row("Eos"));
    expect(nav.crew).not.toHaveBeenCalled();
    fireEvent.click(row("Nyx"));
    expect(nav.crew).toHaveBeenLastCalledWith("specialist", "nyx");
    fireEvent.click(row("Council"));
    expect(nav.crew).toHaveBeenLastCalledWith("group", "eos");
  });

  it("scrolls its own list to the current one when that is out of sight", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.classList.contains("is-on")
        ? new DOMRect(0, 500, 200, 52)
        : new DOMRect(0, 0, 200, 300);
    });
    await show({ kind: "specialist", id: "nyx" });
    expect(screen.getByRole("region", { name: "Specialists, scrollable" }).scrollTop).toBe(284);
  });

  it("finds by name and by job", async () => {
    blobsMock.mockResolvedValue([blob("Eos", { job: "Reads the news" }), blob("Nyx")]);
    groupsMock.mockResolvedValue([group("Council")]);
    await show();
    const find = screen.getByRole("searchbox", { name: "Find a specialist" });
    fireEvent.change(find, { target: { value: "NEWS" } });
    expect(row("Eos")).toBeDefined();
    expect(screen.queryByTitle("Nyx")).toBeNull();
    expect(screen.queryByTitle("Council")).toBeNull();
    fireEvent.change(find, { target: { value: "coun" } });
    expect(row("Council")).toBeDefined();
    fireEvent.change(find, { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches that.")).toBeDefined();
  });

  it("still shows the specialists when the groups can't be read", async () => {
    groupsMock.mockRejectedValue(new Error("Not found"));
    await show();
    expect(row("Eos")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what went wrong and tries again", async () => {
    blobsMock.mockRejectedValueOnce(new Error("The host is asleep"));
    await show();
    expect(screen.getByRole("alert").textContent).toContain("The host is asleep");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(row("Eos")).toBeDefined();
  });

  it("reads again every ten seconds, and shows the last answer on coming back", async () => {
    const view = await show();
    blobsMock.mockResolvedValue([blob("Pan")]);
    await settle(10_000);
    expect(row("Pan")).toBeDefined();
    view.unmount();
    blobsMock.mockReturnValue(new Promise(() => {}));
    render(tree());
    expect(row("Pan")).toBeDefined();
  });

  it("starts a new one from the head and from an empty list, and sees them all", async () => {
    blobsMock.mockResolvedValue([]);
    await show();
    expect(screen.getByText("No specialists yet.")).toBeDefined();
    const make = screen.getAllByRole("button", { name: "New specialist" });
    expect(make).toHaveLength(2);
    expect(slot.contains(make[0]!) || slot.contains(make[1]!)).toBe(true);
    for (const button of make) fireEvent.click(button);
    expect(nav.crew.mock.calls).toEqual([
      ["specialist", null],
      ["specialist", null],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "See all" }));
    expect(nav.go).toHaveBeenCalledExactlyOnceWith("specialists");
  });
});

describe("SideCall", () => {
  it("starts a call", () => {
    render(<SideCall nav={nav} />);
    expect(screen.getByRole("heading", { name: "Voice agent" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Start a call" }));
    expect(nav.go).toHaveBeenCalledExactlyOnceWith("voice");
  });
});

describe("LeftSide", () => {
  it("shows the specialists and the voice agent without leaving the page", async () => {
    vi.useRealTimers();
    const dock: SideDockControl = {
      side: "left",
      label: "Chats",
      state: "open",
      held: false,
      toggle: vi.fn(),
      shut: vi.fn(),
      id: "left",
      peek: vi.fn(),
      stopPeek: vi.fn(),
      leave: vi.fn(),
    };
    render(
      <LeftSide
        dock={dock}
        nav={nav}
        here="chat"
        cwd={null}
        crew={{ kind: "specialist", id: "eos" }}
        title="A chat"
        live={null}
        stamp={0}
        onChosen={vi.fn()}
        remote={null}
        onHost={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Specialists" }));
    expect((await screen.findByTitle("Eos")).getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Voice agent" }));
    expect(await screen.findByRole("button", { name: "Start a call" })).toBeDefined();
    expect(nav.go).not.toHaveBeenCalled();
  });
});
