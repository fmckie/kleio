// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { HistoryEntry } from "../agent";
import type * as KleioApi from "./kleioApi";
import {
  connectToolkit,
  getBlob,
  KleioApiError,
  listConnections,
  listModels,
  listRuns,
  threadHistory,
  threadState,
  type Blob,
  type Run,
} from "./kleioApi";
import { ranOn, runsOf } from "./refined/cast/TalkRan";
import { ThreadChat } from "./ThreadChat";

vi.mock("./kleioApi", async (importOriginal) => ({
  ...(await importOriginal<typeof KleioApi>()),
  connectToolkit: vi.fn(),
  getBlob: vi.fn(),
  getSetupStatus: vi.fn(async () => Promise.reject(new Error("offline"))),
  listConnections: vi.fn(),
  listModels: vi.fn(),
  listRuns: vi.fn(),
  threadHistory: vi.fn(),
  threadState: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => Promise.reject(new Error("offline"))),
}));
vi.mock("./liveActivity", () => ({ startLiveActivity: vi.fn(async () => {}) }));
vi.mock("../agent", () => ({ openProjectPath: vi.fn(), openUrl: vi.fn(), sendPrompt: vi.fn() }));
vi.mock("../useDictation", () => ({
  useDictation: () => ({ state: "idle", start: vi.fn(), stop: vi.fn() }),
}));

const LEDGER: Blob = {
  id: "b1",
  name: "Ledger",
  emoji: "",
  color: "slate",
  shape: "cube",
  face: "happy",
  job: "Adds receipts to the books.",
  model: null,
  createdAt: "2026-12-01T09:00:00Z",
  updatedAt: "2026-12-01T09:00:00Z",
  schedules: [],
  running: false,
};
const GMAIL = { kind: "app" as const, toolkit: "gmail", name: "Gmail", since: LEDGER.createdAt };
const OWNER = { kind: "blob" as const, blobId: "b1" };
const MODELS: KleioApi.ModelList = {
  defaultBlobModel: "sonnet",
  models: [{ id: "sonnet", label: "Sonnet 5.6", private: false, thinking: ["low", "medium"] }],
};
const you = (text: string): HistoryEntry => ({ role: "user", text });
const says = (text: string): HistoryEntry => ({ role: "assistant", text });
const task = (label: string): HistoryEntry => you(`\u23F0 Scheduled task "${label}":\nGo.`);
const run = (id: string, startedAt: string, more: Partial<Run> = {}): Run => ({
  id,
  blobId: "b1",
  scheduleId: "s1",
  label: "Receipts",
  startedAt,
  endedAt: startedAt,
  outcome: "ok",
  ...more,
});

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.mocked(threadState).mockResolvedValue({ running: false });
  vi.mocked(threadHistory).mockResolvedValue([you("Hello"), says("Hello.")]);
  vi.mocked(listConnections).mockResolvedValue({ configured: true, connections: [] });
  vi.mocked(listModels).mockResolvedValue(MODELS);
  vi.mocked(listRuns).mockResolvedValue([]);
  vi.mocked(getBlob).mockResolvedValue(LEDGER);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const resolve = async (): Promise<KleioApi.ThreadSession> => ({
  sessionId: "s1",
  sessionPath: null,
  created: false,
});
function show(onEdit?: () => void): void {
  render(
    <ThreadChat label="Ledger" resolve={resolve} owner={OWNER} {...(onEdit ? { onEdit } : {})} />,
  );
}

