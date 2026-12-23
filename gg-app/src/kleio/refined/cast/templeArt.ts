// The temple the specialists stand in: a colonnade at night with Olympus behind it, a plinth
// for each, and a halo and a red plinth for the one chosen. Art pixels throughout.

import type { BlobLook } from "../../blobLook";
import { C, hash, mix, Stage, wave, WINE } from "../../welcome/art";
import { drawGod, GOD, GOLD, seedOf, type GodState } from "./gods";

export interface Place extends GodState {
  id: string;
  look: BlobLook;
}

/** Heights in art pixels, from the top: the roof, then (from the floor up) step and plinth. */
export const ROOF = 24;
export const STEP = 14;
export const PLINTH = 14;
/** As many as stand side by side and still read. */
export const MOST = 7;

const dusk = (c: string): string => mix(c, C.void, 0.3);
const N = {
  stone: dusk(C.stone),
  hi: dusk(C.stoneHi),
  lo: dusk(C.stoneLo),
  dark: dusk(C.stoneDark),
};
const HALO = ["#1d0a0e", "#35111a", "#571a22", "#7a2f2c"];
const EMBER = WINE.slice(1, 6);
const PEAKS = ["#10090b", "#1d0e12", "#2f151b", "#47202a", "#66333a"];
const KEY = ["#######.", "#.....#.", "#.###.#.", "#.#...#.", "#.#####.", "#.......", "########"];
const SHAFT = [N.dark, N.lo, N.stone, N.lo, C.ink, N.lo, N.hi, N.lo, C.ink, N.lo, N.dark, C.ink];
const FLAME = [
  [6, 9, C.body],
  [4, 6, C.bright],
  [2, 4, C.goldHi],
] as const;
/** Half a plinth's width. */
const HALF = 21;

function pillar(st: Stage, x: number, foot: number): void {
  SHAFT.forEach((c, i) => st.px(x - 6 + i, ROOF + 9, 1, foot - ROOF - 9, c));
  st.px(x - 9, ROOF, 18, 3, N.stone);
  st.px(x - 9, ROOF, 18, 1, N.hi);
  st.px(x - 4, ROOF + 3, 8, 4, N.lo);
  for (const s of [x - 10, x + 4]) {
    st.box(s, ROOF + 3, 6, 6, N.lo, N.stone);
    st.px(s + 2, ROOF + 5, 2, 2, C.ink);
  }
  st.px(x - 8, foot - 5, 16, 2, N.stone);
  st.px(x - 8, foot - 5, 16, 1, N.hi);
  st.px(x - 9, foot - 3, 18, 3, N.lo);
}

function torch(st: Stage, x: number, y: number, t: number): void {
  st.px(x - 4, y, 8, 1, GOLD.hi);
  st.px(x - 3, y + 1, 6, 2, GOLD.mid);
  st.px(x - 1, y + 3, 2, 3, GOLD.lo);
  const f = Math.floor(t * 11);
  FLAME.forEach(([w, tall, c], k) => {
    for (let i = 0; i < tall; i++) {
      const lean = Math.round(Math.sin(t * 7 + i * 0.55 + x) * (i / tall) * 1.8);
      const full = w * Math.sin(Math.min(1, (1 - i / tall) * 1.35) * 1.57);
      const wide = Math.max(1, Math.round(full - hash(f + i * 3 + k * 9 + x) * 1.4));
      st.px(x - wide / 2 + lean, y - 1 - i, wide, 1, c);
    }
  });
}

