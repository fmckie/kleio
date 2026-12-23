// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { agentRowState } from "./AgentRow";
import { BlobsPage } from "./BlobsPage";
import { ranLate } from "./blobFormat";
import {
  CAST_MODELS,
  CAST_NOW,
  castActivity,
  castRoster,
  castRuns,
  type RosterSize,
} from "./castFixtures";
import { CastSchedules } from "./CastSchedules";
import teamCss from "./refined/cast/team.css?raw";
import {
  deleteBlob,
  getBlobActivity,
  listBlobs,
  listModels,
  listRuns,
  newBlobSession,
  runScheduleNow,
  updateSchedule,
  type Blob,
  type BlobSaved,
  type Schedule,
} from "./kleioApi";
import { welcomeOwed, WELCOMES_KEY } from "./welcomeSeen";
import type * as KleioApi from "./kleioApi";
import { useKleioRemote } from "./useKleioRemote";
import type { HistoryEntry } from "../agent";

vi.mock("../agent", () => ({ openUrl: vi.fn() }));
vi.mock("../RadioButton", () => ({ RadioButton: () => <button type="button">Radio</button> }));
vi.mock("../WindowLayoutButton", () => ({
  WindowLayoutButton: () => <button type="button">Windows</button>,
}));
const chatHistory = vi.hoisted(() => ({ entries: [] as HistoryEntry[] }));
vi.mock("./ThreadChat", async () => {
  const { useEffect } = await import("react");
  return {
    ThreadChat: ({
      label,
      onHistory,
    }: {
      label: string;
      onHistory?: (h: readonly HistoryEntry[]) => void;
    }) => {
      useEffect(() => onHistory?.(chatHistory.entries), [onHistory]);
      return <p>chat with {label}</p>;
    },
  };
});
/** What the host answers when the form is saved. */
const answer = vi.hoisted(() => ({ saved: null as BlobSaved | null }));
vi.mock("./refined/cast/JobForm", () => ({
  JobForm: ({
    blob,
    onCancel,
    onSaved,
    onChanged,
    startJob,
  }: {
    blob?: Blob;
    onCancel: () => void;
    onSaved: (r: BlobSaved) => void;
    onChanged: () => Promise<void>;
    startJob?: string;
  }) => (
    <div>
      <p>{blob ? `editing ${blob.name}` : "new agent form"}</p>
      {startJob && <p>{`starting job: ${startJob}`}</p>}
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      <button type="button" onClick={() => answer.saved && onSaved(answer.saved)}>
        save
      </button>
      <button type="button" onClick={() => void onChanged()}>
        schedule changed
      </button>
    </div>
  ),
}));
vi.mock("./kleioApi", async (importOriginal) => {
  const real = await importOriginal<typeof KleioApi>();
  return {
    ...real,
    listBlobs: vi.fn(),
    deleteBlob: vi.fn(),
    getBlobSession: vi.fn(),
    newBlobSession: vi.fn(),
    listRuns: vi.fn(),
    getBlobActivity: vi.fn(),
    listModels: vi.fn(),
    runScheduleNow: vi.fn(),
    updateSchedule: vi.fn(),
  };
});
vi.mock("./useKleioRemote", () => ({ useKleioRemote: vi.fn() }));

const DAILY: Schedule = {
  id: "s1",
  label: "Morning news",
  prompt: "Latest AI news",
  kind: "daily",
  time: "08:00",
  timezone: "Europe/London",
  enabled: true,
  notify: true,
  source: "auto",
  nextRunAt: "2099-01-01T08:00:00.000Z",
};

function blob(over: Partial<Blob>): Blob {
  return {
    id: "b1",
    name: "Research",
    emoji: "🔎",
    color: "sky",
    job: "Latest AI news every day",
    model: null,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
    schedules: [DAILY],
    running: false,
    ...over,
  };
}

async function renderPage(
  onClose: () => void = () => undefined,
  onGroups?: () => void,
): Promise<void> {
  await act(async () => {
    render(<BlobsPage onClose={onClose} {...(onGroups ? { onGroups } : {})} />);
  });
  // The card's own reads (the selected specialist's runs, the models) land.
  await act(async () => {});
}

/** A click selects; the card's button opens the chat. */
function openChat(name: string): void {
  fireEvent.click(actor(name));
  fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
}

/** Let the card's reads for a new selection land. */
const settle = (): Promise<void> => act(async () => {});

async function asPhone(run: () => Promise<void>): Promise<void> {
  document.documentElement.classList.add("platform-ios");
  try {
    await run();
  } finally {
    document.documentElement.classList.remove("platform-ios");
  }
}

