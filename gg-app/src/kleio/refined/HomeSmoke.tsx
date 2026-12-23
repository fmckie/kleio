// The smoke behind Home, warmest behind the plate being pointed at. It stops in a
// window that isn't in use and under anything that covers Home, and stays still for
// people who ask for less motion.

import { useEffect, useRef, type RefObject } from "react";
import { isPhone } from "../../platform";
import { useWindowFocused } from "../../useWindowFocused";
import { pageZoom } from "../flip";
import { Stage } from "../welcome/art";
import { prefersStill } from "./rise";
import { smokeOn } from "./smoke";
import { createSmokeGl, type Smoke } from "./smokeGl";

/** Screen pixels to one art pixel. */
const SCALE = 3;
/** About 30 pictures a second. Fewer, and every step is a jump the eye catches. */
const FRAME_MS = 31;
/** The iPhone is held close, and its picture is small: it draws every one it can show. */
const PHONE_FRAME_MS = 15;
/** Without a GPU each picture costs the app itself, so there are fewer. */
const FLAT_FRAME_MS = 64;
/** Lost this often, the GPU is not asked again. */
const GPU_TRIES = 3;
/** Where it starts: already curled. */
const START = 14;

export interface HomeSmokeProps {
  paused: boolean;
  /** The plate being pointed at. */
  lit: RefObject<HTMLElement | null>;
}

function createFlat(canvas: HTMLCanvasElement): Smoke {
  let paint: ReturnType<typeof smokeOn> | null = null;
  return {
    size(w, h, calm) {
      const stage = Stage.on(canvas, w, h);
      paint = stage ? smokeOn(stage, calm) : null;
    },
    paint: (t, glow) => paint?.(t, glow),
    dispose: () => {},
  };
}

/** Draws in `host`, as big as `home`. Stands still until told to move. */
function light(
  host: HTMLElement,
  home: HTMLElement,
  lit: HomeSmokeProps["lit"],
): { move: (moving: boolean) => void; stop: () => void } {
  const glow = { x: 0, y: 0, heat: 0 };
  let seconds = START;
  let canvas = document.createElement("canvas");
  let smoke = createFlat(canvas);
  let gap = FLAT_FRAME_MS;
  let tries = 0;
  let drawn = false;
  let raf = 0;
  let last = 0;

  /** Where something is on the canvas, in art pixels. */
  const spot = (el: Element): { x: number; y: number; width: number; height: number } => {
    const per = pageZoom() * SCALE;
    const box = el.getBoundingClientRect();
    const page = home.getBoundingClientRect();
    return {
      x: (box.left - page.left) / per,
      y: (box.top - page.top) / per,
      width: box.width / per,
      height: box.height / per,
    };
  };
  const fit = (): void => {
    const w = Math.ceil(home.clientWidth / SCALE);
    const h = Math.ceil(home.clientHeight / SCALE);
    const spots = [...home.querySelectorAll("[data-calm]")].map(spot);
    drawn = Boolean(w && h && spots.length);
    if (!drawn) return;
    const x = Math.min(...spots.map((s) => s.x));
    const y = Math.min(...spots.map((s) => s.y));
    smoke.size(w, h, {
      x,
      y,
      width: Math.max(...spots.map((s) => s.x + s.width)) - x,
      height: Math.max(...spots.map((s) => s.y + s.height)) - y,
    });
    // Whole art pixels, a little past the edge: squeezed to fit, some would come out thinner.
    canvas.style.width = `${w * SCALE}px`;
    canvas.style.height = `${h * SCALE}px`;
    smoke.paint(seconds, glow);
  };
  const letGo = (): void => {
    canvas.removeEventListener("webglcontextlost", begin);
    smoke.dispose();
    canvas.remove();
  };
  /** Starts on a canvas of its own: one that has lost its GPU can't be used again. */
  function begin(): void {
    letGo();
    canvas = document.createElement("canvas");
    try {
      if (tries++ >= GPU_TRIES) throw new Error("the GPU keeps going away");
      smoke = createSmokeGl(canvas);
      gap = isPhone() ? PHONE_FRAME_MS : FRAME_MS;
      canvas.addEventListener("webglcontextlost", begin);
    } catch {
      canvas = document.createElement("canvas");
      smoke = createFlat(canvas);
      gap = FLAT_FRAME_MS;
    }
    host.append(canvas);
    fit();
  }
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    const passed = Math.min(now - last, 100);
    if (passed < gap || !drawn) return;
    last = now;
    const plate = lit.current;
    if (plate) {
      const at = spot(plate);
      glow.x = at.x + at.width / 2;
      glow.y = at.y + at.height / 2;
    }
    glow.heat += ((plate ? 1 : 0) - glow.heat) * (1 - Math.exp(-passed / 260));
    seconds += passed / 1000;
    smoke.paint(seconds, glow);
  };

  begin();
  const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
  watch?.observe(home);
  return {
    move(moving) {
      cancelAnimationFrame(raf);
      if (!moving) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    },
    stop() {
      cancelAnimationFrame(raf);
      watch?.disconnect();
      letGo();
    },
  };
}

export default function HomeSmoke({ paused, lit }: HomeSmokeProps): React.ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const smoke = useRef<ReturnType<typeof light> | null>(null);
  const moving = useWindowFocused() && !paused;

  useEffect(() => {
    const host = ref.current;
    const home = host?.parentElement;
    if (!host || !home) return;
    const made = light(host, home, lit);
    smoke.current = made;
    return () => {
      smoke.current = null;
      made.stop();
    };
  }, [lit]);
  useEffect(() => smoke.current?.move(moving && !prefersStill()), [moving, lit]);

  return <div ref={ref} className="rf-smoke" aria-hidden="true" />;
}
