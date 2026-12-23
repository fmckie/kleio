// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  getSubscriptionUsage,
  killTask,
  type BackgroundTask,
  type SubscriptionUsageProviderSnapshot,
} from "../../../agent";
import type { ActiveSchedule } from "../../../scheduleCommand";
import { SessionStrip, type SessionStripProps } from "./Strip";

vi.mock("../../../agent", () => ({
  cycleThinking: vi.fn(),
  getSubscriptionUsage: vi.fn(),
  killTask: vi.fn(),
  searchFiles: vi.fn(),
}));
const usageMock = vi.mocked(getSubscriptionUsage);

const task = (over: Partial<BackgroundTask> = {}): BackgroundTask => ({
  id: "t1",
  pid: 4242,
  command: "pnpm dev",
  startedAt: Date.now(),
  exitCode: null,
  ...over,
});
const schedule = (over: Partial<ActiveSchedule> = {}): ActiveSchedule => ({
  id: "s1",
  prompt: "check the railway logs and fix any issues",
  intervalMs: 15 * 60_000,
  runCount: null,
  nextRunAt: Date.now() + 5 * 60_000,
  runsCompleted: 0,
  ...over,
});
const plan = (
  over: Partial<SubscriptionUsageProviderSnapshot> = {},
): SubscriptionUsageProviderSnapshot => ({
  provider: "openai",
  displayName: "Codex",
  connected: true,
  windows: [
    { kind: "current", label: "5-hour", usedPercent: 22.4, resetsAt: Date.now() + 90 * 60_000 },
    { kind: "weekly", label: "Weekly", usedPercent: 48 },
  ],
  fetchedAt: Date.now(),
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  usageMock.mockReturnValue(new Promise(() => {}));
});
afterEach(cleanup);

