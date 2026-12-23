// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentsAt, MOCK_RUN, RESUMED_AGENTS, STATE_AGENTS } from "../../../olympus/fixtures";
import type { SubAgentLine } from "../../../SubAgentFeed";
import { Helpers, helpersWords } from "./Helpers";

vi.mock("../../../olympus/LaneMount", () => ({
  LaneMount: () => <div data-testid="stage" />,
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(12_000);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const { running, done, error: failed } = STATE_AGENTS;
const group = (
  agents: SubAgentLine[],
  aborted?: boolean,
): React.ComponentProps<typeof Helpers> => ({
  item: { kind: "subagent_group", id: 9, agents, aborted },
});
const live = group(agentsAt(MOCK_RUN, 12_000));
const line = (): HTMLElement => screen.getByRole("button");

describe("how many helpers, and what became of them", () => {
  it.each([
    ["1 helper, at work", [running], false],
    ["2 helpers, at work", [running, running], false],
    ["2 helpers, 1 finished", [running, done], false],
    ["1 helper, finished", [done], false],
    ["2 helpers, all finished", [done, done], false],
    ["2 helpers, 1 finished, 1 failed", [done, failed], false],
    ["2 helpers, at work, 1 failed", [running, failed], false],
    ["2 helpers, 1 finished, 1 stopped", [running, done], true],
  ] as const)("%s", (words, agents, aborted) => {
    expect(helpersWords({ agents: [...agents], aborted })).toBe(words);
  });
});

describe("the helpers' line", () => {
  it("is nothing without helpers", () => {
    const { container } = render(<Helpers {...group([])} />);
    expect(container.innerHTML).toBe("");
  });

  it("shows up to six faces, lit while at work, and is named by its words", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      ...(i === 0 ? done : running),
      toolCallId: `h${i}`,
    }));
    const { container } = render(<Helpers {...group(many)} />);
    const faces = [...container.querySelectorAll(".rf-heads img")];
    expect(faces).toHaveLength(6);
    expect(faces.map((face) => face.className === "is-on")).toEqual([
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(screen.getByRole("button", { name: "8 helpers, 1 finished" })).toBeTruthy();
  });

  it("opens to the stage and a row each, and takes the stage down once shut", () => {
    const { container } = render(<Helpers {...live} />);
    expect(line().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("stage")).toBeNull();
    fireEvent.click(line());
    expect(screen.getByTestId("stage")).toBeTruthy();
    expect(container.querySelectorAll("li.oly-row")).toHaveLength(live.item.agents.length);
    fireEvent.click(line());
    expect(screen.getByTestId("stage")).toBeTruthy();
    act(() => vi.advanceTimersByTime(300));
    expect(screen.queryByTestId("stage")).toBeNull();
  });

  it("keeps the stage when opened again before it has shut", () => {
    render(<Helpers {...live} />);
    fireEvent.click(line());
    fireEvent.click(line());
    act(() => vi.advanceTimersByTime(100));
    fireEvent.click(line());
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByTestId("stage")).toBeTruthy();
  });

  it("remembers being open for the next ones at work", () => {
    const first = render(<Helpers {...live} />);
    fireEvent.click(line());
    first.unmount();
    const second = render(<Helpers {...live} />);
    expect(line().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(line());
    second.unmount();
    render(<Helpers {...live} />);
    expect(line().getAttribute("aria-expanded")).toBe("false");
  });

  it("starts an old chat's helpers shut, with rows and no stage, and remembers nothing", () => {
    localStorage.setItem("kleio-helpers-open", "1");
    const { container } = render(<Helpers {...group([...RESUMED_AGENTS])} />);
    expect(line().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(line());
    expect(screen.queryByTestId("stage")).toBeNull();
    expect(container.querySelectorAll("li.oly-row")).toHaveLength(RESUMED_AGENTS.length);
    fireEvent.click(line());
    expect(localStorage.getItem("kleio-helpers-open")).toBe("1");
  });

  it("leaves no timer behind", () => {
    const { unmount } = render(<Helpers {...live} />);
    fireEvent.click(line());
    fireEvent.click(line());
    // jsdom's own timers for the storage event go first.
    act(() => vi.advanceTimersByTime(1));
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
