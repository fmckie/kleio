// Following a finger along one direction. Until it is clear which way it is going,
// and whenever it goes the other way, the page scrolls and presses work as usual.

export interface Drag {
  along: "x" | "y";
  from?: (event: PointerEvent) => boolean;
  move: (distance: number, event: PointerEvent) => void;
  /** `speed` is in pixels a millisecond. */
  drop: (distance: number, speed: number) => void;
}

const SLOP = 9;

/** A drag ends with a click the browser adds: this takes that one, and never a later one. */
export function swallowClick(): void {
  const done = (): void => window.removeEventListener("click", eat, { capture: true });
  const eat = (event: MouseEvent): void => {
    // No pointer made this one: a page left by swiping presses its own Back.
    if (!event.isTrusted) return;
    event.stopPropagation();
    event.preventDefault();
    done();
  };
  window.addEventListener("click", eat, { capture: true });
  window.setTimeout(done, 60);
}

export function followDrag(el: HTMLElement, { along, from, move, drop }: Drag): () => void {
  let stop: (() => void) | null = null;
  const press = (start: PointerEvent): void => {
    if (start.button !== 0 || !start.isPrimary || from?.(start) === false) return;
    stop?.();
    const began = performance.now();
    let mine: boolean | null = null;
    let by = 0;
    const go = (event: PointerEvent): void => {
      if (event.pointerId !== start.pointerId) return;
      const dx = event.clientX - start.clientX;
      const dy = event.clientY - start.clientY;
      if (mine === null && Math.hypot(dx, dy) > SLOP)
        mine = along === "x" ? Math.abs(dx) > Math.abs(dy) : Math.abs(dy) > Math.abs(dx);
      if (!mine) return;
      by = along === "x" ? dx : dy;
      move(by, start);
    };
    const end = (event: PointerEvent): void => {
      if (event.pointerId !== start.pointerId) return;
      stop?.();
      if (!mine) return;
      // The browser took the gesture over: nothing was meant by it.
      const speed = by / Math.max(1, performance.now() - began);
      drop(event.type === "pointercancel" ? 0 : by, event.type === "pointercancel" ? 0 : speed);
      swallowClick();
    };
    stop = () => {
      window.removeEventListener("pointermove", go);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      stop = null;
    };
    window.addEventListener("pointermove", go);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  el.addEventListener("pointerdown", press);
  return () => {
    stop?.();
    el.removeEventListener("pointerdown", press);
  };
}
