import { flushSync } from "react-dom";
import { isPhone } from "./platform";

/**
 * Run a UI update inside a View Transition so the old state can animate out
 * (see the "Exits" block in App.css) while the new state is already live.
 *
 * Falls back to calling `update` directly when the API is missing (older
 * WebKitGTK, jsdom in tests) or the user asked for reduced motion, so callers
 * never depend on the animation for correctness. `flushSync` makes React
 * commit inside the callback; without it the "new" snapshot would be taken
 * before React re-rendered and nothing would appear to change.
 *
 * `way` is for whole pages: on the iPhone they come in from the right, and leave the
 * way they came (refined/refined.css).
 */
export function withViewTransition(update: () => void, way?: "in" | "out"): void {
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Inside another change it is part of that one: a second transition would cut it short.
  if (changing || reduceMotion || typeof document.startViewTransition !== "function") {
    update();
    return;
  }
  const root = document.documentElement;
  if (way && isPhone()) root.dataset.way = way;
  else delete root.dataset.way;
  const transition = document.startViewTransition(() => {
    changing = true;
    try {
      flushSync(update);
    } finally {
      changing = false;
    }
  });
  const settled = transition.finished.catch(ignoreSkipped).then(() => {
    // One cut short by the next leaves the next's way alone.
    if (current === settled) delete root.dataset.way;
  });
  current = settled;
  // A skipped transition (hidden window, duplicate transition name, a newer
  // transition starting) rejects these promises; the update itself still ran.
  transition.ready.catch(ignoreSkipped);
}

let changing = false;
let current: Promise<void> = Promise.resolve();
/** Once whatever is moving has arrived: a second transition would cut the first short. */
export const transitionSettled = (): Promise<void> => current;

function ignoreSkipped(): void {
  // Intentionally empty: skipping only loses the animation, never the update.
}
