// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { LiveToolEntry } from "../../../live-tools";
import { INITIAL_ACTIVITY, type TaskActivity } from "../../../task-activity";
import type { Item } from "../../../transcript-item";
import { useStory } from "./useStory";

afterEach(cleanup);

const you = (id: number, queued = false): Item => ({ kind: "user", id, text: "Hi", queued });
const says = (id: number): Item => ({ kind: "assistant", id, text: "Hello" });
const helper = (id: number): Item => ({ kind: "ken", id, text: "A thought" });
const read = (id: string): LiveToolEntry => ({
  toolCallId: id,
  name: "read",
  args: { file_path: "src/a.ts" },
  status: "done",
  result: "one line",
});
const at = (patch: Partial<TaskActivity>): TaskActivity => ({ ...INITIAL_ACTIVITY, ...patch });

type Seen = Parameters<typeof useStory>[0];
const working: Seen = {
  items: [you(1), says(2)],
  activity: at({ phase: "working", startedAt: 1000 }),
  running: true,
  feed: [],
  model: "Opus 5",
};
const tell = (first: Partial<Seen> = {}) =>
  renderHook((props: Seen) => useStory(props), { initialProps: { ...working, ...first } });

describe("the note beside a name", () => {
  it("says Kleio is working, then how long it took", () => {
    const { result, rerender } = tell();
    expect(result.current.note(2, "kleio")).toBe("Opus 5, working");
    rerender({
      ...working,
      running: false,
      activity: at({ phase: "done", startedAt: 1000, endedAt: 43_000 }),
    });
    expect(result.current.note(2, "kleio")).toBe("Opus 5, 42 sec");
  });

  it.each([
    ["Changes saved", "Opus 5, 42 sec, changes saved", "Changes saved, 1.3k tokens written"],
    [
      "Background work started",
      "Opus 5, 42 sec, background work started",
      "Background work started, 1.3k tokens written",
    ],
    ["Findings ready", "Opus 5, 42 sec", "Findings ready, 1.3k tokens written"],
    ["Response ready", "Opus 5, 42 sec", "1.3k tokens written"],
  ])("keeps how it came out and what it wrote: %s", (label, words, more) => {
    const { result } = tell({
      running: false,
      activity: at({ phase: "done", label, startedAt: 1000, endedAt: 43_000, tokens: 1300 }),
    });
    expect(result.current.note(2, "kleio")).toBe(words);
    expect(result.current.more(2, "kleio")).toBe(more);
    expect(result.current.more(2, "helper")).toBeUndefined();
  });

  it("keeps an earlier turn's time while the next one runs", () => {
    const { result, rerender } = tell({
      running: false,
      activity: at({ phase: "done", startedAt: 1000, endedAt: 43_000 }),
    });
    rerender({
      ...working,
      items: [...working.items, you(3), says(4)],
      activity: at({ phase: "working", startedAt: 50_000 }),
    });
    expect(result.current.note(2, "kleio")).toBe("Opus 5, 42 sec");
    expect(result.current.note(4, "kleio")).toBe("Opus 5, working");
  });

  it("leaves out a model it doesn't know", () => {
    const { result } = tell({ model: "" });
    expect(result.current.note(2, "kleio")).toBe("working");
  });

  it("is never beside the Helper, nor says Kleio works while the Helper reviews", () => {
    const { result } = tell({
      items: [you(1), says(2), helper(3)],
      activity: at({ phase: "reviewing", startedAt: 1000 }),
    });
    expect(result.current.note(3, "helper")).toBeUndefined();
    expect(result.current.note(2, "kleio")).toBeUndefined();
  });

  it("claims no time for a turn it never saw", () => {
    const { result } = tell({ running: false, activity: INITIAL_ACTIVITY });
    expect(result.current.note(2, "kleio")).toBeUndefined();
  });
});

describe("the steps of a turn", () => {
  it("stay with the last thing said once the run's feed empties", () => {
    const { result, rerender } = tell({ feed: [read("a")] });
    expect(result.current.steps(2)).toBeUndefined();
    rerender({ ...working, feed: [read("a"), read("b")] });
    rerender({ ...working, running: false });
    expect(result.current.steps(2)?.map((step) => [step.id, step.state])).toEqual([
      ["a", "done"],
      ["b", "done"],
    ]);
  });

  it("go before a message still waiting its turn", () => {
    const items = [...working.items, you(3, true)];
    const { result, rerender } = tell({ items, feed: [read("a")] });
    rerender({ ...working, items });
    expect(result.current.steps(2)).toHaveLength(1);
    expect(result.current.steps(3)).toBeUndefined();
  });

  it("are kept turn by turn", () => {
    const { result, rerender } = tell({ feed: [read("a")] });
    rerender({ ...working });
    const items = [...working.items, you(3), says(4)];
    rerender({ ...working, items, feed: [read("b")] });
    rerender({ ...working, items });
    expect(result.current.steps(2)?.map((step) => step.id)).toEqual(["a"]);
    expect(result.current.steps(4)?.map((step) => step.id)).toEqual(["b"]);
  });

  it("go with the chat when it is emptied", () => {
    const { result, rerender } = tell({ feed: [read("a")] });
    rerender({ ...working, items: [] });
    expect(result.current.steps(2)).toBeUndefined();
  });
});
