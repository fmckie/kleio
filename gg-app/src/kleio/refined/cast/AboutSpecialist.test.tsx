// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import type { Asset } from "../../AssetsPanel";
import type * as KleioApi from "../../kleioApi";
import {
  addSchedule,
  deleteSchedule,
  listModels,
  listRuns,
  runScheduleNow,
  updateSchedule,
  type Blob,
  type Run,
  type Schedule,
} from "../../kleioApi";
import type * as ViewerContext from "../../viewerContext";
import { RunsView, SpecialistFiles, SpecialistSetup, useRuns } from "./AboutSpecialist";

const openAt = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main", listen: vi.fn(async () => () => undefined) }),
}));
vi.mock("../../useKleioRemote", () => ({ useKleioRemote: () => ({ status: null }) }));
vi.mock("../../viewerContext", async (importOriginal) => ({
  ...(await importOriginal<typeof ViewerContext>()),
  useOpenFile: () => openAt,
}));
vi.mock("../../kleioApi", async (importOriginal) => ({
  ...(await importOriginal<typeof KleioApi>()),
  listRuns: vi.fn(),
  listModels: vi.fn(),
  runScheduleNow: vi.fn(),
  addSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
}));

const MORNING: Schedule = {
  id: "s1",
  label: "Morning",
  prompt: "Read the news and tell me what matters.",
  kind: "daily",
  time: "08:00",
  timezone: "Europe/London",
  enabled: true,
  notify: true,
  nextRunAt: "2026-12-24T08:00:00Z",
  source: "auto",
};
const EVENING: Schedule = {
  ...MORNING,
  id: "s2",
  label: "Evening",
  time: "18:00",
  enabled: false,
  nextRunAt: null,
  source: "manual",
};
const blob = (over: Partial<Blob> = {}): Blob => ({
  id: "b1",
  name: "Iris",
  emoji: "🔎",
  color: "sky",
  job: "Read the news every morning.",
  model: null,
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  schedules: [MORNING],
  running: false,
  ...over,
});
const run = (id: string, over: Partial<Run> = {}): Run => ({
  id,
  blobId: "b1",
  scheduleId: "s1",
  label: "Morning",
  startedAt: `2026-12-0${id}T08:00:00Z`,
  endedAt: `2026-12-0${id}T08:01:00Z`,
  outcome: "ok",
  ...over,
});
const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const press = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(el);
  });
};