beforeEach(() => {
  // Back to answering at once: a test that holds a run open must not hold the next one's.
  vi.mocked(runScheduleNow).mockReset();
  vi.mocked(updateSchedule).mockReset();
  vi.mocked(listRuns).mockResolvedValue([]);
  vi.mocked(getBlobActivity).mockResolvedValue([]);
  vi.mocked(listModels).mockResolvedValue(CAST_MODELS);
  vi.mocked(useKleioRemote).mockReturnValue({
    status: {
      active: {
        base: "https://mac-mini-1.example.ts.net:8443",
        host: "mac-mini-1.example.ts.net",
        deviceId: "d1",
        label: "iPhone",
        admin: false,
      },
      paired: null,
    },
    refresh: vi.fn(async () => undefined),
  });
  vi.mocked(listBlobs).mockResolvedValue([
    blob({}),
    blob({ id: "b2", name: "Chef", color: "peach", schedules: [], running: true }),
  ]);
});
afterEach(async () => {
  // Let a read that is still out land before the page goes.
  await act(async () => {});
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  localStorage.clear();
  chatHistory.entries = [];
});

/** Open what the name at the top of a chat holds: a panel, or a sheet on the iPhone. */
function titleMenu(name: string): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("dialog", { name });
}
/** What there is to know about the one that is open, beside its chat. */
const about = (name: string): HTMLElement =>
  screen.getByRole("complementary", { name: `About ${name}` });
/** Tucked away, it is still in the page, but nothing in it can be reached. */
const tuckedAway = (name: string): boolean =>
  about(name).querySelector(".rf-side-in")?.hasAttribute("inert") ?? false;
/** Show one of its tabs. The page opens on the one looked at last, whoever that was. */
function showTab(tab: "Runs" | "Files" | "Setup", side: HTMLElement): void {
  fireEvent.click(within(side).getByRole("button", { name: new RegExp(`^${tab}`) }));
}

/** jsdom lays nothing out: give the page a width, so its side has room or hasn't. */
function pageWidth(px: number): void {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: px });
}

