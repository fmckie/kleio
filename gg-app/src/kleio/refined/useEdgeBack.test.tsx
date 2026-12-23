// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEdgeBack } from "./useEdgeBack";

const back = vi.fn();
function Page(): React.ReactElement {
  const page = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // As the specialists' pages do it: the swipe presses the page's own Back.
  useEdgeBack(page, () => button.current?.click());
  return (
    <div ref={page} data-testid="page">
      <button ref={button} type="button" onClick={back}>
        Back
      </button>
      <p>Words</p>
      <div role="dialog">A sheet</div>
      <div className="rf-job">A form</div>
    </div>
  );
}

/** A finger from `from` to `to`, one step at a time. jsdom has no PointerEvent. */
function drag(on: Element, from: number, to: number, end = "pointerup"): void {
  const point = (type: string, x: number): void => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 300 });
    Object.assign(event, { pointerId: 1, isPrimary: true });
    fireEvent(on, event);
  };
  point("pointerdown", from);
  point("pointermove", (from + to) / 2);
  point("pointermove", to);
  // Slow, so only the distance counts.
  vi.advanceTimersByTime(2000);
  point(end, to);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.classList.add("platform-ios");
});
afterEach(() => {
  cleanup();
  back.mockReset();
  vi.useRealTimers();
  document.documentElement.classList.remove("platform-ios");
});

describe("swiping back on the iPhone", () => {
  it("goes back from the left edge, and leaves the page in place", () => {
    render(<Page />);
    drag(screen.getByText("Words"), 8, 200);
    expect(back).toHaveBeenCalledOnce();
    expect(screen.getByTestId("page").style.translate).toBe("");
  });

  it("stays for a short pull, one from the middle, and one the browser took over", () => {
    render(<Page />);
    drag(screen.getByText("Words"), 8, 60);
    drag(screen.getByText("Words"), 150, 350);
    drag(screen.getByText("Words"), 8, 200, "pointercancel");
    expect(back).not.toHaveBeenCalled();
    expect(screen.getByTestId("page").style.translate).toBe("");
  });

  it("leaves a sheet and a form alone", () => {
    render(<Page />);
    drag(screen.getByText("A sheet"), 8, 200);
    drag(screen.getByText("A form"), 8, 200);
    expect(back).not.toHaveBeenCalled();
  });

  it("does nothing on the Mac", () => {
    document.documentElement.classList.remove("platform-ios");
    render(<Page />);
    drag(screen.getByText("Words"), 8, 200);
    expect(back).not.toHaveBeenCalled();
  });
});
