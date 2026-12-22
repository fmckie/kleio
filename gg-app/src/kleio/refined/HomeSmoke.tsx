// The smoke behind Home, warmest behind the plate being pointed at. It stops in a
// window that isn't in use and under anything that covers Home, and stays still for
// people who ask for less motion.

import { useEffect, useRef, type RefObject } from "react";
import { useWindowFocused } from "../../useWindowFocused";
import { pageZoom } from "../flip";
import { Stage } from "../welcome/art";
import { prefersStill } from "./rise";
import { smokeOn } from "./smoke";

/** Screen pixels to one art pixel. */
const SCALE = 3;
/** It drifts slowly, so few frames do; the glow under a pointer asks for more. */
const DRIFT_MS = 160;
const GLOW_MS = 45;
/** Where it starts: already curled. */
const START = 14;

export interface HomeSmokeProps {
  paused: boolean;
  /** The plate being pointed at. */
  lit: RefObject<HTMLElement | null>;
}

export default function HomeSmoke({ paused, lit }: HomeSmokeProps): React.ReactElement {
  const ref = useRef<HTMLCanvasElement>(null);
  const seconds = useRef(START);
  const focused = useWindowFocused();
  const moving = focused && !paused;

  useEffect(() => {
    const canvas = ref.current;
    const home = canvas?.parentElement;
    if (!canvas || !home) return;
    const still = prefersStill();
    const glow = { x: 0, y: 0, heat: 0 };
    let paint: ReturnType<typeof smokeOn> | null = null;
    let timer = 0;
    let last = performance.now();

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
      if (!w || !h || !spots.length) return;
      const x = Math.min(...spots.map((s) => s.x));
      const y = Math.min(...spots.map((s) => s.y));
      const stage = Stage.on(canvas, w, h);
      paint = stage
        ? smokeOn(stage, {
            x,
            y,
            width: Math.max(...spots.map((s) => s.x + s.width)) - x,
            height: Math.max(...spots.map((s) => s.y + s.height)) - y,
          })
        : null;
      paint?.(seconds.current, glow);
    };
    const tick = (): void => {
      const now = performance.now();
      const plate = lit.current;
      if (plate) {
        const at = spot(plate);
        glow.x = at.x + at.width / 2;
        glow.y = at.y + at.height / 2;
      }
      glow.heat += ((plate ? 1 : 0) - glow.heat) * 0.16;
      seconds.current += Math.min(now - last, DRIFT_MS * 2) / 1000;
      last = now;
      paint?.(seconds.current, glow);
      timer = window.setTimeout(tick, plate || glow.heat > 0.02 ? GLOW_MS : DRIFT_MS);
    };

    fit();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watch?.observe(home);
    // A plate lights up at once, not at the next slow frame.
    const wake = (): void => {
      if (glow.heat > 0.02) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, GLOW_MS);
    };
    if (paint && moving && !still) {
      tick();
      home.addEventListener("pointerover", wake);
    }
    return () => {
      window.clearTimeout(timer);
      watch?.disconnect();
      home.removeEventListener("pointerover", wake);
    };
  }, [moving, lit]);

  return <canvas ref={ref} className="rf-smoke" aria-hidden="true" />;
}