/** Olympus and its own small temple, drawn once for a size. */
function olympus(W: number, foot: number): HTMLCanvasElement {
  const art = document.createElement("canvas");
  const st = Stage.on(art, W, foot);
  if (!st) return art;
  const mid = W / 2;
  const room = foot - PLINTH - GOD.h - ROOF;
  const high = ROOF + Math.max(14, Math.round(room * 0.36));
  const tops = [
    [mid, high, 0.62],
    [W * 0.17, high + 24, 0.5],
    [W * 0.33, high + 32, 0.6],
    [W * 0.7, high + 27, 0.55],
    [W * 0.88, high + 15, 0.6],
    [0, high + 38, 0.4],
    [W, high + 36, 0.4],
  ] as const;
  const ridge = Array.from({ length: W }, (_, x): readonly [number, number] => {
    let y = Infinity;
    let side = 0;
    for (const [px, py, slope] of tops) {
      const at = py + Math.max(0, Math.abs(x - px) - (px === mid ? 9 : 1)) * slope;
      if (at < y) [y, side] = [at, x - px];
    }
    const rough = Math.abs(x - mid) < 11 ? 0 : hash(x >> 2) * 3 + Math.sin(x * 0.3) * 1.2;
    return [y + Math.round(rough), side];
  });
  st.dither(0, 0, W, foot, PEAKS, (x, y) => {
    const [top, side] = ridge[x] ?? [foot, 0];
    if (y < top) return null;
    const slant = side < 0 ? 0.9 : -0.9;
    const fold = Math.sin((x + y * slant) * 0.34 + hash(x >> 3) * 2) * 0.13;
    return 0.86 - ((y - top) / 46) * 0.95 + (side < 0 ? 0.1 : -0.16) + fold;
  });
  // In too low a room its temple would sit behind a god's head.
  if (room < 30) return art;
  const pale = mix(C.boneLo, C.void, 0.25);
  const dim = mix(C.boneLo, C.void, 0.55);
  const x = Math.round(mid) - 10;
  st.px(x - 1, high - 2, 22, 2, dim);
  st.px(x, high - 9, 20, 7, "#3a1218");
  st.px(x + 8, high - 7, 4, 5, C.gold);
  for (let i = 0; i < 6; i++) st.px(x + i * 4 - (i > 2 ? 1 : 0), high - 9, 1, 7, pale);
  st.px(x - 1, high - 11, 22, 2, pale);
  for (let i = 0; i < 5; i++) st.px(x + i * 2, high - 12 - i, 20 - i * 4, 1, i === 4 ? pale : dim);
  return art;
}

/** The pillars, the roof they carry and the step they stand on, drawn once for a size. */
function front(W: number, H: number, posts: readonly number[]): HTMLCanvasElement {
  const art = document.createElement("canvas");
  const st = Stage.on(art, W, H);
  if (!st) return art;
  const foot = H - STEP;
  for (const x of posts) pillar(st, x, foot);
  st.px(0, 0, W, 4, N.stone);
  st.px(0, 0, W, 1, N.hi);
  st.px(0, 4, W, 3, C.ink);
  for (let x = 1; x < W; x += 4) st.px(x, 4, 2, 2, N.lo);
  st.px(0, 7, W, 13, C.stoneDark);
  st.px(0, 7, W, 1, N.lo);
  for (let x = Math.round((W % 8) / 2) - 8; x < W; x += 8) st.sprite(KEY, x, 10, { "#": C.ring });
  st.px(0, 19, W, 5, N.lo);
  st.px(0, 19, W, 1, N.hi);
  st.px(0, 21, W, 1, N.dark);
  st.px(0, 23, W, 1, C.ink);
  st.px(0, foot, W, 3, C.stone);
  st.px(0, foot, W, 1, C.stoneHi);
  for (let i = 0; i < W; i++)
    st.px(hash(i) * W, foot + 1 + hash(i + 900) * 1.4, 1, 1, i % 2 ? C.stoneHi : C.stoneLo);
  st.px(0, foot + 3, W, 1, C.ink);
  st.px(0, foot + 4, W, STEP - 4, C.stoneDark);
  for (const x of posts) st.px(x, foot + 4, 1, STEP - 4, C.ink);
  st.px(0, H - 1, W, 1, C.ink);
  return art;
}

function plinth(st: Stage, x: number, y: number, lit: boolean): void {
  st.px(x - HALF, y, HALF * 2, 3, C.stone);
  st.px(x - HALF, y, HALF * 2, 1, C.stoneHi);
  st.px(x - HALF + 1, y + 3, HALF * 2 - 2, PLINTH - 3, C.ink);
  st.px(x - HALF + 2, y + 3, HALF * 2 - 4, PLINTH - 3, lit ? C.body : C.stoneLo);
  st.px(x - HALF + 2, y + 3, HALF * 2 - 4, 1, lit ? C.ring : C.stoneDark);
  if (lit) return;
  for (let i = 0; i < HALF * 1.25; i++) {
    const dx = 3 + hash(i + x) * (HALF * 2 - 7);
    st.px(x - HALF + dx, y + 4 + hash(i + x + 60) * (PLINTH - 5), 1, 1, C.stoneDark);
  }
}