const onChanged = vi.fn(async () => undefined);
const reload = vi.fn(async () => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listModels).mockResolvedValue({ models: [], defaultBlobModel: "m" });
  vi.mocked(updateSchedule).mockResolvedValue(MORNING);
  vi.mocked(runScheduleNow).mockResolvedValue(run("9"));
  vi.mocked(deleteSchedule).mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("reading the runs", () => {
  it("asks again every ten seconds, and keeps what it had when that fails", async () => {
    vi.useFakeTimers();
    vi.mocked(listRuns)
      .mockResolvedValueOnce([run("1")])
      .mockRejectedValueOnce(new Error("Away"));
    const { result } = renderHook(() => useRuns("b1"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.runs).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(listRuns).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBe("Away");
    expect(result.current.runs).toHaveLength(1);
  });

  it("never shows one specialist's runs as another's", async () => {
    let late: (runs: Run[]) => void = () => undefined;
    vi.mocked(listRuns)
      .mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
      .mockResolvedValueOnce([run("2", { blobId: "b2" })]);
    const { result, rerender } = renderHook(({ id }) => useRuns(id), {
      initialProps: { id: "b1" },
    });
    await act(async () => rerender({ id: "b2" }));
    await act(async () => late([run("1")]));
    expect(result.current.runs?.map((r) => r.blobId)).toEqual(["b2"]);
  });
});

describe("the runs", () => {
  const show = (runs: readonly Run[] | null, b = blob(), error: string | null = null): void => {
    render(<RunsView blob={b} runs={runs} error={error} reload={reload} onChanged={onChanged} />);
  };

  it("says how each one went, newest first", () => {
    show([
      run("1", { summary: "**Rain** today" }),
      run("2", { outcome: "error", error: "Out of credit" }),
      run("3", { quiet: true }),
      run("4", { outcome: "skipped", error: "Still busy" }),
      run("5", { endedAt: undefined }),
    ]);
    const lines = screen.getAllByRole("listitem");
    expect(lines.map((l) => l.querySelector(".rf-item-name")?.textContent)).toEqual([
      "Running",
      "Still busy",
      "Nothing to report",
      "Out of credit",
      "Rain today",
    ]);
    expect(lines.map((l) => l.classList.contains("is-you"))).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(lines[0]?.querySelector(".rf-ring")).toBeTruthy();
    expect(lines[1]?.textContent).toContain("· Morning · Skipped");
    expect(lines[3]?.textContent).toContain("· Morning · Failed");
  });

  it("opens a long one to be read in full", async () => {
    const error = "The host could not reach the model, so nothing was written this time.";
    show([run("1", { outcome: "error", error })]);
    const row = screen.getByRole("button", { name: /could not reach/ });
    expect(row.classList.contains("is-you")).toBe(true);
    await press(row);
    expect(screen.getAllByText(error)).toHaveLength(2);
  });

  it("says so when there is nothing yet", () => {
    show([]);
    expect(screen.getByText("Nothing yet. Each run is kept here.")).toBeTruthy();
    cleanup();
    show([], blob({ schedules: [] }));
    expect(screen.getByText("Nothing yet. What you ask for is kept in the chat.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers to read them again when they couldn't be", async () => {
    show(null, blob(), "Away");
    expect(screen.getByRole("alert").textContent).toContain("Away");
    await press(button("Try again"));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("runs it now, and says why when it can't", async () => {
    show([]);
    await press(button("Run it now"));
    expect(runScheduleNow).toHaveBeenCalledWith("b1", "s1");
    expect(onChanged).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    vi.mocked(runScheduleNow).mockRejectedValueOnce(new Error("Already running"));
    await press(button("Run it now"));
    expect(screen.getByRole("alert").textContent).toBe("Already running");
    cleanup();
    show([], blob({ running: true }));
    expect(screen.queryByRole("button", { name: "Run it now" })).toBeNull();
  });
});

describe("the files", () => {
  const owner: Asset["owner"] = { kind: "blob", blobId: "b1" };
  const plan: Asset = { owner, path: "out/plan.pdf", label: "The plan", by: "Iris" };

  it("opens the one you press, and says why when it can't", async () => {
    const onError = vi.fn();
    openAt.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Gone"));
    render(<SpecialistFiles assets={[plan]} name="Iris" onError={onError} />);
    expect(button("Open The plan").textContent).toContain("PDF");
    await press(button("Open The plan"));
    expect(openAt).toHaveBeenCalledWith(owner, "out/plan.pdf", "The plan");
    expect(onError).not.toHaveBeenCalled();
    await press(button("Open The plan"));
    expect(onError).toHaveBeenCalledOnce();
  });

  it("says so when there are none", () => {
    render(<SpecialistFiles assets={[]} name="Iris" onError={vi.fn()} />);
    expect(screen.getByText("Nothing yet. Anything Iris makes is kept here.")).toBeTruthy();
  });
});

describe("the setup", () => {
  const onAsking = vi.fn();
  const onEdit = vi.fn();
  const onDelete = vi.fn<() => Promise<string | null>>();
  const setup = async (b = blob(), asking = false): Promise<void> => {
    await act(async () => {
      render(
        <SpecialistSetup
          blob={b}
          onChanged={onChanged}
          reload={reload}
          onEdit={onEdit}
          onDelete={onDelete}
          asking={asking}
          onAsking={onAsking}
        />,
      );
    });
  };
  const morning = (): HTMLElement => screen.getByRole("button", { name: /^Morning/ });

  it("tells its job, when it runs, what it tells you and what it thinks with", async () => {
    await setup(blob({ onlyWhenItMatters: true }));
    expect(screen.getAllByRole("term").map((t) => t.textContent)).toEqual([
      "Job",
      "When",
      "Tells you",
      "Thinks with",
    ]);
    expect(screen.getByText("Only when it matters")).toBeTruthy();
    expect(screen.getByText("Kleio picks")).toBeTruthy();
    expect(morning().textContent).toContain("Every day at 08:00 · next ");
    expect(morning().textContent).toContain("Read from the job");
    await press(button("Edit"));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("leaves out what an older host doesn't say", async () => {
    await setup(blob({ schedules: [] }));
    expect(screen.queryByText("Tells you")).toBeNull();
    expect(screen.getByText("Only when you ask")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pause|Resume/ })).toBeNull();
  });

  it("pauses every time at once, and brings them all back", async () => {
    await setup(blob({ schedules: [MORNING, EVENING] }));
    await press(button("Pause"));
    expect(vi.mocked(updateSchedule).mock.calls).toEqual([["b1", "s1", { enabled: false }]]);
    expect(onChanged).toHaveBeenCalledOnce();
    cleanup();
    vi.mocked(updateSchedule).mockClear();
    await setup(blob({ schedules: [{ ...MORNING, enabled: false }, EVENING] }));
    await press(button("Resume"));
    expect(vi.mocked(updateSchedule).mock.calls).toEqual([
      ["b1", "s1", { enabled: true }],
      ["b1", "s2", { enabled: true }],
    ]);
  });

  it("opens a time to its words, its switch and a run", async () => {
    const lastRun: Schedule["lastRun"] = {
      at: "2026-12-23T09:30:00Z",
      outcome: "ran",
      late: { dueAt: "2026-12-23T08:00:00Z" },
    };
    await setup(blob({ schedules: [{ ...MORNING, lastRun }] }));
    expect(morning().textContent).toContain("Ran late: your host was asleep at 08:00.");
    expect(screen.queryByText(MORNING.prompt)).toBeNull();
    await press(morning());
    expect(screen.getByText(MORNING.prompt)).toBeTruthy();
    const flip = screen.getByRole("switch", { name: "Morning turned on" });
    expect(flip.getAttribute("aria-checked")).toBe("true");
    await press(flip);
    expect(updateSchedule).toHaveBeenCalledWith("b1", "s1", { enabled: false });
    await press(button("Run now"));
    expect(runScheduleNow).toHaveBeenCalledWith("b1", "s1");
    expect(screen.getByRole("status").textContent).toContain("Started");
    vi.mocked(runScheduleNow).mockRejectedValueOnce(new Error("Already running"));
    await press(button("Run now"));
    expect(screen.getByRole("alert").textContent).toBe("Already running");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("deletes a time after asking once", async () => {
    await setup();
    await press(morning());
    await press(button("Delete Morning"));
    expect(deleteSchedule).not.toHaveBeenCalled();
    await press(within(screen.getByRole("group")).getByRole("button", { name: "Delete" }));
    expect(deleteSchedule).toHaveBeenCalledWith("b1", "s1");
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("adds a time and edits one in the same form", async () => {
    vi.mocked(addSchedule).mockResolvedValue(EVENING);
    await setup();
    await press(button("Add a time"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Noon" } });
    fireEvent.change(screen.getByLabelText("What to do"), { target: { value: "Look again" } });
    await press(button("Save"));
    expect(vi.mocked(addSchedule).mock.calls[0]?.[1]).toMatchObject({
      label: "Noon",
      prompt: "Look again",
      kind: "daily",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await press(morning());
    const row = morning().closest("li") as HTMLElement;
    await press(within(row).getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Morning");
    await press(button("Save"));
    expect(updateSchedule).toHaveBeenCalledWith("b1", "s1", expect.objectContaining({}));
  });

  it("is deleted only after asking once, and says why when it can't be", async () => {
    await setup();
    await press(button("Delete"));
    expect(onAsking).toHaveBeenCalledWith(true);
    expect(onDelete).not.toHaveBeenCalled();
    cleanup();
    await setup(blob(), true);
    const ask = within(
      screen.getByRole("group", {
        name: "Delete Iris? Its schedules and run history go too. This can't be undone.",
      }),
    );
    onDelete.mockResolvedValueOnce("Iris is still running").mockResolvedValueOnce(null);
    await press(ask.getByRole("button", { name: "Delete" }));
    expect(ask.getByRole("alert").textContent).toBe("Iris is still running");
    expect(onAsking).not.toHaveBeenCalledWith(false);
    await press(ask.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(2);
    expect(onAsking).toHaveBeenLastCalledWith(false);
  });
});
