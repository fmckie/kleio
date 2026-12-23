// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { VoiceOrb, type OrbLevels, type OrbMood } from "./VoiceOrb";
import { RESTORE_MS } from "./wreath/engine";

const levels = vi.fn((): OrbLevels => ({ out: 0.5, in: 0.5 }));

/** A GPU that says yes to everything, and counts what is made, freed and drawn. */
function fakeGl(): { gl: object; count: Record<"made" | "freed" | "drawn" | "gone", number> } {
  const count = { made: 0, freed: 0, drawn: 0, gone: 0 };
  const gl = new Proxy(
    {},
    {
      get: (_, name: string) => {
        if (/^[A-Z]/.test(name)) return 1;
        if (name === "getExtension") return () => ({ loseContext: () => count.gone++ });
        return () => {
          if (name.startsWith("create")) count.made++;
          if (name.startsWith("delete")) count.freed++;
          if (name.startsWith("draw")) count.drawn++;
          return name.startsWith("get") ? 1 : {};
        };
      },
    },
  );
  return { gl, count };
}

let webgl: ReturnType<typeof fakeGl> | null;
let queue: Map<number, FrameRequestCallback>;
let now: number;

function frames(many: number): void {
  for (let i = 0; i < many; i++) {
    const due = [...queue.values()];
    queue.clear();
    now += 1000 / 60;
    for (const run of due) run(now);
  }
}
const orb = (mood: OrbMood, reducedMotion = false): React.ReactElement => (
  <VoiceOrb className="its-box" mood={mood} levels={levels} reducedMotion={reducedMotion} />
);
const canvas = (): HTMLCanvasElement | null => document.querySelector("canvas");
const plain = (): SVGElement | null => document.querySelector("svg.rf-wreath-plain");

beforeEach(() => {
  webgl = fakeGl();
  queue = new Map();
  now = 0;
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    queue.set(++id, run);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (which: number) => queue.delete(which));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(381);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
    kind === "webgl2"
      ? (webgl?.gl ?? null)
      : {
          drawImage: () => {},
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
        }) as unknown as HTMLCanvasElement["getContext"]);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  levels.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("VoiceOrb", () => {
  it("draws the wreath in its box, hidden from screen readers, and hears the voices", () => {
    const { container } = render(orb("listening"));
    expect(container.querySelector(".its-box")?.getAttribute("aria-hidden")).toBe("true");
    frames(10);
    expect(canvas()).not.toBeNull();
    expect(plain()).toBeNull();
    expect(webgl?.count.drawn).toBeGreaterThan(0);
    expect(levels).toHaveBeenCalledTimes(10);
  });

  it("draws one still picture a mood when motion is turned off", () => {
    const { rerender } = render(orb("listening", true));
    frames(3);
    expect(queue.size).toBe(0);
    const drawn = webgl?.count.drawn ?? 0;
    expect(drawn).toBeGreaterThan(0);
    rerender(orb("speaking", true));
    frames(3);
    expect(webgl?.count.drawn).toBe(drawn * 2);
    expect(queue.size).toBe(0);
    expect(levels).not.toHaveBeenCalled();
  });

  it("stops while the page is hidden and goes on when it is back", () => {
    render(orb("listening"));
    frames(2);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    frames(2);
    expect(queue.size).toBe(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(queue.size).toBe(1);
  });

  it("frees everything it made on leaving", () => {
    const { unmount } = render(orb("speaking"));
    frames(5);
    unmount();
    expect(webgl?.count.made).toBeGreaterThan(0);
    expect(webgl?.count.freed).toBe(webgl?.count.made);
    expect(webgl?.count.gone).toBe(1);
    expect(queue.size).toBe(0);
    expect(canvas()).toBeNull();
  });

  it("draws the plain wreath, in every mood, where WebGL isn't there", () => {
    webgl = null;
    const { rerender } = render(orb("listening"));
    for (const mood of ["listening", "thinking", "speaking", "muted", "ended"] as const) {
      rerender(orb(mood));
      expect(plain()?.getAttribute("data-mood")).toBe(mood);
    }
    expect(plain()?.querySelectorAll("path")).toHaveLength(96);
    expect(canvas()).toBeNull();
    expect(document.querySelector("img.rf-wreath-mark")).not.toBeNull();
    expect(queue.size).toBe(0);
  });

  it("turns plain when a lost GPU stays lost, and not before", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(orb("listening"));
    frames(2);
    act(() => void canvas()?.dispatchEvent(new Event("webglcontextlost", { cancelable: true })));
    act(() => void vi.advanceTimersByTime(RESTORE_MS - 1));
    expect(plain()).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(plain()).not.toBeNull();
    expect(canvas()).toBeNull();
  });
});
