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
 * way they came (refined/rooms.css).
 */
export function withViewTransition(update: () => void, way?: "in" | "out"): void {
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion || typeof document.startViewTransition !== "function") {
    update();
    return;
  }
  const root = document.documentElement;
  if (way && isPhone()) root.dataset.way = way;
  const transition = document.startViewTransition(() => flushSync(update));
  current = transition.finished.catch(ignoreSkipped).then(() => {
    if (way) delete root.dataset.way;
  });
  // A skipped transition (hidden window, duplicate transition name, a newer
  // transition starting) rejects these promises; the update itself still ran.
  transition.ready.catch(ignoreSkipped);
}

let current: Promise<void> = Promise.resolve();
/** Once whatever is moving has arrived: a second transition would cut the first short. */
export const transitionSettled = (): Promise<void> => current;

function ignoreSkipped(): void {
  // Intentionally empty: skipping only loses the animation, never the update.
}