describe("BlobsPage", () => {
  beforeEach(() => pageWidth(1240));
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
  });

  it("on the iPhone, stands every specialist in the temple, with the find box under the card", async () => {
    await asPhone(async () => {
      await renderPage();
      expect(screen.getByRole("heading", { name: "Specialists" })).toBeTruthy();
      for (const name of ["Research", "Chef"]) expect(temple().contains(actor(name))).toBe(true);
      expect(screen.getByRole("searchbox", { name: FIND })).toBeTruthy();
      // One row: the header's own search button is the desktop's.
      expect(screen.queryByRole("button", { name: "Search specialists" })).toBeNull();
    });
  });

  it("finds by name or job, from the search button", async () => {
    await renderPage();
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search specialists" }));
    const find = screen.getByRole("searchbox", { name: FIND });
    fireEvent.change(find, { target: { value: "chef" } });
    const found = within(screen.getByRole("region", { name: "Found" }));
    expect(found.getAllByRole("button").map((b) => b.textContent)).toEqual([
      expect.stringMatching(/^Chef/),
    ]);
    fireEvent.change(find, { target: { value: "nothing like this" } });
    expect(screen.getByText(/No specialists match/)).toBeTruthy();
    expect(found.queryByRole("button")).toBeNull();
    // Leaving the search puts the page back.
    fireEvent.keyDown(find, { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(actor("Research")).toBeTruthy();
  });

  it("opens a specialist into its chat, with its runs, job and schedules alongside", async () => {
    vi.mocked(listRuns).mockResolvedValue([
      {
        id: "r1",
        blobId: "b1",
        scheduleId: "s1",
        label: "Morning news",
        startedAt: "2026-09-01T08:00:00Z",
        endedAt: "2026-09-01T08:01:00Z",
        outcome: "ok",
        summary: "Three stories today.",
      },
    ]);
    await renderPage();
    openChat("Research");
    await settle();
    expect(screen.getByRole("heading", { name: "Research", level: 1 })).toBeTruthy();
    expect(screen.getByText("chat with Research")).toBeTruthy();
    const side = about("Research");
    expect(side.className).toBe("rf-side is-right is-open");
    expect(tuckedAway("Research")).toBe(false);
    expect(within(side).getByText(agentRowState(blob({})).text)).toBeTruthy();

    showTab("Runs", side);
    const runs = within(side).getByRole("list", { name: "Runs, newest first" });
    expect(within(runs).getByText("Three stories today.")).toBeTruthy();
    showTab("Setup", side);
    expect(within(side).getByText("Latest AI news every day")).toBeTruthy();
    expect(within(side).getByText("Morning news")).toBeTruthy();
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Back to specialists" }));
    await settle();
    expect(actor("Research")).toBeTruthy();
    expect(screen.queryByText("chat with Research")).toBeNull();
  });

  it("on the iPhone, keeps its state in a sheet about it, and what can be done under its name", async () => {
    await asPhone(async () => {
      await renderPage();
      openChat("Research");
      await settle();
      // No room for sides: only the head, the chat and what the head opens.
      expect(screen.queryByRole("complementary")).toBeNull();
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "About Research" }));
      const sheet = screen.getByRole("dialog", { name: "Research" });
      expect(within(sheet).getByText(agentRowState(blob({})).text)).toBeTruthy();
      showTab("Setup", sheet);
      expect(within(sheet).getByText("Latest AI news every day")).toBeTruthy();
      await settle();
      fireEvent.keyDown(sheet, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      const menu = titleMenu("Research");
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
      expect(screen.getByText("editing Research")).toBeTruthy();
    });
  });

  it("says what Files is for until the specialist shares one", async () => {
    await renderPage();
    openChat("Research");
    const side = about("Research");
    showTab("Files", side);
    expect(
      within(side).getByText("Nothing yet. Anything Research makes is kept here."),
    ).toBeTruthy();
    expect(within(side).getByRole("button", { name: /^Files/ }).textContent).toBe("Files");
    expect(within(side).queryByRole("list")).toBeNull();
    await settle();
  });

  it("lists files the specialist linked by absolute path in its own folder", async () => {
    chatHistory.entries = [
      {
        role: "assistant",
        text: "[Plan](/Users/w/Kleio/blobs/b1/plan.pdf), [other](/Users/w/Kleio/blobs/b2/x.pdf), [etc](/etc/passwd.txt), [group](/Users/w/Kleio/groups/g1/b1/y.md)",
      },
    ];
    await renderPage();
    openChat("Research");
    const side = about("Research");
    showTab("Files", side);
    const list = await within(side).findByRole("list", { name: "Files, newest first" });
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Open Plan"]);
    expect(within(side).getByRole("button", { name: /^Files/ }).textContent).toBe("Files1");
  });

  it("keeps what there is to know on the right, and remembers when you tuck it away", async () => {
    await renderPage();
    openChat("Research");
    await settle();
    const side = about("Research");
    expect(side.previousElementSibling?.contains(screen.getByText("chat with Research"))).toBe(
      true,
    );
    expect(side.className).toContain("is-open");

    fireEvent.click(within(side).getByRole("button", { name: /^Tuck away: about Research$/i }));
    expect(side.className).not.toContain("is-open");
    expect(tuckedAway("Research")).toBe(true);
    expect(JSON.parse(localStorage.getItem("kleio.sides") ?? "{}")).toEqual({ right: false });

    // Leaving and coming back keeps it tucked away.
    fireEvent.click(screen.getByRole("button", { name: "Back to specialists" }));
    openChat("Research");
    await settle();
    expect(tuckedAway("Research")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^Show about Research$/i }));
    expect(about("Research").className).toContain("is-open");
    expect(tuckedAway("Research")).toBe(false);
    expect(JSON.parse(localStorage.getItem("kleio.sides") ?? "{}")).toEqual({ right: true });
  });

  it("starts a new conversation from its name's menu, after asking", async () => {
    vi.mocked(newBlobSession).mockResolvedValue({ sessionId: "s_new" } as never);
    await renderPage();
    openChat("Research");
    fireEvent.click(
      within(titleMenu("Research")).getByRole("button", { name: /^New conversation/ }),
    );
    expect(newBlobSession).not.toHaveBeenCalled();
    const confirm = screen.getByRole("dialog", { name: "Start a new conversation?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(newBlobSession).toHaveBeenCalledWith("b1"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Start a new conversation?" })).toBeNull(),
    );
  });

  it("asks once, in place, before deleting a specialist", async () => {
    vi.mocked(deleteBlob).mockResolvedValue(undefined);
    await renderPage();
    openChat("Research");
    const side = about("Research");
    showTab("Runs", side);
    const ask = (): HTMLElement => {
      fireEvent.click(within(titleMenu("Research")).getByRole("button", { name: "Delete" }));
      // Asked where it is set up, not in a pop-up.
      expect(screen.queryByRole("dialog")).toBeNull();
      return within(side).getByRole("group", { name: /^Delete Research\?/ });
    };
    fireEvent.click(within(ask()).getByRole("button", { name: "Keep" }));
    expect(within(side).queryByRole("group", { name: /^Delete Research\?/ })).toBeNull();
    const question = ask();
    expect(deleteBlob).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteBlob).toHaveBeenCalledWith("b1"));
    await waitFor(() => expect(temple()).toBeTruthy());
  });

  it("opens straight into one, and into another when asked while it is open", async () => {
    const page = (id: string | null, key: number): React.ReactElement => (
      <BlobsPage onClose={() => undefined} open={{ id, key }} />
    );
    const { rerender } = render(page("b1", 1));
    await settle();
    expect(screen.getByText("chat with Research")).toBeTruthy();

    rerender(page("b2", 2));
    await settle();
    expect(screen.getByText("chat with Chef")).toBeTruthy();
    expect(screen.queryByText("chat with Research")).toBeNull();

    // The same one again, after leaving it; then the form for a new one.
    fireEvent.click(screen.getByRole("button", { name: "Back to specialists" }));
    await settle();
    rerender(page("b2", 2));
    expect(screen.queryByText("chat with Chef")).toBeNull();
    rerender(page("b2", 3));
    await settle();
    expect(screen.getByText("chat with Chef")).toBeTruthy();
    rerender(page(null, 4));
    expect(screen.getByText("new agent form")).toBeTruthy();
  });

  it("opens the new-specialist form from the header and returns to the list", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "New specialist" }));
    expect(screen.getByText("new agent form")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await settle();
    expect(actor("Research")).toBeTruthy();
  });

  it("switches to Groups from the list only", async () => {
    const onGroups = vi.fn();
    await renderPage(undefined, onGroups);
    fireEvent.click(screen.getByRole("button", { name: "Groups" }));
    expect(onGroups).toHaveBeenCalledOnce();
    openChat("Research");
    await settle();
    expect(screen.queryByRole("button", { name: "Groups" })).toBeNull();
  });

  it("holds Groups back until there is a first specialist, but not while they are being read", async () => {
    const onGroups = vi.fn();
    const none = async (): Promise<void> => {
      vi.mocked(listBlobs).mockResolvedValue([]);
      await renderPage(undefined, onGroups);
      const groups = screen.getByRole("button", { name: "Groups. Create a specialist first" });
      expect((groups as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(groups);
      expect(onGroups).not.toHaveBeenCalled();
      cleanup();
    };
    await none();
    await asPhone(none);

    vi.mocked(listBlobs).mockReturnValue(new Promise(() => undefined));
    await renderPage(undefined, onGroups);
    fireEvent.click(screen.getByRole("button", { name: "Groups" }));
    expect(onGroups).toHaveBeenCalledOnce();
  });

  it("goes back out of Specialists from the list", async () => {
    const onClose = vi.fn();
    await renderPage(onClose);
    fireEvent.click(screen.getByRole("button", { name: "Back to Home" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("welcomes you with a first-specialist prompt when there are none", async () => {
    vi.mocked(listBlobs).mockResolvedValue([]);
    await renderPage();
    expect(screen.getByRole("heading", { name: "No specialists yet" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Create your first specialist/ }));
    expect(screen.getByText("new agent form")).toBeTruthy();
  });

  it("says what's wrong when the Mac mini can't list them", async () => {
    vi.mocked(listBlobs).mockRejectedValue(new Error("Can't reach your host."));
    await renderPage();
    expect(screen.getByRole("alert").textContent).toBe("Can't reach your host.");
  });
});

// ─── the temple and its card ───────────────────────────────────────────────────────────

/** The page with the mockup's roster, on its Monday at 14:10. */
async function renderCast(size: RosterSize | 0, extra: Blob[] = []): Promise<void> {
  vi.useFakeTimers({ now: CAST_NOW, toFake: ["Date"] });
  vi.mocked(listBlobs).mockResolvedValue([...(size === 0 ? [] : castRoster(size)), ...extra]);
  vi.mocked(listRuns).mockImplementation(async (id) => castRuns(id));
  vi.mocked(getBlobActivity).mockImplementation(async (id) => castActivity(id));
  await renderPage();
}

/** Choose someone and let the card's reads land. */
async function pick(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(actor(name));
  });
}

const FIND = "Find a specialist by name or job";
const temple = (): HTMLElement => screen.getByRole("group", { name: "Specialists" });
const seated = (): number => within(temple()).getAllByRole("button").length;
const rows = (): HTMLElement[] =>
  within(screen.getByRole("region", { name: "More specialists" })).getAllByRole("listitem");
/** In the temple, or in the list under the card. */
const actor = (name: string): HTMLElement =>
  screen.getByRole("button", { name: new RegExp(`^${name}`) });
const profile = (name: string): HTMLElement => screen.getByRole("region", { name });
/** The card's buttons, in the order they stand. */
const offered = (name: string): (string | null)[] =>
  within(profile(name))
    .getAllByRole("button")
    .map((b) => b.textContent)
    .filter((text) => text !== DETAILS);
const DETAILS = "Schedule and past runs";
const press = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(el);
  });
};
/** Choose someone and open the card's details. */
async function details(name: string): Promise<ReturnType<typeof within>> {
  await pick(name);
  const card = within(profile(name));
  const fold = card.getByRole("button", { name: DETAILS });
  if (fold.getAttribute("aria-expanded") !== "true") await press(fold);
  return card;
}
/** One whose chat failed: its last run belonged to no schedule. */
const stuck = (error = "Couldn't open Gmail."): Blob =>
  blob({
    id: "stuck",
    name: "Stuck",
    schedules: [],
    lastRun: {
      id: "r",
      blobId: "stuck",
      scheduleId: null,
      label: "Receipts",
      startedAt: "2026-11-06T16:00:00.000Z",
      endedAt: "2026-11-06T16:00:40.000Z",
      outcome: "error",
      error,
    },
  });

