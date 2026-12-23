import { describe, expect, it } from "vitest";
import type { Item } from "../../../transcript-item";
import { tookWords, turnsOf } from "./turns";

const you = (id: number, queued = false): Item => ({ kind: "user", id, text: "Hi", queued });
const says = (id: number): Item => ({ kind: "assistant", id, text: "Hello" });
const helper = (id: number): Item => ({ kind: "ken", id, text: "A thought" });
const notice = (id: number): Item => ({ kind: "info", id, text: "Out of plan mode." });

describe("whose name goes above which row", () => {
  it("names a speaker once, above the first thing they say in a turn", () => {
    const { names, last, kleio } = turnsOf([you(1), says(2), says(3), you(4), says(5)]);
    expect([...names]).toEqual([
      [2, "kleio"],
      [5, "kleio"],
    ]);
    expect(last).toBe("kleio");
    expect(kleio).toBe(5);
  });

  it("names each again as they take turns", () => {
    const { names, last, kleio } = turnsOf([you(1), says(2), helper(3), says(4), helper(5)]);
    expect([...names]).toEqual([
      [2, "kleio"],
      [3, "helper"],
      [4, "kleio"],
      [5, "helper"],
    ]);
    expect(last).toBe("helper");
    expect(kleio).toBe(4);
  });

  it("gives the app's own notices no name, and lets them interrupt nobody", () => {
    const { names } = turnsOf([you(1), notice(2), says(3), notice(4), says(5)]);
    expect([...names]).toEqual([[3, "kleio"]]);
  });

  it("starts a new turn at your message, but not at one still waiting", () => {
    expect(turnsOf([you(1), says(2), you(3)])).toMatchObject({ last: null, kleio: null });
    expect(turnsOf([you(1), says(2), you(3, true)])).toMatchObject({ last: "kleio", kleio: 2 });
  });

  it("has nobody in an empty chat", () => {
    expect(turnsOf([])).toEqual({ names: new Map(), last: null, kleio: null });
  });
});

describe("how long a turn took", () => {
  it.each([
    [0, "1 sec"],
    [42_000, "42 sec"],
    [59_600, "1 min"],
    [6 * 60_000, "6 min"],
    [60 * 60_000, "1 hr"],
    [65 * 60_000, "1 hr 5 min"],
  ])("%i ms is %s", (ms, words) => {
    expect(tookWords(ms)).toBe(words);
  });
});
