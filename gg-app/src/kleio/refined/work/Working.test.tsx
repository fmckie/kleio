// @vitest-environment jsdom
import { Activity } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveToolEntry } from "../../../live-tools";
import { INITIAL_ACTIVITY, type TaskActivity } from "../../../task-activity";
import type * as Diagnosis from "../../connectionDiagnosis";
import { hostAway } from "../../connectionDiagnosis";
import { clockWords, HelperWorking, HowItGotThere, Steps, stepOf, Working } from "./Working";

vi.mock("../../connectionDiagnosis", async (original) => ({
  ...(await original<typeof Diagnosis>()),
  hostAway: vi.fn(() => null),
}));

const START = 100_000;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => {
  cleanup();
  vi.mocked(hostAway).mockReturnValue(null);
  vi.useRealTimers();
});

const none = (): void => undefined;
const at = (patch: Partial<TaskActivity>): TaskActivity => ({ ...INITIAL_ACTIVITY, ...patch });
const tool = (patch: Partial<LiveToolEntry> = {}): LiveToolEntry => ({
  toolCallId: "t1",
  name: "read",
  args: { file_path: "src/a.ts" },
  status: "running",
  ...patch,
});

const base: React.ComponentProps<typeof Working> = {
  running: true,
  activity: INITIAL_ACTIVITY,
  runStartedAt: START,
  cancelling: false,
  steps: [],
  planTotal: 0,
  planDone: 0,
  open: false,
  onOpenChange: none,
  onGrow: none,
  onStop: none,
};
type Props = Partial<React.ComponentProps<typeof Working>>;
function show(props: Props = {}) {
  const view = render(<Working {...base} {...props} />);
  return {
    ...view,
    again: (next: Props = {}) => view.rerender(<Working {...base} {...next} />),
    line: () => view.container.querySelector(".rf-line")?.textContent ?? "",
    say: () => view.container.querySelector(".rf-line-say"),
    shimmer: () => view.container.querySelector(".rf-shimmer"),
  };
}
const status = (): string => screen.getByRole("status").textContent ?? "";
const wait = (ms: number): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms));

