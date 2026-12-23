// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomeSmoke from "./HomeSmoke";

const gpu = vi.hoisted(() => ({ works: true, painted: [] as number[], freed: 0 }));
vi.mock("./smokeGl", () => ({
  createSmokeGl: () => {
    if (!gpu.works) throw new Error("WebGL2 unavailable");
    return {
      size: () => {},
      paint: (t: number) => gpu.painted.push(t),
      dispose: () => gpu.freed++,
    };
  },
}));

const lit = createRef<HTMLElement>();
const Home = ({ paused = false }: { paused?: boolean }): React.ReactElement => (
  <div>
    <HomeSmoke paused={paused} lit={lit} />
    <div data-calm="" />
  </div>
);
const canvases = (): HTMLCanvasElement[] => [...document.querySelectorAll("canvas")];
/** What was drawn over a second, as moments in the smoke's own time. */
const inASecond = (): number[] => {
  gpu.painted.length = 0;
  vi.advanceTimersByTime(1000);
  return gpu.painted;
};

describe("Home's smoke on the page", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout"],
    });
    Object.assign(gpu, { works: true, freed: 0 });
    gpu.painted.length = 0;
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });
  afterEach(() => {
    cleanup();
    document.documentElement.className = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("moves in steps too small to see as jumps", () => {
    render(<Home />);
    const drawn = inASecond();
    expect(drawn.length).toBeGreaterThan(18);
    const steps = drawn.slice(1).map((t, i) => t - (drawn[i] ?? 0));
    expect(Math.max(...steps)).toBeLessThan(0.06);
  });

  it("moves in smaller steps still on the iPhone, without waiting for focus", () => {
    document.documentElement.className = "platform-ios";
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    render(<Home />);
    expect(inASecond().length).toBeGreaterThan(50);
  });

  it("keeps every art pixel the same size, whatever the window's", () => {
    render(<Home />);
    expect(canvases()[0]?.style.width).toBe("1002px");
    expect(canvases()[0]?.style.height).toBe("702px");
  });

  it("waits where it was while covered or in a window not in use", () => {
    const { rerender } = render(<Home />);
    const before = inASecond().slice(-1)[0] ?? 0;
    rerender(<Home paused />);
    expect(inASecond()).toEqual([]);
    rerender(<Home />);
    const after = inASecond()[0] ?? 0;
    expect(after).toBeGreaterThan(before);
    expect(after).toBeLessThan(before + 0.06);
    expect(canvases()).toHaveLength(1);
    expect(gpu.freed).toBe(0);
  });

  it("is one still picture for people who ask for less motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<Home />);
    expect(gpu.painted).toHaveLength(1);
    expect(inASecond()).toEqual([]);
  });

  it("starts again on a new canvas when the GPU goes away, and in the end does without", () => {
    render(<Home />);
    const first = canvases()[0];
    first?.dispatchEvent(new Event("webglcontextlost"));
    expect(canvases()).toHaveLength(1);
    expect(canvases()[0]).not.toBe(first);
    expect(inASecond().length).toBeGreaterThan(18);
    for (let n = 0; n < 5; n++) canvases()[0]?.dispatchEvent(new Event("webglcontextlost"));
    expect(canvases()).toHaveLength(1);
    expect(inASecond()).toEqual([]);
  });

  it("still paints where there is no GPU, and lets go of what it had when it leaves", () => {
    gpu.works = false;
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    render(<Home />);
    expect(canvases()).toHaveLength(1);
    expect(context).toHaveBeenCalledWith("2d");
    cleanup();
    gpu.works = true;
    render(<Home />).unmount();
    expect(gpu.freed).toBe(1);
  });
});
