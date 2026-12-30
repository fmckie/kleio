// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { updateGoal, type GoalStateInfo, type ModelOption } from "../agent";
import type { Item } from "../transcript-item";
import { GoalPanel } from "./GoalPanel";
import goalCss from "../kleio/refined/work/goal.css?raw";

vi.mock("../agent", () => ({ updateGoal: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const GOAL: GoalStateInfo = {
  id: "api-latency",
  name: "API latency",
  needsKickoff: false,
  phase: "active",
  critterModel: null,
};
const MODELS: ModelOption[] = [
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" },
  { id: "gpt-6", name: "GPT-6", provider: "openai" },
  {
    id: "claude-opus-5-5-fast",
    name: "Claude Opus 5.5 Fast",
    provider: "anthropic",
    billing: {
      label: "bills a premium rate",
      detail: "",
      paid: true,
      standardModel: "claude-opus-5-5",
    },
  },
];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.documentElement.classList.remove("platform-ios");
});

const base = {
  view: "workers" as const,
  onViewChange: vi.fn(),
  models: MODELS,
  onSelectWorkerModel: vi.fn(),
};

describe("GoalPanel", () => {
  it("switches between the chat and the workers once the goal is underway", () => {
    const onViewChange = vi.fn();
    render(
      <GoalPanel
        goal={GOAL}
        view="workers"
        onViewChange={onViewChange}
        needsAnswer
        models={MODELS}
        onSelectWorkerModel={vi.fn()}
      />,
    );
    expect(screen.getByText("Underway")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Workers" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Chat (waiting for you)" }));
    expect(onViewChange).toHaveBeenCalledWith("chat");
  });

  it("has no view switch while the goal is being briefed", () => {
    render(
      <GoalPanel
        goal={{ ...GOAL, phase: "briefing" }}
        view={null}
        onViewChange={vi.fn()}
        models={MODELS}
        onSelectWorkerModel={vi.fn()}
      />,
    );
    expect(screen.getByText("Briefing")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Workers" })).toBeNull();
  });

  it("pins the workers' model, and clears it back to the coordinator's", () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <GoalPanel
        goal={GOAL}
        view="chat"
        onViewChange={vi.fn()}
        models={MODELS}
        onSelectWorkerModel={onSelect}
      />,
    );
    const select = screen.getByLabelText("Workers' model") as HTMLSelectElement;
    expect(select.value).toBe("");
    // Paid tiers are only for the main chat.
    expect(screen.queryByRole("option", { name: "Claude Opus 5.5 Fast" })).toBeNull();
    fireEvent.change(select, { target: { value: "gpt-6" } });
    expect(onSelect).toHaveBeenLastCalledWith("gpt-6");

    rerender(
      <GoalPanel
        goal={{ ...GOAL, critterModel: "gpt-6" }}
        view="chat"
        onViewChange={vi.fn()}
        models={MODELS}
        onSelectWorkerModel={onSelect}
      />,
    );
    fireEvent.change(select, { target: { value: "" } });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("counts the workers and tasks, and pauses a running goal", () => {
    const onPauseChange = vi.fn();
    render(
      <GoalPanel
        {...base}
        goal={GOAL}
        running
        onPauseChange={onPauseChange}
        groups={[
          {
            id: 1,
            agents: [
              { toolCallId: "a", status: "running", activities: [], toolUseCount: 0 },
              { toolCallId: "b", status: "done", activities: [], toolUseCount: 0 },
              { toolCallId: "c", status: "error", activities: [], toolUseCount: 0 },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText("1 working · 1 done · 1 failed")).toBeTruthy();
    // The status pill says what the coordinator is doing.
    expect(screen.getByText("Thinking")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pause the goal" }));
    expect(onPauseChange).toHaveBeenCalledWith(true);
  });

  it("offers to resume a paused goal, and to carry on a stopped one", () => {
    const onPauseChange = vi.fn();
    const { rerender } = render(
      <GoalPanel {...base} goal={{ ...GOAL, paused: true }} onPauseChange={onPauseChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume the goal" }));
    expect(onPauseChange).toHaveBeenLastCalledWith(false);
    rerender(<GoalPanel {...base} goal={GOAL} onPauseChange={onPauseChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Not running. Carry the goal on" }));
    expect(onPauseChange).toHaveBeenLastCalledWith(false);
  });

  it("says what the coordinator is waiting on over the Workers view, until the chat is seen", () => {
    const onViewChange = vi.fn();
    const items = [
      {
        kind: "ask",
        id: 3,
        prompt: {
          id: "ask-1",
          questions: [
            { id: "q", kind: "confirm", question: "Ship it?" },
            { id: "r", kind: "confirm", question: "Tag it?" },
          ],
        },
      },
    ] as unknown as Item[];
    const { rerender } = render(
      <GoalPanel {...base} goal={GOAL} items={items} onViewChange={onViewChange} />,
    );
    expect(screen.getByText("Ship it?")).toBeTruthy();
    expect(screen.getByText(/And 1 more question/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Answer in Chat" }));
    expect(onViewChange).toHaveBeenCalledWith("chat");

    rerender(<GoalPanel {...base} view="chat" goal={GOAL} items={items} />);
    rerender(<GoalPanel {...base} goal={GOAL} items={items} />);
    expect(screen.queryByText("Ship it?")).toBeNull();
  });

  it("saves changed instructions, and holds changes while the goal works", async () => {
    vi.mocked(updateGoal).mockResolvedValue({ context: [], instructions: "Keep URLs." });
    const onSaved = vi.fn();
    const { rerender } = render(
      <GoalPanel {...base} goal={{ ...GOAL, instructions: "" }} running onSaved={onSaved} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Goal settings" }));
    expect(screen.getByText(/Pause it to change its settings/)).toBeTruthy();
    expect((screen.getByLabelText(/Instructions/) as HTMLTextAreaElement).disabled).toBe(true);

    rerender(<GoalPanel {...base} goal={{ ...GOAL, instructions: "" }} onSaved={onSaved} />);
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Instructions/), { target: { value: " Keep URLs. " } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({ context: [], instructions: "Keep URLs." }),
    );
    expect(updateGoal).toHaveBeenCalledWith({ context: [], instructions: "Keep URLs." });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows the finish card once a stretch of work has gone quiet", async () => {
    vi.useFakeTimers();
    try {
      const runs = [
        {
          goalId: GOAL.id,
          startedAt: 1000,
          endedAt: 5000,
          fromItemId: 0,
          turns: 4,
          outputTokens: 900,
          outcome: "done" as const,
        },
      ];
      const { rerender } = render(<GoalPanel {...base} goal={GOAL} running runs={runs} />);
      expect(screen.queryByRole("status", { name: "Job done" })).toBeNull();
      rerender(<GoalPanel {...base} goal={GOAL} runs={runs} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(screen.getByRole("status", { name: "Job done" })).toBeTruthy();
      // Work starting again takes it down.
      rerender(<GoalPanel {...base} goal={GOAL} running runs={runs} />);
      expect(screen.queryByRole("status", { name: "Job done" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands the finish it shows to the Workers view, and null when it comes down", async () => {
    vi.useFakeTimers();
    try {
      const runs = [
        {
          goalId: GOAL.id,
          startedAt: 1000,
          endedAt: 5000,
          fromItemId: 7,
          turns: 4,
          outputTokens: 900,
          outcome: "done" as const,
        },
      ];
      const onFinish = vi.fn();
      const props = { ...base, goal: GOAL, runs, onFinish };
      const { rerender, unmount } = render(<GoalPanel {...props} running />);
      expect(onFinish).toHaveBeenLastCalledWith(null);
      rerender(<GoalPanel {...props} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(onFinish).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 5000, goalId: GOAL.id, outcome: "done", fromItemId: 7 }),
      );
      // Not over the chat: the card is only ever over the Workers view.
      rerender(<GoalPanel {...props} view="chat" />);
      expect(onFinish).toHaveBeenLastCalledWith(null);
      expect(onFinish.mock.calls.filter(([finish]) => finish !== null)).toHaveLength(1);

      // Closing the card takes the finale down with it.
      const again = [...runs, { ...runs[0]!, startedAt: 6000, endedAt: 9000 }];
      rerender(<GoalPanel {...props} runs={again} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(onFinish).toHaveBeenLastCalledWith(expect.objectContaining({ id: 9000 }));
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(onFinish).toHaveBeenLastCalledWith(null);

      // Leaving the goal leaves no finish behind.
      onFinish.mockClear();
      unmount();
      expect(onFinish).toHaveBeenLastCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });
});

const PANEL = "html:root .app.app-session > .goal-panel";

describe("GoalPanel in a desktop session", () => {
  it("sets the goal out on one line of the session's column: what it is, the view switch, then its controls", () => {
    render(
      <div className="app app-session">
        <GoalPanel {...base} goal={GOAL} needsAnswer onPauseChange={vi.fn()} />
      </div>,
    );
    const bar = screen.getByRole("group", { name: "Goal" });
    expect(bar.matches(`${PANEL} > .rf-goal-bar`)).toBe(true);
    expect([...bar.children].map((el) => el.className)).toEqual([
      "rf-goal-title",
      "rf-seg is-pill rf-goal-views",
      "rf-goal-tools",
    ]);

    // Name, phase and tally, and the switch.
    const title = screen.getByText("API latency").parentElement;
    expect(title?.matches(`${PANEL} .rf-goal-title`)).toBe(true);
    expect(title?.contains(screen.getByText("Underway"))).toBe(true);
    expect(title?.contains(screen.getByText("0 working · 0 done"))).toBe(true);
    expect(screen.getByRole("group", { name: "Goal view" }).parentElement).toBe(bar);
    // A question waiting in the chat marks its side of the switch, in crimson.
    const chat = screen.getByRole("button", { name: "Chat (waiting for you)" });
    expect(chat.querySelector(".rf-goal-you")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Workers" }).querySelector(".rf-goal-you"),
    ).toBeNull();
    expect(goalCss).toContain(".rf-goal-you {\n  color: var(--rf-accent);\n}");

    // Pause and settings together, the workers' model apart.
    const actions = screen.getByRole("button", {
      name: "Not running. Carry the goal on",
    }).parentElement;
    expect(actions?.className).toBe("rf-goal-acts");
    expect(screen.getByRole("button", { name: "Goal settings" }).parentElement).toBe(actions);
    const select = screen.getByLabelText("Workers' model");
    expect(select.matches(`${PANEL} .rf-goal-select > select`)).toBe(true);
    const model = select.closest(".rf-goal-model");
    expect(model?.contains(screen.getByText("Workers' model"))).toBe(true);
    expect([actions?.parentElement, model?.parentElement]).toEqual([
      bar.lastElementChild,
      bar.lastElementChild,
    ]);

    // A line that can't hold them all starts the controls on a second.
    expect(goalCss).toContain(".rf-goal-bar {\n  display: flex;\n  flex-wrap: wrap;");
  });

  it("is flat: no glass, blur, gradient, amber, capitals or mono, and still for less motion", () => {
    const own = goalCss.slice(0, goalCss.indexOf("/* ── The edit window."));
    expect(own.length).toBeGreaterThan(2000);
    expect(own).not.toMatch(/blur\(|gradient\(|var\(--(warning|rf-warn|mono)\)|uppercase/);
    expect(own).toMatch(/prefers-reduced-motion: reduce\) \{\s+\.rf-goal-mark[^}]+animation: none/);
    // Only a hover is the desktop's alone.
    for (const [selector] of goalCss.matchAll(/^html:not\(\.platform-ios\)[^{]*/gm))
      expect(selector).toContain(":hover");
  });

  it("says over the chat how the goal stands when it isn't at work", () => {
    const { rerender } = render(
      <GoalPanel {...base} view="chat" goal={{ ...GOAL, paused: true }} />,
    );
    expect(screen.getByText("Paused")).toBeTruthy();
    rerender(<GoalPanel {...base} view="chat" goal={GOAL} needsAnswer />);
    expect(screen.getByText("Waiting for you").className).toBe("rf-goal-you");
    rerender(<GoalPanel {...base} view="chat" goal={GOAL} running />);
    expect(screen.queryByText("Thinking")).toBeNull();
    expect(screen.getByText("Underway").className).toBe("rf-goal-phase");
  });

  it("says what the coordinator is doing and what it is waiting on in the column's own rows", () => {
    const items = [
      {
        kind: "ask",
        id: 3,
        prompt: { id: "ask-1", questions: [{ id: "q", kind: "confirm", question: "Ship it?" }] },
      },
    ] as unknown as Item[];
    render(
      <div className="app app-session">
        <GoalPanel {...base} goal={GOAL} items={items} needsAnswer />
      </div>,
    );
    const pill = screen.getByText("Waiting for you").closest('[role="status"]');
    expect(pill?.parentElement?.matches(`${PANEL} > .rf-goal-status`)).toBe(true);
    const ask = screen.getByText("Ship it?").closest('[role="status"]');
    expect(ask?.matches(`${PANEL} > .rf-goal-ask`)).toBe(true);
    expect(screen.getByRole("button", { name: "Answer in Chat" }).parentElement).toBe(ask);
    // Waiting on you is crimson, never amber.
    expect(goalCss).toContain(
      '.rf-goal-mark[data-tone="warning"]::before {\n  border-color: var(--rf-accent);\n  background: var(--rf-accent);\n}',
    );
  });

  it("opens the goal's settings as New goal's dialog", () => {
    render(<GoalPanel {...base} goal={{ ...GOAL, instructions: "" }} />);
    const button = screen.getByRole("button", { name: "Goal settings" });
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.hasAttribute("aria-expanded")).toBe(false);
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Goal settings" });
    expect(dialog.classList.contains("goal-form-modal")).toBe(true);
    const form = within(dialog).getByRole("form", { name: "Goal settings" });
    expect(form.classList.contains("goal-form")).toBe(true);
    expect(within(form).getByRole("button", { name: "Save" }).parentElement?.className).toBe(
      "goal-form-actions",
    );
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("GoalPanel on the iPhone", () => {
  it("keeps the bar to one row: the goal, its views and a ⋯ with Pause, settings and the model", () => {
    document.documentElement.classList.add("platform-ios");
    const onPauseChange = vi.fn();
    render(
      <div className="app app-session">
        <GoalPanel {...base} goal={GOAL} running onPauseChange={onPauseChange} />
      </div>,
    );
    const bar = screen.getByRole("group", { name: "Goal" });
    expect(bar.matches(`${PANEL} > .rf-goal-bar`)).toBe(true);
    expect([...bar.children].map((el) => el.className)).toEqual([
      "rf-goal-title",
      "rf-seg is-pill rf-goal-views",
      "kleio-menu-wrap",
    ]);
    // Closed, the row holds only its views and the ⋯.
    expect(screen.queryByRole("button", { name: "Pause the goal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Goal settings" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();

    const more = within(bar).getByRole("button", { name: "Goal actions" });
    expect(more.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(more);
    const menu = screen.getByRole("dialog", { name: "Goal actions" });
    expect(within(menu).getByRole("button", { name: "Pause the goal" })).toBeTruthy();
    const select = within(menu).getByLabelText("Workers' model");
    fireEvent.change(select, { target: { value: "" } });
    expect(base.onSelectWorkerModel).toHaveBeenCalledWith(null);

    fireEvent.click(within(menu).getByRole("button", { name: "Pause the goal" }));
    expect(onPauseChange).toHaveBeenCalledWith(true);

    fireEvent.click(within(bar).getByRole("button", { name: "Goal actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Goal settings" }));
    const dialog = screen.getByRole("dialog", { name: "Goal settings" });
    expect(dialog.classList.contains("goal-form-modal")).toBe(true);
    expect(
      within(dialog).getByRole("form", { name: "Goal settings" }).classList.contains("goal-form"),
    ).toBe(true);
    // The model is the ⋯'s, not a second copy in the dialog.
    expect(within(dialog).queryByLabelText("Workers' model")).toBeNull();
  });

  it("keeps the desktop's controls on the bar, with no ⋯", () => {
    render(
      <div className="app app-session">
        <GoalPanel {...base} goal={GOAL} running onPauseChange={vi.fn()} />
      </div>,
    );
    const bar = screen.getByRole("group", { name: "Goal" });
    expect([...bar.children].map((el) => el.className)).toEqual([
      "rf-goal-title",
      "rf-seg is-pill rf-goal-views",
      "rf-goal-tools",
    ]);
    expect(within(bar).queryByRole("button", { name: "Goal actions" })).toBeNull();
    expect(within(bar).getByRole("button", { name: "Pause the goal" })).toBeTruthy();
    expect(within(bar).getByLabelText("Workers' model")).toBeTruthy();
  });

  it("hands the finish to the Workers' scroll and draws no card over it", async () => {
    document.documentElement.classList.add("platform-ios");
    vi.useFakeTimers();
    try {
      const runs = [
        {
          goalId: GOAL.id,
          startedAt: 1000,
          endedAt: 5000,
          fromItemId: 7,
          turns: 4,
          outputTokens: 900,
          outcome: "done" as const,
        },
      ];
      const onFinish = vi.fn();
      const props = { ...base, goal: GOAL, runs, onFinish };
      const { rerender } = render(<GoalPanel {...props} running />);
      rerender(<GoalPanel {...props} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(onFinish).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "done" }));
      expect(screen.queryByRole("status", { name: "Job done" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