describe("the running clock", () => {
  it.each([
    [0, "0:00"],
    [42_900, "0:42"],
    [725_000, "12:05"],
    [3_729_000, "1:02:09"],
  ])("%i ms reads %s", (ms, words) => {
    expect(clockWords(ms)).toBe(words);
  });

  it("keeps counting from the run's start when the chat is hidden and shown again", async () => {
    const view = (shown: boolean): React.ReactElement => (
      <Activity mode={shown ? "visible" : "hidden"}>
        <Working {...base} />
      </Activity>
    );
    const { rerender, container } = render(view(true));
    await wait(24_000);
    expect(container.textContent).toContain("0:24");
    rerender(view(false));
    await wait(5_000);
    rerender(view(true));
    await wait(1_000);
    expect(container.textContent).toContain("0:30");
  });

  it("stops with the block, and once a turn has ended", async () => {
    const { unmount, again } = show();
    await wait(1_000);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    again({
      running: false,
      activity: at({ phase: "failed", label: "Task failed", startedAt: START, endedAt: START + 1 }),
    });
    expect(vi.getTimerCount()).toBe(0);
    again();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("what a screen reader is told", () => {
  it("is that the reply is ready, once a run seen here ends well", () => {
    const { container, again } = show({ running: false });
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    again({ activity: at({ phase: "working", label: "Thinking…", startedAt: START }) });
    expect(region.textContent).toBe("Thinking…");
    const done = at({ phase: "done", label: "Response ready", startedAt: START, endedAt: START });
    again({ running: false, activity: done });
    expect(container.querySelector(".rf-working")).toBeNull();
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Reply ready");
    // Another chat opens in its place.
    again({ running: false });
    expect(region.textContent).toBe("");
  });

  it("is the state alone: the clock and the tokens never repeat it", async () => {
    const activity = at({ phase: "working", label: "Thinking…", startedAt: START });
    const { container, again } = show({ activity });
    const region = screen.getByRole("status");
    const seen = vi.fn();
    const watch = new MutationObserver(seen);
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    await wait(3_000);
    again({ activity: { ...activity, tokens: 1300 } });
    await wait(3_000);
    expect(container.textContent).toContain("0:06");
    expect(seen).not.toHaveBeenCalled();
    expect(region.textContent).toBe("Thinking…");
    expect(screen.getByText("0:06").getAttribute("aria-hidden")).toBe("true");

    again({ activity: { ...activity, label: "Writing a response…" } });
    await wait(0);
    expect(seen).toHaveBeenCalled();
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Writing…");
    watch.disconnect();
  });
});

describe("the words", () => {
  it("draw in again when they change, not on usage updates", () => {
    const activity = at({ phase: "working", label: "Thinking…", startedAt: START });
    const { again, shimmer } = show({ activity });
    const thinking = shimmer();
    again({ activity: { ...activity, tokens: 100 } });
    // The line opens once there is something to show, so compare from there.
    const counted = shimmer();
    again({ activity: { ...activity, tokens: 200 } });
    expect(shimmer()).toBe(counted);
    again({ activity: { ...activity, label: "Writing a response…" } });
    expect(shimmer()).not.toBe(thinking);
    expect(shimmer()).not.toBe(counted);
    expect(shimmer()?.textContent).toBe("Writing…");
  });

  it("name the step in hand, and the state when there is none", () => {
    const activity = at({ phase: "working", label: "Reading the relevant code…" });
    const { again, say } = show({ activity, steps: [tool()] });
    expect(say()?.textContent).toBe("Reading a.ts");
    expect(status()).toBe("Reading code…");
    again({ activity, steps: [tool({ status: "done", result: "x" })] });
    expect(say()?.textContent).toBe("Reading code…");
  });

  it("don't show the last run's success while a new one is starting", () => {
    const { line, shimmer } = show({
      activity: at({
        phase: "done",
        label: "Done · checks passed",
        startedAt: 1,
        endedAt: 1000,
      }),
    });
    expect(status()).toBe("Starting…");
    expect(line()).toBe("Starting…");
    expect(shimmer()).toBeTruthy();
  });

  it("keep moving while the Helper reviews with nothing running", () => {
    const { shimmer } = show({
      running: false,
      activity: at({ phase: "reviewing", label: "Helper reviewing…", startedAt: START }),
    });
    expect(shimmer()?.textContent).toBe("Helper reviewing…");
  });

  it("say the computer is away in place of reconnecting", () => {
    vi.mocked(hostAway).mockReturnValue({ label: "Your Mac is asleep", detail: "Wake it." });
    const lost = at({ phase: "working", label: "Reconnecting…", connectionLost: true });
    const { container, again } = show({ activity: lost });
    expect(status()).toBe("Your Mac is asleep");
    expect(container.querySelector(".rf-working.is-away")).toBeTruthy();
    again({ activity: { ...lost, connectionLost: false } });
    expect(status()).toBe("Reconnecting…");
    expect(container.querySelector(".is-away")).toBeNull();
  });
});

describe("how it ended", () => {
  it.each([
    ["done", "Done · checks passed", "Checks passed. Nice.", "good"],
    ["failed", "Checks failed", "Checks hit a snag", "bad"],
    ["failed", "Task failed", "Run hit a snag", "bad"],
    ["unverified", "Changed · verification incomplete", "Checks still needed", "warn"],
    ["attention", "Your decision needed", "Your call from here", "warn"],
    ["stopped", "Stopped · unfinished", "Stopped. Not finished", "warn"],
  ] as const)("%s, %s: its words and its tone", (phase, label, words, tone) => {
    const { say, shimmer } = show({ running: false, activity: at({ phase, label }) });
    expect(status()).toBe(words);
    expect(say()?.textContent).toBe(words);
    expect(say()?.className).toBe(`rf-line-say is-${tone}`);
    expect(shimmer()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is left to the reply when a turn simply ended well, or nothing has run", () => {
    const { container, again } = show({
      running: false,
      activity: at({ phase: "done", label: "Response ready", startedAt: 6, endedAt: 1000 }),
    });
    expect(container.querySelector(".rf-working")).toBeNull();
    expect(container.textContent).toBe("");
    again({ running: false });
    expect(container.querySelector(".rf-working")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("keeps an earlier warning beside it, without relabelling the answer", () => {
    const activity = at({
      phase: "done",
      label: "Response ready",
      startedAt: 6,
      endedAt: 1000,
      workspaceWarning: "Earlier checks failed",
    });
    const { again, say } = show({ running: false, activity });
    expect(status()).toBe("Answer ready. GG.");
    expect(screen.getByText("Earlier checks failed").className).toContain("is-warn");
    const words = say()?.firstElementChild;
    again({ running: false, activity: { ...activity, tokens: 1000 } });
    expect(say()?.firstElementChild).toBe(words);
    expect(screen.getByText("Earlier checks failed")).toBeTruthy();
  });

  it("has no clock, no tokens and nothing to open, only its detail as a title", () => {
    const { container } = show({
      running: false,
      steps: [tool({ status: "done" })],
      activity: at({
        phase: "unverified",
        label: "Changed · verification incomplete",
        detail: "Run the missing tests before using the changes.",
        startedAt: 1000,
        endedAt: 33_000,
        tokens: 1300,
      }),
    });
    expect(container.querySelector(".rf-line-note")).toBeNull();
    expect(container.textContent).not.toMatch(/tokens|Run the missing/);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(".rf-line")?.getAttribute("title")).toBe(
      "Run the missing tests before using the changes.",
    );
  });
});

describe("the plan's progress", () => {
  it("shows only while a run follows a plan with steps left", () => {
    const { again } = show({ planTotal: 3, planDone: 2 });
    expect(screen.getByText("Plan, 2 of 3")).toBeTruthy();
    again({ planTotal: 3, planDone: 3 });
    expect(screen.queryByText(/^Plan/)).toBeNull();
    again({ planTotal: 0, planDone: 0 });
    expect(screen.queryByText(/^Plan/)).toBeNull();
    again({
      running: false,
      planTotal: 3,
      planDone: 2,
      activity: at({ phase: "stopped", label: "Stopped · unfinished" }),
    });
    expect(screen.queryByText(/^Plan/)).toBeNull();
  });
});

describe("stopping", () => {
  const button = (name: string): HTMLButtonElement => screen.getByRole("button", { name });

  it("asks once, from an enabled Stop", () => {
    const onStop = vi.fn();
    show({ onStop });
    expect(button("Stop").disabled).toBe(false);
    fireEvent.click(button("Stop"));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("says it is stopping, and takes no second press", () => {
    show({ cancelling: true, steps: [tool()] });
    expect(status()).toBe("Stopping…");
    expect(button("Stopping").disabled).toBe(true);
  });

  it("shows a failed stop in red, still running, and lets you try again", () => {
    const { say, shimmer } = show({
      steps: [tool()],
      activity: at({ phase: "working", label: "Cancellation failed · task still running" }),
    });
    expect(say()?.className).toContain("is-bad");
    expect(shimmer()?.textContent).toBe("Stop failed");
    expect(button("Stop").disabled).toBe(false);
  });

  it("stays while a run waits on your decision, with nothing moving", () => {
    const { shimmer } = show({
      activity: at({
        phase: "attention",
        label: "Your decision needed",
        detail: "Answer in chat.",
      }),
    });
    expect(shimmer()).toBeNull();
    expect(status()).toBe("Your call from here");
    expect(button("Stop").disabled).toBe(false);
  });

  it("is left to the message box while that has its own", () => {
    show({ onStop: undefined });
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the steps under the line", () => {
  const activity = at({ phase: "working", label: "Thinking…", detail: "Reading", tokens: 1300 });

  it("open and shut from the line, with the tokens written so far", () => {
    const onOpenChange = vi.fn();
    const { container, again } = show({ activity, steps: [tool()], onOpenChange });
    const line = container.querySelector<HTMLButtonElement>("button.rf-line")!;
    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".rf-steps")).toBeNull();
    fireEvent.click(line);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    again({ activity, steps: [tool()], onOpenChange, open: true });
    expect(line.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll(".rf-steps li")).toHaveLength(1);
    expect(screen.getByText("Reading. 1.3k tokens written")).toBeTruthy();
  });

  it("say how each went", () => {
    const steps = [
      tool({ toolCallId: "a", status: "done", result: "x" }),
      tool({ toolCallId: "b", status: "done", isError: true, result: "No such file" }),
      tool({ toolCallId: "c" }),
    ].map(stepOf);
    const { container } = render(<Steps steps={steps} />);
    const rows = [...container.querySelectorAll("li")];
    expect(rows.map((row) => row.className)).toEqual(["is-done", "is-failed", "is-running"]);
    expect(rows.map((row) => row.textContent?.startsWith("Didn’t work: "))).toEqual([
      false,
      true,
      false,
    ]);
    expect(container.textContent).not.toContain("…");
  });

  it("fold away under what was said once the turn is over", () => {
    const steps = [tool({ status: "done", result: "x" })].map(stepOf);
    const { container, rerender } = render(<HowItGotThere steps={steps} />);
    const line = screen.getByRole("button", { name: /^How it got there/ });
    expect(line.textContent).toContain("1 step");
    expect(container.querySelector("li")).toBeNull();
    fireEvent.click(line);
    expect(container.querySelectorAll("li")).toHaveLength(1);
    rerender(<HowItGotThere steps={[...steps, { ...steps[0]!, id: "t2" }]} />);
    expect(line.textContent).toContain("2 steps");
  });
});

describe("the name above", () => {
  it("is there only while the work goes on and nothing said carries it", () => {
    const { container, again } = show({ who: "kleio", note: "Opus 5, working" });
    expect(container.querySelector(".rf-by.is-kleio")?.textContent).toBe("KleioOpus 5, working");
    again();
    expect(container.querySelector(".rf-by")).toBeNull();
    again({
      who: "kleio",
      running: false,
      activity: at({ phase: "failed", label: "Task failed" }),
    });
    expect(container.querySelector(".rf-by")).toBeNull();
  });
});

describe("keeping it in view", () => {
  it("tells the thread each time its height changes, until it goes", () => {
    const watching: { grow: () => void; off: () => void }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        disconnect = vi.fn();
        observe = none;
        constructor(grow: () => void) {
          watching.push({ grow, off: this.disconnect });
        }
      },
    );
    try {
      const onGrow = vi.fn();
      const { unmount } = show({ onGrow });
      watching[0]?.grow();
      expect(onGrow).toHaveBeenCalledOnce();
      unmount();
      expect(watching[0]?.off).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the Helper answering you", () => {
  const helper: React.ComponentProps<typeof HelperWorking> = {
    named: false,
    startedAt: START,
    tokens: 1234,
    isThinking: true,
    onStop: none,
    onGrow: none,
  };

  it("says what it is doing, for how long, and its tokens as a title", async () => {
    const { container, rerender } = render(<HelperWorking {...helper} />);
    expect(status()).toBe("Thinking it through");
    await wait(5_000);
    expect(screen.getByText("0:05").getAttribute("aria-hidden")).toBe("true");
    expect(status()).toBe("Thinking it through");
    expect(container.querySelector(".rf-line")?.getAttribute("title")).toBe("1.2k tokens written");
    rerender(<HelperWorking {...helper} isThinking={false} tokens={0} />);
    expect(status()).toBe("Writing back");
    expect(container.querySelector(".rf-line")?.hasAttribute("title")).toBe(false);
  });

  it("carries its name only when nothing it said does", () => {
    const { container, rerender } = render(<HelperWorking {...helper} />);
    expect(container.querySelector(".rf-by.is-helper")?.textContent).toBe("Helper");
    rerender(<HelperWorking {...helper} named />);
    expect(container.querySelector(".rf-by")).toBeNull();
  });

  it("stops when asked, and leaves no timer behind", () => {
    const onStop = vi.fn();
    const { unmount } = render(<HelperWorking {...helper} onStop={onStop} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
