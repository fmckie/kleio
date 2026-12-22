// Things arrive one after another, never all at once.

const CURVE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Later ones arrive together: nobody waits for a long list. */
const LAST = 12;

export interface Rise {
  x?: number;
  y?: number;
  /** Milliseconds between one and the next. */
  gap?: number;
  time?: number;
  wait?: number;
}

export function prefersStill(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function rise(
  list: Iterable<Element>,
  { x = 0, y = 8, gap = 28, time = 480, wait = 0 }: Rise = {},
): void {
  if (prefersStill()) return;
  [...list].forEach((el, i) => {
    if (typeof el.animate !== "function") return;
    el.animate(
      [
        { opacity: 0, transform: `translate(${x}px, ${y}px)` },
        { opacity: 1, transform: "none" },
      ],
      {
        duration: time,
        delay: wait + Math.min(i, LAST) * gap,
        easing: CURVE,
        fill: "backwards",
      },
    );
  });
}
