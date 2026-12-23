import { useEffect, useRef } from "react";
import { isPhone } from "../../platform";
import { withViewTransition } from "../../view-transition";
import { followDrag } from "./drag";
import { prefersStill } from "./rise";

/** How far a page is pulled from the screen's edge before it goes. */
const LEAVE_PX = 110;
const EDGE_PX = 28;
const FLICK = 0.6;

/**
 * On the iPhone, from the left edge, the page follows a finger back. Its scrollers need
 * `touch-action: pan-y` (refined.css), or WebKit takes the gesture for a scroll.
 * `here` is whether the page is on screen yet.
 */
export function useEdgeBack(
  ref: React.RefObject<HTMLElement | null>,
  onBack: () => void,
  here = true,
): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  }, [onBack]);
  useEffect(() => {
    const el = ref.current;
    if (!here || !el || !isPhone()) return;
    const place = (x: number, soft: boolean): void => {
      el.style.transition = soft && !prefersStill() ? "translate 260ms var(--rf-ease)" : "none";
      el.style.translate = x ? `${x}px 0` : "";
    };
    return followDrag(el, {
      along: "x",
      // A sheet over the page has its own way out, and a form may hold unsaved words.
      from: (event) =>
        event.clientX < EDGE_PX &&
        !(event.target instanceof Element && event.target.closest('[role="dialog"], .rf-job')),
      move: (x) => place(Math.max(0, x), false),
      drop: (x, speed) => {
        if (x <= LEAVE_PX && speed <= FLICK) return place(0, true);
        // The page leaves from where the finger let go; what stays mounted is back in place.
        withViewTransition(() => {
          place(0, false);
          latest.current();
        }, "out");
      },
    });
  }, [ref, here]);
}
