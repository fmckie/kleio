// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  getBlobActivity,
  listModels,
  listRuns,
  runScheduleNow,
  updateSchedule,
  type Blob,
  type Run,
  type Schedule,
} from "../../kleioApi";
import type * as KleioApi from "../../kleioApi";
import { seatsFor, TeamPage, type TeamPageProps } from "./TeamPage";

vi.mock("../../../RadioButton", () => ({ RadioButton: () => null }));
vi.mock("../../../WindowLayoutButton", () => ({ WindowLayoutButton: () => null }));
vi.mock("../../kleioApi", async (importOriginal) => ({
  ...(await importOriginal<typeof KleioApi>()),
  getBlobActivity: vi.fn(),
  listModels: vi.fn(),
  listRuns: vi.fn(),
  runScheduleNow: vi.fn(),
  updateSchedule: vi.fn(),
}));

const NOW = new Date(2026, 10, 9, 14, 10);
const at = (day: number, hour: number): string => new Date(2026, 10, day, hour).toISOString();

const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: "s1",
  label: "Morning news",
  prompt: "News",
  kind: "daily",
  time: "08:00",
  timezone: "Europe/London",
  enabled: true,
  notify: true,
  source: "auto",
  nextRunAt: at(10, 8),
  ...over,
});
const ran = (over: Partial<Run> = {}): Run => ({
  id: "r1",
  blobId: "a",
  scheduleId: "s1",
  label: "Morning news",
  startedAt: at(9, 8),
  endedAt: at(9, 9),
  outcome: "ok",
  summary: "**Three** stories.",
  ...over,
});
const blob = (id: string, over: Partial<Blob> = {}): Blob => ({
  id,
  name: id.toUpperCase(),
  emoji: "",
  color: "sky",
  job: `The job of ${id}`,
  model: null,
  createdAt: at(1, 8),
  updatedAt: at(1, 8),
  schedules: [],
  running: false,
  ...over,
});
const FAILED = { schedules: [schedule()], lastRun: ran({ outcome: "error", error: "No key." }) };

async function show(over: Partial<TeamPageProps>): Promise<TeamPageProps> {
  const props: TeamPageProps = {
    blobs: [],
    error: null,
    hostLabel: "mini",
    onClose: vi.fn(),
    onCreate: vi.fn(),
    onChanged: vi.fn(async () => undefined),
    onOpen: vi.fn(),
    onEdit: vi.fn(),
    now: NOW,
    ...over,
  };
  await act(async () => {
    render(<TeamPage {...props} />);
  });
  return props;
}
const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });
const press = (el: HTMLElement): Promise<void> => act(async () => void fireEvent.click(el));
const card = (name: string): HTMLElement => screen.getByRole("region", { name });

beforeEach(() => {
  vi.mocked(listRuns).mockResolvedValue([]);
  vi.mocked(getBlobActivity).mockResolvedValue([]);
  vi.mocked(listModels).mockResolvedValue({ models: [], defaultBlobModel: "" });
  vi.mocked(runScheduleNow).mockReset();
  vi.mocked(updateSchedule).mockReset();
});
afterEach(() => {
  cleanup();
  document.documentElement.className = "";
});

describe("who stands in the temple", () => {
  const ten = Array.from({ length: 10 }, (_, i) =>
    blob(`b${i}`, { lastRun: ran({ startedAt: at(1 + i, 8) }) }),
  );

  it("seats the most recent seven, in the list's order", () => {
    expect(seatsFor(ten, null).map((b) => b.id)).toEqual([
      "b3",
      "b4",
      "b5",
      "b6",
      "b7",
      "b8",
      "b9",
    ]);
  });

  it("puts the chosen one, the waiting and the working before the recent", () => {
    const some = ten.map((b, i) =>
      i === 1
        ? { ...b, running: true }
        : i === 2
          ? { ...b, waiting: { kind: "question" as const, text: "Which?", since: at(9, 8) } }
          : b,
    );
    expect(seatsFor(some, "b0").map((b) => b.id)).toEqual([
      "b0",
      "b1",
      "b2",
      "b6",
      "b7",
      "b8",
      "b9",
    ]);
  });
});