describe("the temple and its card", () => {
  it("starts on a working specialist, saying what it's doing", async () => {
    await renderCast(7);
    expect(actor("Courier").getAttribute("aria-pressed")).toBe("true");
    const courier = within(profile("Courier"));
    expect(courier.getByText(/^Searching.*, working since 14:08$/)).toBeTruthy();
    expect(screen.getByText("7 in all, 1 working")).toBeTruthy();
  });

  it("says when an idle specialist runs next, or that it is on call", async () => {
    await renderCast(7);
    expect(actor("Herald").getAttribute("aria-label")).toBe("Herald, Tomorrow 07:30");
    expect(actor("Scout").getAttribute("aria-label")).toBe("Scout, On call");
    await pick("Herald");
    expect(within(profile("Herald")).getByText("Next tomorrow 07:30")).toBeTruthy();
    await pick("Scout");
    expect(within(profile("Scout")).getByText(/^On call\./)).toBeTruthy();
  });

  it("says when a specialist is paused", async () => {
    await renderCast(7);
    expect(actor("Gardener").getAttribute("aria-label")).toBe("Gardener, Paused");
    await pick("Gardener");
    expect(within(profile("Gardener")).getByText(/^Paused\./)).toBeTruthy();
  });

  it("counts who needs you in the header, which goes to each in turn and says why", async () => {
    const long = "Couldn't open Gmail: the sign-in expired on Friday and needs doing again.";
    await renderCast(7, [stuck(long)]);
    const needs = screen.getByRole("button", { name: "2 need you" });
    await press(needs);
    expect(within(profile("Ledger")).getByText("Last run failed")).toBeTruthy();
    expect(within(profile("Ledger")).getByText(/Gmail needs signing in/)).toBeTruthy();
    await press(needs);
    expect(within(profile("Stuck")).getByText(new RegExp(long))).toBeTruthy();
    await press(needs);
    expect(profile("Ledger")).toBeTruthy();
  });

  it("shows one specialist alone, with a way to the next", async () => {
    await renderCast(1);
    expect(seated()).toBe(1);
    expect(actor("Herald").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("1 in all")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Give another one a job" }));
    expect(screen.getByText("new agent form")).toBeTruthy();
  });

  it("stands seven in the temple, with nobody left to list", async () => {
    await renderCast(7);
    expect(seated()).toBe(7);
    expect(screen.queryByRole("region", { name: "More specialists" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Give another one a job" })).toBeNull();
  });

  it.each([
    [20, "20 in all, 3 working", "3 need you", "Tutor"],
    [26, "26 in all, 3 working", "4 need you", "Critic"],
  ] as const)(
    "lists the rest of %i under the card, everyone in one place",
    async (size, count, needs, last) => {
      await renderCast(size);
      expect(seated()).toBe(7);
      expect(rows()).toHaveLength(size - 7);
      expect(screen.getByText(count)).toBeTruthy();
      expect(screen.getByRole("button", { name: needs })).toBeTruthy();
      // The busy and the stuck are in the temple, before anyone idle.
      for (const name of ["Courier", "Atlas", "Scribe", "Ledger"])
        expect(temple().contains(actor(name)), name).toBe(true);
      await pick(last);
      expect(temple().contains(actor(last))).toBe(true);
      expect(actor(last).getAttribute("aria-pressed")).toBe("true");
      expect(actor("Courier").getAttribute("aria-pressed")).toBe("false");
      expect(profile(last)).toBeTruthy();
      expect(rows()).toHaveLength(size - 7);
    },
  );

  it("lists everyone past the temple however many there are, and finds among them", async () => {
    const more = Array.from({ length: 11 }, (_, i) =>
      blob({ id: `x${i}`, name: `Extra ${i}`, schedules: [] }),
    );
    await renderCast(26, more);
    expect(seated() + rows().length).toBe(37);
    expect(screen.getByPlaceholderText("Find one of 37")).toBeTruthy();
  });

  it("shows the chosen specialist's details, and opens its form", async () => {
    await renderCast(7);
    const courier = await details("Courier");
    expect(courier.getByText(/^Claude Haiku 4\.5\. /)).toBeTruthy();
    const calls = courier.getByRole("list", { name: "Courier’s steps, oldest first" });
    expect(within(calls).getAllByRole("listitem")).toHaveLength(3);
    expect(courier.getByText("Flight watch")).toBeTruthy();
    expect(courier.getByText("From the job")).toBeTruthy();
    expect(courier.getByText("Every 2 hours, next today 16:08")).toBeTruthy();
    expect(courier.getAllByText(/No changes\. All 12 flights on time\./).length).toBeGreaterThan(0);

    // Someone who needs you: the failed run leads its past runs.
    const ledger = await details("Ledger");
    expect(screen.queryByRole("region", { name: "Courier" })).toBeNull();
    const past = ledger.getByText("Past runs").nextElementSibling as HTMLElement;
    expect(within(past).getAllByRole("listitem")[0]?.textContent).toContain(
      "Failed: Gmail needs signing in",
    );
    expect(ledger.getByText(/^Qwen3 14B\. /)).toBeTruthy();
    expect(ledger.queryByText(/since /)).toBeNull();
    // What failed can run again, before the chat and the form.
    expect(offered("Ledger")).toEqual(["Run now", "Open chat", "Edit"]);

    // On call: how to use it, and no runs asked for.
    vi.mocked(listRuns).mockClear();
    const scout = await details("Scout");
    expect(scout.getByText("How to use it")).toBeTruthy();
    expect(scout.getByText(/^No schedules\./)).toBeTruthy();
    expect(scout.getByText(/^Default: Claude Sonnet 4\.5\. /)).toBeTruthy();
    expect(listRuns).not.toHaveBeenCalled();

    // Paused: its schedule reads off.
    const gardener = await details("Gardener");
    expect(gardener.getByText("Mon at 08:00, off")).toBeTruthy();
    expect(gardener.getByText(/^Llama 3\.3 70B \(Tinfoil\)\. /)).toBeTruthy();

    fireEvent.click(gardener.getByRole("button", { name: "Edit" }));
    expect(screen.getByText("editing Gardener")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await settle();
    expect(screen.getByText("chat with Gardener")).toBeTruthy();
  });

  it("opens the chat from the card", async () => {
    await renderCast(7);
    fireEvent.click(within(profile("Courier")).getByRole("button", { name: "Open chat" }));
    await settle();
    expect(screen.getByText("chat with Courier")).toBeTruthy();
  });

  it("comes back from a chat to that specialist, standing in the temple", async () => {
    await renderCast(26);
    // Neither who it starts on, nor one of the seven it would seat.
    expect(actor("Courier").getAttribute("aria-pressed")).toBe("true");
    expect(temple().contains(actor("Critic"))).toBe(false);
    await pick("Critic");
    fireEvent.click(within(profile("Critic")).getByRole("button", { name: "Open chat" }));
    expect(screen.getByText("chat with Critic")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to specialists" }));
    await settle();
    expect(temple().contains(actor("Critic"))).toBe(true);
    expect(actor("Critic").getAttribute("aria-pressed")).toBe("true");
    expect(profile("Critic")).toBeTruthy();
  });

  it("asks for the first one on the first run, with nothing else to press", async () => {
    await renderCast(0);
    expect(screen.getByRole("heading", { name: "No specialists yet" })).toBeTruthy();
    expect(screen.getByText(/does one job for you on mac-mini-1/)).toBeTruthy();
    expect(screen.getByText(/Open Specialists from anywhere with/).textContent).toContain("⌘⇧L");
    // Nothing to count, search or select yet; the one way in is the big button.
    expect(screen.queryByRole("button", { name: "New specialist" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Search specialists" })).toBeNull();
    expect(screen.queryByText(/in all/)).toBeNull();
    expect(listModels).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Create your first specialist/ }));
    expect(screen.getByText("new agent form")).toBeTruthy();
  });

  it("offers Run now after the chat, for the schedule next due", async () => {
    await renderCast(7);
    await pick("Herald");
    expect(offered("Herald")).toEqual(["Open chat", "Run now", "Edit"]);
    const chat = within(profile("Herald")).getByRole("button", { name: "Open chat" });
    expect(chat.className).toBe("rf-go");

    // The host runs a schedule, not a specialist: of Chef's two, Thursday's is next.
    await pick("Chef");
    const run = within(profile("Chef")).getByRole("button", { name: "Run now" });
    expect(run.title).toBe("Run “Thursday top-up” now");
    expect(run.className).not.toBe("rf-go");
    let land: () => void = () => undefined;
    vi.mocked(runScheduleNow).mockImplementationOnce(
      () => new Promise((ok) => (land = () => ok(castRuns("chef")[0] as never))),
    );
    vi.mocked(listBlobs).mockClear();
    await press(run);
    expect(runScheduleNow).toHaveBeenCalledWith("chef", "chef-s2");
    const starting = within(profile("Chef")).getByRole("button", { name: "Starting…" });
    expect((starting as HTMLButtonElement).disabled).toBe(true);
    expect(listBlobs).not.toHaveBeenCalled();
    await act(async () => land());
    // The list is read again, and the card says so in words.
    expect(listBlobs).toHaveBeenCalledTimes(1);
    expect(within(profile("Chef")).getByRole("status").textContent).toBe(
      "Started. The result will show in past runs.",
    );
    expect(offered("Chef")).toEqual(["Open chat", "Run now", "Edit"]);
    // That word is Chef's alone.
    await pick("Herald");
    expect(within(profile("Herald")).queryByRole("status")).toBeNull();

    // Nothing to run while one works, or for one with no schedule.
    for (const name of ["Courier", "Scout"]) {
      await pick(name);
      expect(offered(name)).toEqual(["Open chat", "Edit"]);
    }
    expect(runScheduleNow).toHaveBeenCalledTimes(1);
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it("puts a failed schedule's Run now first, and offers a failed chat nothing to run", async () => {
    await renderCast(7, [stuck()]);
    await pick("Ledger");
    expect(offered("Ledger")).toEqual(["Run now", "Open chat", "Edit"]);
    const run = within(profile("Ledger")).getByRole("button", { name: "Run now" });
    expect(run.className).toBe("rf-go");
    expect(run.title).toBe("Run “Friday receipts” now");
    expect(within(profile("Ledger")).getByRole("button", { name: "Open chat" }).className).not.toBe(
      "rf-go",
    );
    await press(run);
    expect(runScheduleNow).toHaveBeenCalledWith("ledger", "ledger-s1");

    // The host says only that it failed, not which app: no sign-in button to draw.
    await pick("Stuck");
    expect(offered("Stuck")).toEqual(["Open chat", "Edit"]);
    expect(screen.queryByRole("button", { name: /^Sign in/ })).toBeNull();
  });

  it("turns a paused specialist's schedules back on, one or all of them", async () => {
    const off = { enabled: false, nextRunAt: null };
    const napper = blob({
      id: "napper",
      name: "Napper",
      schedules: [
        { ...DAILY, ...off, id: "n1" },
        { ...DAILY, ...off, id: "n2", label: "Evening news" },
      ],
    });
    await renderCast(7, [napper]);
    await pick("Gardener");
    expect(offered("Gardener")).toEqual(["Turn schedule on", "Open chat", "Edit"]);
    const on = within(profile("Gardener")).getByRole("button", { name: "Turn schedule on" });
    expect(on.className).toBe("rf-go");
    vi.mocked(listBlobs).mockClear();
    await press(on);
    expect(updateSchedule).toHaveBeenCalledWith("gardener", "gardener-s1", { enabled: true });
    expect(listBlobs).toHaveBeenCalledTimes(1);
    // Nothing started: there is no word about a run.
    expect(within(profile("Gardener")).queryByRole("status")).toBeNull();

    await pick("Napper");
    expect(offered("Napper")).toEqual(["Turn schedules on", "Open chat", "Edit"]);
    vi.mocked(updateSchedule).mockClear();
    await press(within(profile("Napper")).getByRole("button", { name: "Turn schedules on" }));
    expect(vi.mocked(updateSchedule).mock.calls).toEqual([
      ["napper", "n1", { enabled: true }],
      ["napper", "n2", { enabled: true }],
    ]);
    expect(runScheduleNow).not.toHaveBeenCalled();
  });

  it("says why a run couldn't start, on that specialist's card only, and lets you try again", async () => {
    await renderCast(7);
    await pick("Herald");
    vi.mocked(runScheduleNow).mockRejectedValueOnce(new Error("The host is asleep."));
    vi.mocked(listBlobs).mockClear();
    await press(within(profile("Herald")).getByRole("button", { name: "Run now" }));
    expect(within(profile("Herald")).getByRole("alert").textContent).toBe("The host is asleep.");
    expect(listBlobs).not.toHaveBeenCalled();
    expect(within(profile("Herald")).queryByRole("status")).toBeNull();
    const again = within(profile("Herald")).getByRole("button", { name: "Run now" });
    expect((again as HTMLButtonElement).disabled).toBe(false);

    await pick("Chef");
    expect(within(profile("Chef")).queryByRole("alert")).toBeNull();

    await pick("Herald");
    await press(within(profile("Herald")).getByRole("button", { name: "Run now" }));
    expect(within(profile("Herald")).queryByRole("alert")).toBeNull();
    expect(within(profile("Herald")).getByRole("status")).toBeTruthy();
  });

  it("welcomes the first visit, and starts a specialist from its example", async () => {
    localStorage.removeItem(WELCOMES_KEY);
    await renderCast(0);
    const welcome = await screen.findByRole("dialog", { name: "Specialists Meet your new team" });
    const job = "Every weekday at 6pm, teach me some Spanish";
    fireEvent.click(within(welcome).getByRole("button", { name: job }));
    fireEvent.click(within(welcome).getByRole("button", { name: "Start with this" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(`starting job: ${job}`)).toBeTruthy();
    // The big button still starts from nothing, and the welcome stays away.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Create your first specialist/ }));
    expect(screen.getByText("new agent form")).toBeTruthy();
    expect(screen.queryByText(/^starting job:/)).toBeNull();
  });

  it("doesn't introduce specialists to someone who has some", async () => {
    localStorage.removeItem(WELCOMES_KEY);
    await renderCast(7);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(welcomeOwed("specialists", false)).toBe(false);
  });

  it("gives the list's error line its padding back, which the page's reset would take", () => {
    // The reset reaches every <p> on the page, the error line among them.
    expect(teamCss).toMatch(/\.rf-team :where\([^)]*\bp\b[^)]*\) \{[^}]*padding: 0;/);
    expect(/\n\.rf-team-error \{([^}]*)\}/.exec(teamCss)?.[1]).toMatch(/padding: 9px 12px;/);
  });

  it("moves only for those who haven't asked for less motion", () => {
    const block = /@media \(prefers-reduced-motion: no-preference\) \{\n[\s\S]*?\n\}/;
    expect(block.exec(teamCss)?.[0]).toContain("animation: rf-team-pulse");
    expect(teamCss.replace(block, "")).not.toMatch(/\b(animation|transition):/);
  });

  it("opens the form, and reads the specialists again when a schedule changes", async () => {
    await renderCast(7);
    await pick("Chef");
    fireEvent.click(within(profile("Chef")).getByRole("button", { name: "Edit" }));
    expect(screen.getByText("editing Chef")).toBeTruthy();
    vi.mocked(listBlobs).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "schedule changed" }));
    await settle();
    expect(listBlobs).toHaveBeenCalledTimes(1);
  });

  it("says when a changed job took its schedule away, but not for a new specialist", async () => {
    const gone = "The job has no time in it now, so its schedule was removed.";
    vi.mocked(listBlobs).mockResolvedValue([blob({})]);
    answer.saved = {
      blob: blob({ job: "Latest AI news", schedules: [] }),
      autoSchedules: { status: "none", count: 0 },
    };
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "save" }));
    await settle();
    expect(screen.getByText(gone)).toBeTruthy();
    cleanup();

    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "New specialist" }));
    fireEvent.click(screen.getByRole("button", { name: "save" }));
    await settle();
    expect(screen.getByText("chat with Research")).toBeTruthy();
    expect(screen.queryByText(gone)).toBeNull();
  });

  it("opens the form on the iPhone too, for a new specialist and for a change", async () => {
    await asPhone(async () => {
      await renderCast(7);
      // By the thumb, beside the find box.
      const dock = document.querySelector<HTMLElement>(".rf-dock") as HTMLElement;
      expect(within(dock).getByRole("searchbox", { name: FIND })).toBeTruthy();
      fireEvent.click(within(dock).getByRole("button", { name: "New specialist" }));
      expect(screen.getByText("new agent form")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await settle();

      await pick("Chef");
      fireEvent.click(within(profile("Chef")).getByRole("button", { name: "Edit" }));
      expect(screen.getByText("editing Chef")).toBeTruthy();
    });
  });

  it("is drawn on the iPhone too: the temple, a card that opens the chat, and the first run", async () => {
    await asPhone(async () => {
      await renderCast(7);
      expect(seated()).toBe(7);
      // A tap selects; the card's button opens the chat.
      await pick("Courier");
      expect(screen.queryByText("chat with Courier")).toBeNull();
      fireEvent.click(within(profile("Courier")).getByRole("button", { name: "Open chat" }));
      expect(screen.getByText("chat with Courier")).toBeTruthy();
      cleanup();

      await renderCast(0);
      expect(screen.getByRole("button", { name: /Create your first specialist/ })).toBeTruthy();
    });
  });
});

