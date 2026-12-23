// What moves the gods on: about 30 pictures a second while on screen, or one still one.

import { windowInUse } from "../../../useWindowFocused";
import { STILL } from "./gods";

const FRAME_MS = 31;

export interface Loop {
  /** Draw the present moment again: something about it changed. */
  again: () => void;
  stop: () => void;
}

export function play(el: Element, paint: (t: number) => void, still: boolean): Loop {
  const calm =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  let t = STILL;
  let last = 0;
  let raf = 0;
  let seen = typeof IntersectionObserver === "undefined";

  const tick = (now: number): void => {
    raf = requestAnimationFrame(tick);
    const passed = now - last;
    if (passed < FRAME_MS) return;
    last = now;
    // As the welcome scenes: idle only in the window in use.
    if (!windowInUse()) return;
    t += Math.min(passed, 100) / 1000;
    paint(t);
  };
  const run = (): void => {
    cancelAnimationFrame(raf);
    if (still || calm?.matches) {
      t = STILL;
      paint(t);
    } else if (seen) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  };

  paint(t);
  run();
  const watch =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          seen = entries[entries.length - 1]?.isIntersecting ?? false;
          run();
        });
  watch?.observe(el);
  calm?.addEventListener?.("change", run);
  return {
    again: () => paint(t),
    stop: () => {
      cancelAnimationFrame(raf);
      watch?.disconnect();
      calm?.removeEventListener?.("change", run);
    },
  };
}