describe("an app it needs", () => {
  it("offers the sign-in the host says it waits for", async () => {
    vi.mocked(getBlob).mockResolvedValue({ ...LEDGER, waiting: GMAIL });
    vi.mocked(connectToolkit).mockResolvedValue({
      redirectUrl: "https://x.test",
      connectionId: "c",
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in to Gmail" }));
    expect(connectToolkit).toHaveBeenCalledWith("gmail");
  });

  it("offers nothing when only its words mention an app", async () => {
    vi.mocked(threadHistory).mockResolvedValue([says("Please sign in to Gmail.")]);
    show();
    await screen.findByText("Ready when you are");
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
    expect(listConnections).not.toHaveBeenCalled();
  });
});

describe("its model", () => {
  it("names the model and how hard it thinks, and opens its form", async () => {
    vi.mocked(getBlob).mockResolvedValue({ ...LEDGER, model: "sonnet", thinking: "medium" });
    const onEdit = vi.fn();
    show(onEdit);
    fireEvent.click(
      await screen.findByRole("button", { name: "Model: Sonnet 5.6, Medium. Change it" }),
    );
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("says Kleio picks when none is set", async () => {
    show(vi.fn());
    expect(await screen.findByText("Kleio picks")).toBeTruthy();
  });

  it("asks for another model when the host no longer has its own", async () => {
    vi.mocked(listModels).mockResolvedValue({ ...MODELS, defaultBlobModel: "gone" });
    const onEdit = vi.fn();
    const refused = new KleioApiError(409, "model unavailable", "model unavailable: gone");
    render(
      <ThreadChat
        label="Ledger"
        resolve={async () => Promise.reject(refused)}
        owner={OWNER}
        onEdit={onEdit}
      />,
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn’t available on your host/);
    expect(screen.getByText("Can’t answer yet")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Choose a model" }));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("stays out of the way when the host can't name it", async () => {
    vi.mocked(getBlob).mockResolvedValue({ ...LEDGER, model: "sonnet" });
    vi.mocked(listModels).mockRejectedValue(new Error("404"));
    show(vi.fn());
    await screen.findByText("Ready when you are");
    expect(screen.queryByRole("button", { name: /^Model/ })).toBeNull();
  });
});

describe("when it ran", () => {
  it("says the day in words", () => {
    const now = new Date(2026, 11, 23, 14, 0);
    const on = (y: number, m: number, d: number): string => new Date(y, m, d, 8, 2).toISOString();
    expect(ranOn(on(2026, 11, 23), now)).toBe("Today, 08:02");
    expect(ranOn(on(2026, 11, 22), now)).toBe("Yesterday, 08:02");
    expect(ranOn(on(2026, 11, 14), now)).toBe("Mon 14 Dec, 08:02");
    expect(ranOn(on(2025, 11, 15), now)).toBe("Mon 15 Dec 2025, 08:02");
    expect(ranOn("nonsense", now)).toBe("");
  });

  it("finds each run by its schedule and reply, and leaves out what it can't", () => {
    const history = [
      task("Receipts"),
      says("Four added."),
      task("Receipts"),
      says("Nobody kept this one."),
      task("Receipts"),
      says("Four added."),
      task("Receipts"),
    ];
    const runs = [
      run("r4", "2026-12-23T08:00:00Z", { endedAt: undefined }),
      run("r3", "2026-12-22T08:00:00Z", { summary: "Four added." }),
      run("r1", "2026-12-20T08:00:00Z", { summary: "Four added." }),
      run("r0", "2026-12-19T08:00:00Z", { outcome: "skipped" }),
    ];
    expect([...runsOf(history, runs)]).toEqual([
      [6, runs[0]],
      [4, runs[1]],
      [0, runs[2]],
    ]);
  });

  it("finds a quiet run that kept no summary by its words alone", () => {
    const history = [
      task("Receipts"),
      says("**Nothing to report.**"),
      task("Receipts"),
      says("Hi"),
    ];
    const quiet = run("r1", "2026-12-20T08:00:00Z", { quiet: true });
    expect([...runsOf(history, [quiet])]).toEqual([[0, quiet]]);
  });

  it("shows it on the run in the conversation, not its instructions", async () => {
    vi.mocked(threadHistory).mockResolvedValue([task("Receipts"), says("Four added.")]);
    const at = new Date();
    at.setDate(at.getDate() - 1);
    vi.mocked(listRuns).mockResolvedValue([
      run("r1", at.toISOString(), { summary: "Four added." }),
    ]);
    show();
    const log = await screen.findByRole("log");
    const line = await within(log).findByRole("button", {
      name: /^Yesterday, \d\d:\d\d, Receipts$/,
    });
    expect(within(log).queryByText("Go.")).toBeNull();
    fireEvent.click(line);
    expect(within(log).getByText("Go.")).toBeTruthy();
  });

  it("goes by the schedule's name when the host can't say when", async () => {
    vi.mocked(threadHistory).mockResolvedValue([task("Receipts"), says("Four added.")]);
    show();
    expect(await screen.findByRole("button", { name: "Receipts" })).toBeTruthy();
  });

  it("says Now only on the newest run, while it is going", async () => {
    vi.mocked(threadState).mockResolvedValue({ running: true });
    vi.mocked(threadHistory).mockResolvedValue([
      task("Receipts"),
      says("Four added."),
      task("Receipts"),
    ]);
    show();
    expect(await screen.findByRole("button", { name: "Now, Receipts" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Receipts" })).toBeTruthy();
  });
});

describe("what it says", () => {
  it("has no name over a reply, only on the message box", async () => {
    show();
    const log = await screen.findByRole("log");
    await within(log).findByText("Hello.");
    expect(within(log).queryByText("Ledger")).toBeNull();
  });

  it("folds quiet runs next to each other, and leaves the newest open", async () => {
    vi.mocked(threadHistory).mockResolvedValue([
      task("Receipts"),
      says("Nothing to report\nNo new mail."),
      task("Receipts"),
      says("Nothing to report\nStill none."),
      task("Receipts"),
      says("Nothing to report\nNone today."),
    ]);
    vi.mocked(listRuns).mockResolvedValue([
      run("r3", "2026-12-20T10:00:00Z", { quiet: true, summary: "None today." }),
      run("r2", "2026-12-20T09:00:00Z", { quiet: true, summary: "Still none." }),
      run("r1", "2026-12-20T08:00:00Z", { quiet: true, summary: "No new mail." }),
    ]);
    show();
    const fold = await screen.findByRole("button", { name: "2 checks with nothing to report" });
    expect(screen.getByText(/None today/)).toBeTruthy();
    expect(screen.queryByText(/Still none/)).toBeNull();
    fireEvent.click(fold);
    const times = within(screen.getByRole("list")).getAllByRole("button");
    expect(times).toHaveLength(2);
    fireEvent.click(times[1] as HTMLElement);
    expect(screen.getByText(/Still none/)).toBeTruthy();
    expect(screen.getByText("Go.")).toBeTruthy();
  });
});
