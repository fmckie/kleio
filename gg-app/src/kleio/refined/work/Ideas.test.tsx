// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOTION_STARTERS } from "../../../motion-starters";
import { WELCOMES } from "../../welcome/content";
import { Ideas } from "./Ideas";

afterEach(cleanup);

/** Presses the idea inside a form, which must never be sent by it. */
function pick(kind: React.ComponentProps<typeof Ideas>["kind"], index: number) {
  const onPick = vi.fn();
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <Ideas kind={kind} onPick={onPick} />
    </form>,
  );
  const name = kind === "motion" ? "Video ideas to start from" : "Ideas to start from";
  expect(screen.getByRole("list", { name })).toBeDefined();
  const buttons = screen.getAllByRole("button");
  expect(onPick).not.toHaveBeenCalled();
  fireEvent.click(buttons[index]!);
  expect(onPick).toHaveBeenCalledOnce();
  expect(onSubmit).not.toHaveBeenCalled();
  return { buttons, button: buttons[index]!, words: onPick.mock.calls[0]?.[0] as string };
}

describe("Motion's starting points", () => {
  it("are plain, one-line from-scratch video ideas the user finishes in their own words", () => {
    // One idea per job skill; jobs without a job skill get none.
    expect(MOTION_STARTERS.map(({ label }) => label)).toEqual([
      "Make a product launch",
      "Make an app walkthrough",
      "Make a website video",
      "Make a before and after",
      "Make a developer tool video",
      "Make one like my example",
    ]);
    for (const { label, prompt, hint } of MOTION_STARTERS) {
      // Motion designs videos from scratch: every idea starts a new video, none edits one.
      expect(label).toMatch(/^Make /);
      expect(label).not.toMatch(/edit|logo reveal/i);
      // The agent owns design, quality and workflow; the idea only states the job.
      expect(prompt.length).toBeLessThan(60);
      expect(prompt).toMatch(/: $/);
      expect(prompt).not.toMatch(
        /skill|recipe|template|choreograph|render|mixkit|launch kit|30-second|new art direction/i,
      );
      // One everyday line on what the job is for, with no craft or tool terms.
      expect(hint.length).toBeGreaterThan(10);
      expect(hint.length).toBeLessThan(70);
      expect(hint).not.toMatch(/\n|skill|template|render|fps|easing|CTA|LUFS/i);
    }
  });

  it.each(MOTION_STARTERS.map((starter, i) => ({ ...starter, i })))(
    "$label fills the message box without sending, its hint in sight",
    ({ label, hint, prompt, i }) => {
      const { buttons, button, words } = pick("motion", i);
      expect(buttons).toHaveLength(MOTION_STARTERS.length);
      expect(button.textContent).toBe(`${label}${hint}`);
      expect(button.querySelector("small")?.textContent).toBe(hint);
      expect(words).toBe(prompt);
    },
  );
});

describe.each(["chat", "code"] as const)("the ideas in %s", (kind) => {
  it.each(WELCOMES[kind].examples.map(({ say }, i) => ({ say, i })))(
    "fill the message box with “$say” without sending",
    ({ say, i }) => {
      const { buttons, button, words } = pick(kind, i);
      expect(buttons).toHaveLength(WELCOMES[kind].examples.length);
      expect(button.textContent).toBe(say);
      expect(button.querySelector("canvas")?.getAttribute("aria-hidden")).toBe("true");
      expect(words).toBe(say);
    },
  );
});
