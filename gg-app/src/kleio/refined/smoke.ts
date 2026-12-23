// Red smoke in art pixels: what moves behind Home. Few shades on purpose, so the
// pixels show, and quiet behind the name and the plates. smokeGl.ts draws the same on the
// GPU; what is painted here is for devices without one.

import { clamp01, smooth, WINE, type Stage } from "../welcome/art";

export const SHADES = WINE.slice(0, 6);
/** The smoke is soft, so it is worked out at every other pixel and filled in between. */
const STEP = 2;

/** What stays quiet, in art pixels. */
export interface Calm {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
/** A warm glow around the plate being pointed at. */
export interface Glow {
  readonly x: number;
  readonly y: number;
  /** 0 to 1. */
  readonly heat: number;
}

/** How thick the smoke is, about 0 to 0.75. Every step bends the last one, so it curls. */
export function smokeAt(x: number, y: number, t: number): number {
  let u = x * 0.017;
  let q = y * 0.02;
  for (let n = 1; n < 5; n++) {
    const k = u;
    u += (0.9 / n) * Math.sin(n * 1.2 * q + t * 0.23 + n * 1.7);
    q += (0.9 / n) * Math.cos(n * 1.1 * k - t * 0.18 + n * 0.6);
  }
  const body = 0.5 + 0.5 * Math.sin(u * 0.9 - q * 0.8 + 0.6);
  const wisp = 1 - Math.abs(Math.sin(u * 1.1 + q * 0.9));
  return 0.42 * body ** 2.2 + 0.32 * smooth(wisp) ** 2 * (0.25 + 0.75 * body);
}

/** The middle of what stays quiet, and how far the quiet reaches. */
export function calmOf(calm: Calm, w: number): Record<"cx" | "cy" | "rx" | "ry", number> {
  return {
    cx: calm.x + calm.width / 2,
    cy: calm.y + calm.height / 2,
    rx: Math.min(w * 0.62, 175),
    ry: Math.max(1, calm.height * 0.62),
  };
}

/** Paints the smoke on `stage` at a time in seconds. One per size. */
export function smokeOn(stage: Stage, calm: Calm): (t: number, glow: Glow) => void {
  const { w, h } = stage;
  const { cx, cy, rx, ry } = calmOf(calm, w);
  const across = Math.ceil(w / STEP) + 1;
  const down = Math.ceil(h / STEP) + 1;
  const field = new Float32Array(across * down);
  // How much shows through at each point never changes, so it is worked out once.
  const shown = new Float32Array(field.length);
  for (let j = 0; j < down; j++)
    for (let i = 0; i < across; i++) {
      const far = Math.hypot((i * STEP - cx) / rx, (j * STEP - cy) / ry);
      shown[j * across + i] = 1.08 * (0.08 + 0.92 * smooth(clamp01((far - 0.5) / 0.65)));
    }

  return (t, glow) => {
    for (let j = 0; j < down; j++)
      for (let i = 0; i < across; i++) {
        const at = j * across + i;
        field[at] = smokeAt(i * STEP - w / 2, j * STEP - cy, t) * (shown[at] ?? 0);
      }
    stage.dither(0, 0, w, h, SHADES, (x, y) => {
      const at = Math.floor(y / STEP) * across + Math.floor(x / STEP);
      const fx = (x % STEP) / STEP;
      const fy = (y % STEP) / STEP;
      const top = (field[at] ?? 0) * (1 - fx) + (field[at + 1] ?? 0) * fx;
      const low = (field[at + across] ?? 0) * (1 - fx) + (field[at + across + 1] ?? 0) * fx;
      let v = 0.02 + top * (1 - fy) + low * fy;
      if (glow.heat > 0.02) {
        const d = Math.hypot(x - glow.x, (y - glow.y) * 1.5) / 62;
        if (d < 1) v += (1 - d) ** 2 * 0.4 * glow.heat;
      }
      return v;
    });
  };
}
