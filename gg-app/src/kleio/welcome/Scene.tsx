// A section's pixel scene. In its welcome it plays from the start; at the head of the
// section's page it is already settled, and goes still after a moment.

import { useEffect, useRef } from "react";
import { windowInUse } from "../../useWindowFocused";
import type { WelcomeSection } from "../welcomeSeen";
import { SCENE_H, Stage } from "./art";
import { SCENES, SETTLED } from "./scenes";

/** The scenes are drawn about 30 times a second: they are pixel art, not film. */
const FRAME_MS = 31;

export interface SceneProps {
  section: WelcomeSection;
  className?: string;
  /** CSS pixels to one art pixel. */
  scale?: number;
  /** Begin where its story ends. */
  settled?: boolean;
  /** Begin where its story ends, and stop after this many seconds. */
  restAfter?: number;
}

export function Scene({
  section,
  className = "welcome-scene",
  scale = 2,
  settled: begun = false,
  restAfter,
}: SceneProps): React.ReactElement {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const box = canvas?.parentElement;
    if (!canvas || !box) return;
    const draw = SCENES[section];
    const settled = SETTLED[section];
    const still =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const end = restAfter === undefined ? Infinity : settled + restAfter;
    let stage: Stage | null = null;
    let seconds = still || begun || restAfter !== undefined ? settled : 0;
    let last = performance.now();
    let raf = 0;

    // Scenes are composed around their centre: width only adds or trims the sides.
    const fit = (): void => {
      const wide = Math.ceil(box.clientWidth / scale / 2) * 2;
      if (!wide || stage?.w === wide) return;
      stage = Stage.on(canvas, wide, SCENE_H);
      canvas.style.width = `${wide * scale}px`;
      if (stage) draw(stage, seconds);
    };
    const tick = (now: number): void => {
      if (seconds >= end) return;
      raf = requestAnimationFrame(tick);
      const passed = now - last;
      if (passed < FRAME_MS) return;
      last = now;
      // Its story plays out in any window; the idling after it only in the one in use.
      if (!stage || (seconds > settled && !windowInUse())) return;
      seconds += Math.min(passed, 100) / 1000;
      draw(stage, seconds);
    };

    fit();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watch?.observe(box);
    if (!still && stage) raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      watch?.disconnect();
    };
  }, [section, scale, begun, restAfter]);

  return (
    <div className={className} aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
