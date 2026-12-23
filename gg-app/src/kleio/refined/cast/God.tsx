// One specialist as a small god, on a canvas of its own.

import { useEffect, useRef } from "react";
import type { BlobLook } from "../../blobLook";
import { Stage } from "../../welcome/art";
import { drawGod, GOD, seedOf, type GodState } from "./gods";
import { play } from "./loop";
import "./cast.css";

export interface GodProps extends GodState {
  look: BlobLook;
  /** How big its body is in CSS pixels, to the nearest whole screen pixel per art pixel. The
   *  picture is wider: there is room beside it for a scroll or its snores. */
  size: number;
  /** One still picture, never moving. */
  still?: boolean | undefined;
  /** Its name, when nothing beside it says so. */
  label?: string | undefined;
}

export function God({
  look: { shape, face, color },
  size,
  resting = false,
  working = false,
  waiting = false,
  still = false,
  label,
}: GodProps): React.ReactElement {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const stage = canvas && Stage.on(canvas, GOD.w, GOD.h);
    if (!stage) return;
    const seed = seedOf(`${label ?? ""}${shape}${face}${color}`);
    const loop = play(
      canvas,
      (t) => {
        stage.ctx.clearRect(0, 0, GOD.w, GOD.h);
        const state = { resting, working, waiting };
        drawGod(stage, { shape, face, color }, state, GOD.w / 2, GOD.foot, t, seed);
      },
      still,
    );
    return loop.stop;
  }, [shape, face, color, resting, working, waiting, still, label]);

  const dots = window.devicePixelRatio || 1;
  const scale = Math.max(1, Math.round((size / GOD.size) * dots)) / dots;
  return (
    <canvas
      ref={ref}
      className="rf-god"
      style={{ width: GOD.w * scale, height: GOD.h * scale }}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    />
  );
}