describe("agentRowState", () => {
  it("reads an agent's state in plain words", () => {
    expect(agentRowState(blob({ running: true }))).toEqual({ text: "Working now", tone: "live" });
    expect(agentRowState(blob({ schedules: [] })).text).toBe("On call");
    expect(agentRowState(blob({ schedules: [{ ...DAILY, enabled: false }] })).text).toBe("Paused");
    expect(agentRowState(blob({})).text).toMatch(/^Next /);
    expect(
      agentRowState(
        blob({
          lastRun: {
            id: "r1",
            blobId: "b1",
            scheduleId: "s1",
            label: "Morning news",
            startedAt: "2026-09-01T08:00:00Z",
            endedAt: "2026-09-01T08:01:00Z",
            outcome: "error",
          },
        }),
      ),
    ).toEqual({ text: "Last run failed", tone: "failed" });
  });
});

describe("a schedule that ran late", () => {
  const late: Schedule = {
    ...DAILY,
    time: "09:00",
    lastRun: {
      at: "2026-10-26T09:30:00.000Z",
      outcome: "ran",
      late: { dueAt: "2026-10-24T08:00:00.000Z" },
    },
  };

  it("shows the line under the schedule, with the host and the time it was for", async () => {
    await act(async () => {
      render(<CastSchedules blob={blob({ schedules: [late] })} onChanged={async () => {}} />);
    });
    expect(screen.getByText("Ran late: mac-mini-1 was asleep at 09:00.")).toBeTruthy();
    cleanup();

    // On time: no line.
    await act(async () => {
      render(<CastSchedules blob={blob({})} onChanged={async () => {}} />);
    });
    expect(screen.queryByText(/^Ran late/)).toBeNull();
  });

  it("says it only for a run that ran, in the schedule's own zone", () => {
    expect(ranLate(late.lastRun, "Europe/London", "mac-mini-1")).toBe(
      "Ran late: mac-mini-1 was asleep at 09:00.",
    );
    expect(ranLate(late.lastRun, "America/New_York", "mac-mini-1")).toBe(
      "Ran late: mac-mini-1 was asleep at 04:00.",
    );
    expect(ranLate({ at: late.lastRun!.at, outcome: "ran" }, "Europe/London", "x")).toBeNull();
    expect(
      ranLate({ ...late.lastRun!, outcome: "error", error: "failed" }, "Europe/London", "x"),
    ).toBeNull();
    expect(ranLate(undefined, "Europe/London", "x")).toBeNull();
  });
});