describe("the Specialists page", () => {
  it("shows the working one first, and its chat and form", async () => {
    const props = await show({ blobs: [blob("a"), blob("b", { running: true })] });
    const b = within(card("B"));
    expect(b.getByText("The job of b")).toBeTruthy();
    expect(b.getByText("Working now")).toBeTruthy();
    await press(b.getByRole("button", { name: "Open chat" }));
    await press(b.getByRole("button", { name: "Edit" }));
    expect(props.onOpen).toHaveBeenCalledWith("b");
    expect(props.onEdit).toHaveBeenCalledWith("b");
  });

  it("lists the rest in rows, and brings one into the temple when chosen", async () => {
    await show({ blobs: Array.from({ length: 9 }, (_, i) => blob(`b${i}`)) });
    const temple = screen.getByRole("group", { name: "Specialists" });
    expect(within(temple).getAllByRole("button")).toHaveLength(7);
    await press(button(/^B8/));
    expect(within(temple).getByRole("button", { name: /^B8/ })).toBeTruthy();
    expect(document.activeElement).toBe(card("B8"));
  });

  it("finds by name or job, and says when nobody matches", async () => {
    await show({ blobs: [blob("a"), blob("b")] });
    await press(button("Search specialists"));
    const find = screen.getByRole("searchbox");
    expect(document.activeElement).toBe(find);
    fireEvent.change(find, { target: { value: "job of b" } });
    const found = within(screen.getByRole("region", { name: "Found" }));
    expect(found.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.change(find, { target: { value: "zzz" } });
    expect(screen.getByText("No specialists match “zzz”.")).toBeTruthy();
    fireEvent.keyDown(find, { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("says why the last run failed, and offers that schedule first", async () => {
    vi.mocked(runScheduleNow).mockResolvedValue(undefined as never);
    const props = await show({ blobs: [blob("a", FAILED)] });
    const a = within(card("A"));
    expect(a.getByText("Last run failed")).toBeTruthy();
    expect(a.getByText(/Failed: No key\./)).toBeTruthy();
    expect(a.getByRole("button", { name: "Run now" }).className).toBe("rf-go");
    await press(a.getByRole("button", { name: "Run now" }));
    expect(runScheduleNow).toHaveBeenCalledWith("a", "s1");
    expect(props.onChanged).toHaveBeenCalled();
    expect(a.getByRole("status").textContent).toContain("Started.");
  });

  it("keeps a run's error with the one it was pressed on", async () => {
    vi.mocked(runScheduleNow).mockRejectedValue(new Error("It is busy."));
    await show({ blobs: [blob("a", { schedules: [schedule()], lastRun: ran() }), blob("b")] });
    expect(within(card("A")).getByText("Next tomorrow 08:00")).toBeTruthy();
    expect(within(card("A")).getByText(/Done: Three stories\./)).toBeTruthy();
    await press(button("Run now"));
    expect(screen.getByRole("alert").textContent).toContain("It is busy.");
    await press(button(/^B,/));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("turns a paused one's schedules back on", async () => {
    vi.mocked(updateSchedule).mockResolvedValue(schedule());
    const off = { enabled: false, nextRunAt: null };
    await show({
      blobs: [blob("a", { schedules: [schedule(off), schedule({ ...off, id: "s2" })] })],
    });
    await press(button("Turn schedules on"));
    expect(vi.mocked(updateSchedule).mock.calls).toEqual([
      ["a", "s1", { enabled: true }],
      ["a", "s2", { enabled: true }],
    ]);
  });

  it("goes to the ones that need you, and says what they wait for", async () => {
    const onOpenApps = vi.fn();
    const waiting = { kind: "app" as const, toolkit: "gmail", name: "Gmail", since: at(9, 8) };
    await show({ blobs: [blob("a"), blob("b", { waiting })], onOpenApps });
    await press(button("1 needs you"));
    const b = within(card("B"));
    expect(b.getByText("Gmail needs signing in")).toBeTruthy();
    await press(b.getByRole("button", { name: "Open Apps" }));
    expect(onOpenApps).toHaveBeenCalled();
  });

  it("opens the schedules, past runs and where its model runs", async () => {
    vi.mocked(listRuns).mockResolvedValue([ran()]);
    vi.mocked(listModels).mockResolvedValue({
      models: [{ id: "m", label: "Glm", private: true, provider: "tinfoil" } as never],
      defaultBlobModel: "m",
    });
    await show({ blobs: [blob("a", { schedules: [schedule()] })] });
    await press(button("Schedule and past runs"));
    const a = within(card("A"));
    expect(a.getByText("Morning news")).toBeTruthy();
    expect(a.getByText("From the job")).toBeTruthy();
    expect(a.getByText("Past runs")).toBeTruthy();
    expect(a.getByText(/^Default: Glm\. /)).toBeTruthy();
  });

  it("keeps the list on screen beside an error, and shows an error alone", async () => {
    await show({ blobs: [blob("a")], error: "The host is away." });
    expect(screen.getByRole("alert").textContent).toBe("The host is away.");
    expect(card("A")).toBeTruthy();
    cleanup();
    await show({ blobs: null, error: "The host is away." });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("No specialists yet")).toBeNull();
  });

  it("asks for the first one when there are none", async () => {
    const props = await show({ onGroups: vi.fn() });
    expect(screen.getByText(/does one job for you on mini/)).toBeTruthy();
    expect(button(/^Groups/).hasAttribute("disabled")).toBe(true);
    await press(button("Create your first specialist"));
    expect(props.onCreate).toHaveBeenCalled();
  });

  it("switches to Groups from the top, only where it can", async () => {
    const props = await show({ blobs: [blob("a")], onGroups: vi.fn() });
    await press(button("Groups"));
    expect(props.onGroups).toHaveBeenCalled();
    cleanup();
    await show({ blobs: [blob("a")] });
    expect(screen.queryByRole("button", { name: "Groups" })).toBeNull();
  });

  it("on the iPhone keeps the find box and New specialist under the card", async () => {
    document.documentElement.className = "platform-ios";
    const props = await show({ blobs: [blob("a"), blob("b")] });
    expect(screen.getByPlaceholderText("Find one of 2")).toBeTruthy();
    await press(button("New specialist"));
    expect(props.onCreate).toHaveBeenCalled();
  });

  it("on the iPhone puts what it finds in the temple's place, until the search is cleared", async () => {
    document.documentElement.className = "platform-ios";
    await show({ blobs: [blob("a", { running: true }), blob("b")] });
    expect(screen.getByText("1 working")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    const find = screen.getByRole<HTMLInputElement>("searchbox");
    fireEvent.change(find, { target: { value: "job of b" } });
    expect(screen.queryByRole("group", { name: "Specialists" })).toBeNull();
    expect(screen.queryByRole("region", { name: "A" })).toBeNull();
    await press(button("Clear search"));
    expect(find.value).toBe("");
    expect(card("A")).toBeTruthy();

    fireEvent.change(find, { target: { value: "job of b" } });
    await press(within(screen.getByRole("region", { name: "Found" })).getByRole("button"));
    expect(document.activeElement).toBe(card("B"));
  });

  it("says on the card that past runs couldn't be read", async () => {
    vi.mocked(listRuns).mockRejectedValue(new Error("The host is away."));
    await show({ blobs: [blob("a", { schedules: [schedule()] })] });
    expect(within(card("A")).getByRole("alert").textContent).toBe(
      "Past runs couldn’t be read. The host is away.",
    );
  });
});