/** The chosen one's nimbus, `open` of the way: gold, or crimson while it waits for you. */
function halo(st: Stage, x: number, top: number, t: number, open: number, waiting: boolean): void {
  const y = top - 15;
  const ring = waiting ? C.ring : GOLD.mid;
  const { ctx } = st;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, st.w, top);
  ctx.clip();
  st.dither(x - 22, y - 22, 44, 44, waiting ? EMBER : HALO, (px, py) => {
    const d = Math.hypot(px - x, py - y) / (21.5 * open);
    return d > 1 ? null : 0.95 - d * 0.75 + Math.sin(t * 1.4) * 0.04;
  });
  st.circle(x, y, 23 * open, ring);
  st.circle(x, y, 21.5 * open, mix(ring, C.void, 0.45));
  for (let i = 0; i < 28 && open > 0.9; i++) {
    const a = (i / 28) * Math.PI * 2 + t * 0.06;
    for (let r = 25; r < (i % 2 ? 27 : 30); r++)
      st.px(x + Math.cos(a) * r, y + Math.sin(a) * r, 1, 1, waiting ? C.body : GOLD.lo);
  }
  ctx.restore();
}

function sparks(st: Stage, x: number, top: number, t: number): void {
  for (let k = 0; k < 9; k++) {
    const p = (t * 0.35 + hash(k)) % 1;
    const dx = hash(k + 30) * 36 - 18 + Math.sin(t * 2 + k) * 2;
    st.px(x + dx, top - p * 52, 1, 1, p < 0.5 ? C.goldHi : C.bright);
  }
}

function night(st: Stage, foot: number, t: number, glow: readonly [number, number] | null): void {
  const { w: W } = st;
  const tall = foot - ROOF;
  st.dither(0, ROOF, W, tall, WINE, (x, y) => {
    const v = 0.02 + 0.13 * wave(x, y, t * 0.6) + 0.2 * ((y - ROOF) / tall);
    const d = glow ? Math.hypot(x - glow[0], y - glow[1]) / 62 : 1;
    return d < 1 ? v + (1 - d) ** 2 * 0.4 : v;
  });
  for (let i = 0; i < W / 7; i++) {
    if (Math.sin(t * (0.6 + hash(i)) + i * 2) <= -0.5) continue;
    const y = ROOF + 2 + hash(i + 50) ** 1.5 * tall * 0.5;
    st.px(hash(i + 5) * W, y, 1, 1, i % 5 ? "#6d5558" : C.boneLo);
  }
}

function clouds(st: Stage, foot: number, t: number): void {
  const span = st.w + 80;
  for (let k = 0; k < 5; k++) {
    const w = 34 + hash(k) * 26;
    const x = ((hash(k + 9) * span + t * (0.8 + hash(k + 3))) % span) - 60;
    const y = ROOF + (foot - ROOF) * (0.3 + 0.08 * k);
    st.px(x + w * 0.3, y, w * 0.35, 1, "#5a3d43");
    st.px(x + w * 0.14, y + 1, w * 0.66, 2, "#48292f");
    st.px(x, y + 3, w, 1, "#371d23");
  }
}

export interface Hall {
  /** Draw a moment. A null place is an empty plinth; `chosen` is an index, -1 for nobody. */
  paint: (t: number, places: readonly (Place | null)[], chosen: number, open?: number) => void;
}

/** The temple cut to a canvas of `W` by `H` art pixels with `count` places. Null where a canvas
 *  can't be drawn on. */
export function buildTemple(
  canvas: HTMLCanvasElement,
  W: number,
  H: number,
  bay: number,
  count: number,
): Hall | null {
  const st = Stage.on(canvas, W, H);
  if (!st) return null;
  const foot = H - STEP;
  const top = foot - PLINTH;
  const centres = Array.from({ length: count }, (_, i) => Math.round((i + 0.5) * bay));
  const posts = Array.from({ length: count + 1 }, (_, i) => Math.round(i * bay));
  const far = olympus(W, foot);
  const near = front(W, H, posts);
  const torches = ROOF + Math.round((foot - ROOF) * 0.34);

  return {
    paint(t, places, chosen, open = 1) {
      const cx = centres[chosen];
      const who = places[chosen];
      const lit = cx !== undefined && who ? cx : null;
      night(st, foot, t, lit === null ? null : [lit, top - 15]);
      st.ctx.drawImage(far, 0, 0);
      clouds(st, foot, t);
      st.ctx.drawImage(near, 0, 0);
      posts.slice(1, -1).forEach((x, i) => torch(st, x, torches, t + i * 1.3));
      if (lit !== null && open > 0.03) halo(st, lit, top, t, open, Boolean(who?.waiting));
      centres.forEach((x, i) => {
        const place = places[i];
        plinth(st, x, top, x === lit);
        if (!place) return;
        if (place.working && !place.resting) sparks(st, x, top, t);
        drawGod(st, place.look, place, x, top, t, seedOf(place.id));
      });
    },
  };
}