function strip(over: Partial<SessionStripProps> = {}) {
  const props: SessionStripProps = {
    mode: "code",
    ready: true,
    switches: [
      { name: "Autopilot", on: true, disabled: false, why: "Checks the work", flip: vi.fn() },
      { name: "TLDR", on: false, disabled: true, why: "Shorter replies", flip: vi.fn() },
    ],
    behind: { tasks: [], schedules: [], onStopSchedule: vi.fn() },
    planMode: false,
    kind: { value: "general", started: false, busy: false, onPick: vi.fn() },
    destination: null,
    memory: { percent: 0, used: 0, size: 200_000 },
    provider: "anthropic",
    specialists: false,
    onGuide: vi.fn(),
    ...over,
  };
  return { ...render(<SessionStrip {...props} />), props };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const panel = (name: string) => screen.getByRole("dialog", { name });
const lit = (el: Element) =>
  el.querySelector(".rf-ring circle:last-child")?.getAttribute("stroke-dasharray");

describe("SessionStrip", () => {
  it("says nothing until the session has answered", () => {
    const { container } = strip({ ready: false });
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("has Code's switches, each saying whether it is on", () => {
    const { props } = strip();
    const autopilot = screen.getByRole("switch", { name: "Autopilot" });
    const tldr = screen.getByRole<HTMLButtonElement>("switch", { name: "TLDR" });
    expect(autopilot.getAttribute("aria-checked")).toBe("true");
    expect(tldr.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(autopilot);
    expect(props.switches[0]!.flip).toHaveBeenCalledOnce();
    expect(tldr.disabled).toBe(true);
  });

  it("says Plan mode only while planning", () => {
    strip();
    expect(screen.queryByText("Plan mode")).toBeNull();
    cleanup();
    strip({ planMode: true });
    expect(screen.getByText("Plan mode")).toBeDefined();
  });

  it("has the kind of chat and where messages go in Chat, and no Code switches", () => {
    const { props } = strip({
      mode: "chat",
      destination: "Anthropic",
      kind: { value: "research", started: true, busy: false, onPick: vi.fn() },
    });
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText("Messages go to Anthropic")).toBeDefined();
    fireEvent.click(button("Research"));
    const kinds = within(panel("Kind of chat"));
    expect(kinds.getByRole("button", { name: /Research/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(kinds.getByText(/opens as a new chat/)).toBeDefined();
    fireEvent.click(kinds.getByRole("button", { name: /Therapist/ }));
    expect(props.kind.onPick).toHaveBeenCalledWith("therapist");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the kind of chat as it is while Kleio works", () => {
    strip({
      mode: "chat",
      kind: { value: undefined, started: true, busy: true, onPick: vi.fn() },
    });
    fireEvent.click(button("General"));
    const kinds = within(panel("Kind of chat"));
    for (const kind of kinds.getAllByRole<HTMLButtonElement>("button"))
      expect(kind.disabled).toBe(true);
    expect(kinds.getByText(/Kleio is working/)).toBeDefined();
  });

  it("lists the keys that work here, and leads to the guide", () => {
    const { props } = strip({ specialists: true });
    fireEvent.click(button("Help"));
    expect(panel("How this works").textContent).toContain("Mention a file@");
    expect(panel("How this works").textContent).toContain("Specialists");
    fireEvent.click(button("Show me around"));
    expect(props.onGuide).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    strip({ mode: "chat" });
    fireEvent.click(button("Help"));
    expect(panel("How this works").textContent).not.toMatch(/Mention a file|Specialists/);
  });
});

describe("SessionStrip, in the background", () => {
  const behind = (tasks: BackgroundTask[], schedules: ActiveSchedule[] = []) => ({
    behind: { tasks, schedules, onStopSchedule: vi.fn() },
  });
  const trigger = () => screen.queryByRole("button", { name: /in the background/ });

  it("counts what is running now, and is away when nothing is", () => {
    strip(behind([task({ exitCode: 0 })]));
    expect(trigger()).toBeNull();
    cleanup();
    strip(behind([task(), task({ id: "t2", exitCode: 1 })], [schedule(), schedule({ id: "s2" })]));
    expect(trigger()!.textContent).toBe("3 in the background");
    expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each task with how it is doing, and stops only one that runs", () => {
    strip(
      behind([
        task({ command: "pnpm dev\n--port 1", startedAt: Date.now() - 125 * 60_000 }),
        task({ id: "t2", command: "pnpm build", exitCode: 0 }),
        task({ id: "t3", command: "pnpm test", exitCode: 2 }),
        task({ id: "t4", command: "pnpm lint" }),
      ]),
    );
    fireEvent.click(trigger()!);
    const rows = within(panel("In the background")).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector(".rf-two")?.textContent)).toEqual([
      "pnpm devRunning for 2 hr 5 min",
      "pnpm buildFinished",
      "pnpm testEnded with code 2",
      "pnpm lintJust started",
    ]);
    expect(rows[0]!.querySelector(".rf-two")?.getAttribute("title")).toBe(
      "pnpm dev\n--port 1 (process 4242)",
    );
    expect(rows.map((row) => within(row).queryAllByRole("button").length)).toEqual([1, 0, 0, 1]);
    fireEvent.click(button("Stop pnpm dev"));
    expect(killTask).toHaveBeenCalledWith("t1");
  });

  it("lists each schedule with how often, how far and when next, and stops it by id", () => {
    const { props } = strip(
      behind(
        [],
        [schedule(), schedule({ id: "abc", prompt: "ship", runCount: 10, runsCompleted: 3 })],
      ),
    );
    fireEvent.click(trigger()!);
    const [first, second] = within(panel("In the background")).getAllByRole("listitem");
    expect(first!.textContent).toContain("check the railway logs and fix any issues");
    expect(first!.textContent).toContain("Every 15 min · until stopped, next in 5m");
    expect(first!.textContent).not.toContain("done");
    expect(second!.textContent).toContain("10 runs, 3 of 10 done, next in 5m");
    fireEvent.click(button("Stop ship"));
    expect(props.behind.onStopSchedule).toHaveBeenCalledWith("abc");
  });

  it("shows the first line of a long prompt, and all of it on hover", () => {
    const prompt = `look at the logs\n${"a".repeat(120)}`;
    strip(behind([], [schedule({ prompt })]));
    fireEvent.click(trigger()!);
    const row = panel("In the background").querySelector(".rf-two")!;
    expect(row.querySelector("strong")?.textContent).toBe("look at the logs");
    expect(row.getAttribute("title")).toBe(prompt);
  });

  it("ticks down to the next run while it is open", () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    strip(behind([], [schedule({ nextRunAt: Date.now() + 30_000 })]));
    fireEvent.click(trigger()!);
    expect(panel("In the background").textContent).toContain("next in 30s");
    act(() => void vi.advanceTimersByTime(3000));
    expect(panel("In the background").textContent).toContain("next in 27s");
  });
});

describe("SessionStrip, memory", () => {
  const memory = () => button(/^Memory, /);

  it("reads the percentage, drawn as a ring", () => {
    strip({ memory: { percent: 19, used: 38_000, size: 200_000 } });
    expect(memory().getAttribute("aria-label")).toBe("Memory, 19% full");
    expect(memory().textContent).toBe("19%");
    expect(lit(memory())).toBe("19 100");
    expect(memory().getAttribute("aria-haspopup")).toBe("dialog");
    expect(memory().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the same reading, in words", () => {
    strip({ memory: { percent: 19, used: 38_000, size: 200_000 } });
    fireEvent.click(memory());
    expect(memory().getAttribute("aria-expanded")).toBe("true");
    const meter = within(panel("Memory")).getByRole("meter", { name: "This conversation" });
    expect(meter.getAttribute("aria-valuenow")).toBe("19");
    expect(meter.querySelector("span")?.style.width).toBe("19%");
    expect(panel("Memory").textContent).toContain("38K of 200K");
    expect(panel("Memory").textContent).toContain("Measured when the last turn ended.");
    expect(panel("Memory").textContent).not.toMatch(/\$|cost|bill/i);
    expect(panel("Memory").contains(document.activeElement)).toBe(true);
  });

  it("says there is no reading in an empty chat", () => {
    strip();
    expect(memory().textContent).toBe("0%");
    expect(lit(memory())).toBe("0 100");
    fireEvent.click(memory());
    expect(panel("Memory").textContent).toContain(
      "No reading yet. It is measured when a turn ends.",
    );
  });

  it("closes with Escape or the button again, and focus returns", () => {
    strip();
    memory().focus();
    for (const close of [
      () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
      () => fireEvent.click(memory()),
    ]) {
      fireEvent.click(memory());
      expect(panel("Memory")).toBeDefined();
      close();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(memory().getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(memory());
    }
  });

  it("closes on a press outside, and not on one inside", () => {
    strip();
    fireEvent.click(memory());
    fireEvent.pointerDown(panel("Memory").querySelector("p")!);
    expect(panel("Memory")).toBeDefined();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SessionStrip, usage", () => {
  it("shows today's part of the plan, and opens every window with its reset", async () => {
    usageMock.mockResolvedValue(plan());
    strip({ provider: "openai" });
    const usage = await screen.findByRole("button", { name: "Usage, 22%" });
    expect(lit(usage)).toBe("22 100");
    fireEvent.click(usage);
    const meters = within(panel("Usage")).getAllByRole("meter");
    expect(
      meters.map((m) => [m.getAttribute("aria-label"), m.getAttribute("aria-valuenow")]),
    ).toEqual([
      ["5-hour", "22"],
      ["This week", "48"],
    ]);
    expect(panel("Usage").textContent).toContain("Resets in 1h 30m");
    expect(panel("Usage").textContent).toContain("Reset time unavailable");
    expect(panel("Usage").textContent).toContain("Your Codex plan.");
    expect(panel("Usage").textContent).not.toContain("Last known");
  });

  it("shows the week when that is all the maker says", async () => {
    usageMock.mockResolvedValue(
      plan({ windows: [{ kind: "weekly", label: "Weekly", usedPercent: 11 }] }),
    );
    strip({ provider: "openai" });
    fireEvent.click(await screen.findByRole("button", { name: "Usage, 11%" }));
    expect(within(panel("Usage")).getAllByRole("meter")).toHaveLength(1);
    expect(panel("Usage").textContent).toContain("This week11%");
    expect(panel("Usage").textContent).not.toContain("168h");
  });

  it("says when a reading is only the last one known", async () => {
    usageMock.mockResolvedValue(plan({ stale: true }));
    strip({ provider: "openai" });
    fireEvent.click(await screen.findByRole("button", { name: /^Usage/ }));
    expect(panel("Usage").textContent).toContain("Last known");
  });

  it("is away for a maker without a plan to read", async () => {
    strip({ provider: "gemini" });
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /^Usage/ })).toBeNull();
    expect(usageMock).not.toHaveBeenCalled();
  });
});
