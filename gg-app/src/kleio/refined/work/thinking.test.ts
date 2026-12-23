// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cycleThinking } from "../../../agent";
import {
  applyThinkingLevel,
  thinkingAt,
  thinkingChoices,
  thinkingLabel,
  useThinkingLevel,
} from "./thinking";

vi.mock("../../../agent", () => ({ cycleThinking: vi.fn() }));
const cycleMock = vi.mocked(cycleThinking);

const cycleFrom = (order: (string | null)[], start: string | null) => {
  let at = order.indexOf(start);
  return async () => {
    at = (at + 1) % order.length;
    return { thinkingLevel: order[at]!, supportedThinkingLevels: [] };
  };
};

beforeEach(() => cycleMock.mockReset());

describe("thinkingChoices", () => {
  it("offers only the levels this model has, lowest first", () => {
    expect(thinkingChoices(["max", "low", "xhigh", "ultra"]).map((c) => c.label)).toEqual([
      "Off",
      "Low",
      "X-High",
      "Max",
      "Ultra",
    ]);
    expect(thinkingChoices([])).toEqual([]);
  });

  it("leaves Off out for a model that must think", () => {
    expect(thinkingChoices(["low", "high", "max"], true).map((c) => c.level)).toEqual([
      "low",
      "high",
      "max",
    ]);
  });
});

it.each([
  [null, 0, "Off"],
  [undefined, 0, "Off"],
  ["low", 1, "Low"],
  ["medium", 2, "Medium"],
  ["high", 3, "High"],
  ["xhigh", 4, "X-High"],
  ["max", 5, "Max"],
  ["ultra", 6, "Ultra"],
  ["brand-new", 0, "brand-new"],
])("puts %s at %i and calls it %s", (level, at, label) => {
  expect(thinkingAt(level)).toBe(at);
  expect(thinkingLabel(level)).toBe(label);
});

describe("applyThinkingLevel", () => {
  it("steps the app's cycle until the level is reached", async () => {
    const cycle = vi.fn(cycleFrom(["low", "medium", "high", null], "low"));
    expect(await applyThinkingLevel("high", "low", cycle)).toBe(true);
    expect(cycle).toHaveBeenCalledTimes(2);
    expect(await applyThinkingLevel("high", "high", cycle)).toBe(true);
    expect(cycle).toHaveBeenCalledTimes(2);
  });

  it("stops back where it started when the cycle never reaches the level", async () => {
    const cycle = vi.fn(cycleFrom(["high", null], "high"));
    expect(await applyThinkingLevel("low", "high", cycle)).toBe(false);
    expect(cycle).toHaveBeenCalledTimes(2);
  });

  it("stops when the app refuses the change", async () => {
    const cycle = vi.fn(async () => null);
    expect(await applyThinkingLevel("high", "low", cycle)).toBe(false);
    expect(cycle).toHaveBeenCalledTimes(1);
  });
});

describe("useThinkingLevel", () => {
  const hook = (saved: string | null) => {
    const onSet = vi.fn();
    const onFail = vi.fn();
    const view = renderHook(({ level }) => useThinkingLevel(level, { onSet, onFail }), {
      initialProps: { level: saved },
    });
    return { ...view, onSet, onFail };
  };

  it("shows the level asked for straight away, and saves it once it lands", async () => {
    cycleMock.mockImplementation(cycleFrom(["low", "medium", "high", null], "low"));
    const { result, onSet, onFail, rerender } = hook("low");
    act(() => result.current[1]("high"));
    expect(result.current[0]).toBe("high");
    expect(onSet).not.toHaveBeenCalled();
    await waitFor(() => expect(onSet).toHaveBeenCalledWith("high"));
    rerender({ level: "high" });
    expect(result.current[0]).toBe("high");
    expect(onFail).not.toHaveBeenCalled();
  });

  it("goes back to the saved level and says so when the app refuses", async () => {
    cycleMock.mockResolvedValue(null);
    const { result, onSet, onFail } = hook("low");
    act(() => result.current[1]("high"));
    await waitFor(() => expect(onFail).toHaveBeenCalledOnce());
    await waitFor(() => expect(result.current[0]).toBe("low"));
    expect(onSet).not.toHaveBeenCalled();
  });

  it("lands on the last of two quick changes", async () => {
    cycleMock.mockImplementation(cycleFrom(["low", "medium", "high", null], "low"));
    const { result, onSet, onFail } = hook("low");
    act(() => {
      result.current[1]("medium");
      result.current[1](null);
    });
    expect(result.current[0]).toBeNull();
    await waitFor(() => expect(onSet).toHaveBeenLastCalledWith(null));
    expect(cycleMock).toHaveBeenCalledTimes(3);
    expect(onFail).not.toHaveBeenCalled();
  });
});
