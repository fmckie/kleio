// The specialists as small gods: each keeps its own shape, face and colour. Art pixels,
// drawn with the welcome scenes' tools (welcome/art.ts), alone or in the temple (templeArt.ts).

import { BLOB_TONES, type BlobFaceKind, type BlobLook, type BlobShape } from "../../blobLook";
import { bayer, C, hash, mix, type Stage } from "../../welcome/art";

/** One god's own picture in art pixels: `foot` is the row it stands on. */
export const GOD = { w: 60, h: 38, foot: 36, size: 34 } as const;
export const GOLD = { hi: C.goldHi, mid: C.gold, lo: "#7d6236" } as const;

export interface GodState {
  /** Paused: asleep where it stands. */
  resting?: boolean | undefined;
  working?: boolean | undefined;
  /** It has something for you to answer: a scroll stands beside it. */
  waiting?: boolean | undefined;
}

const INK = "#1b1424";
const BLUSH = "#e58a73";
const TONGUE = "#ff8da4";

type Point = readonly [number, number];

function star(): string {
  const at = (i: number): Point => {
    const r = i % 2 === 0 ? 50 : 27;
    const a = ((-90 + i * 36) * Math.PI) / 180;
    return [50 + r * Math.cos(a), 55 + r * Math.sin(a)];
  };
  const mid = (a: Point, b: Point): string =>
    `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}`;
  let d = `M${mid(at(9), at(0))}`;
  for (let i = 0; i < 10; i++) {
    const p = at(i);
    d += ` Q${p[0].toFixed(2)} ${p[1].toFixed(2)} ${mid(p, at(i + 1))}`;
  }
  return `${d} Z`;
}

function puff(): string {
  const at = (i: number): string => {
    const a = ((-90 + i * 40) * Math.PI) / 180;
    return `${(50 + 34 * Math.cos(a)).toFixed(2)} ${(53 + 34 * Math.sin(a)).toFixed(2)}`;
  };
  let d = `M${at(0)}`;
  for (let i = 1; i <= 9; i++) d += ` A14.5 14.5 0 0 1 ${at(i)}`;
  return `${d} Z`;
}

/** The same bodies as BlobAvatar.tsx, in a 100x100 box, and how far down the face sits. */
const BODIES: Record<BlobShape, readonly [body: string, face: number]> = {
  orb: ["M50 12 C74 12 92 30 92 53 C92 76 74 92 50 92 C26 92 8 76 8 53 C8 30 26 12 50 12 Z", 54],
  mochi: ["M50 20 C77 20 94 41 94 63 C94 81 79 89 50 89 C21 89 6 81 6 63 C6 41 23 20 50 20 Z", 60],
  drop: ["M50 6 C57 22 89 43 89 64 C89 82 72 94 50 94 C28 94 11 82 11 64 C11 43 43 22 50 6 Z", 66],
  puff: [puff(), 56],
  pill: ["M34 24 H66 A28 28 0 0 1 66 80 H34 A28 28 0 0 1 34 24 Z", 53],
  cube: ["M35 13 H65 Q89 13 89 37 V67 Q89 91 65 91 H35 Q11 91 11 67 V37 Q11 13 35 13 Z", 55],
  ghost: [
    "M50 9 C74 9 89 27 89 50 V82 Q89 93 80 88 Q74 84 68 89 Q62 94 56 89 Q50 84 44 89 Q38 94 32 89 Q26 84 20 88 Q11 93 11 82 V50 C11 27 26 9 50 9 Z",
    48,
  ],
  star: [star(), 57],
};

const cut = new Map<string, HTMLCanvasElement>();
/** A body cut to art pixels, kept once drawn. */
function bodyArt(shape: BlobShape, color: BlobLook["color"], size: number): HTMLCanvasElement {
  const key = `${shape} ${color} ${size}`;
  const kept = cut.get(key);
  if (kept) return kept;
  const art = document.createElement("canvas");
  art.width = art.height = size;
  const ctx = art.getContext("2d", { willReadFrequently: true });
  if (!ctx) return art;
  cut.set(key, art);
  ctx.scale(size / 100, size / 100);
  ctx.fill(new Path2D(BODIES[shape][0]));
  const { data } = ctx.getImageData(0, 0, size, size);
  const on = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < size && y < size && (data[(y * size + x) * 4 + 3] ?? 0) > 127;
  const [hi, base, lo] = BLOB_TONES[color];
  const edge = mix("#000000", lo, 0.45);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!on(x, y)) continue;
      const v = Math.hypot(x / size - 0.34, y / size - 0.28) / 0.72 + bayer(x, y) * 0.22;
      const rim = !on(x - 1, y) || !on(x + 1, y) || !on(x, y - 1) || !on(x, y + 1);
      ctx.fillStyle = rim ? edge : v < 0.3 ? hi : v < 0.82 ? base : lo;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return art;
}

type Eye = "open" | "shut" | "arc" | "bar";
const EYES: Record<BlobFaceKind, readonly [left: Eye, right: Eye]> = {
  calm: ["open", "open"],
  happy: ["arc", "arc"],
  curious: ["open", "open"],
  sleepy: ["shut", "shut"],
  wink: ["open", "arc"],
  focused: ["bar", "bar"],
  surprised: ["open", "open"],
  cheeky: ["open", "open"],
};

function eye(st: Stage, kind: Eye, x: number, y: number): void {
  if (kind === "open") {
    st.px(x, y - 2, 3, 5, INK);
    st.px(x, y - 2, 1, 2, "#ffffff");
  } else if (kind === "bar") {
    st.px(x - 1, y, 4, 2, INK);
  } else {
    // A shut eye hangs down; a laughing one arches up.
    const up = kind === "arc";
    st.px(x - 1, y, 1, up ? 2 : 1, INK);
    st.px(x, up ? y - 1 : y + 1, 3, 1, INK);
    st.px(x + 3, y, 1, up ? 2 : 1, INK);
  }
}

function smile(st: Stage, x: number, y: number): void {
  st.px(x - 2, y + 4, 1, 1, INK);
  st.px(x - 1, y + 5, 3, 1, INK);
  st.px(x + 2, y + 4, 1, 1, INK);
}

function drawFace(st: Stage, face: BlobFaceKind, x: number, y: number, blink: boolean): void {
  EYES[face].forEach((kind, i) => {
    eye(st, blink && kind !== "arc" ? "shut" : kind, x + (i ? 3 : -5), y);
  });
  if (face === "happy" || face === "wink" || face === "cheeky")
    for (const s of [-8, 6]) st.px(x + s, y + 3, 3, 1, BLUSH);
  switch (face) {
    case "happy":
      st.px(x - 2, y + 4, 5, 1, INK);
      st.px(x - 1, y + 5, 3, 1, INK);
      break;
    case "curious":
      st.px(x + 3, y - 4, 4, 1, INK);
      st.px(x, y + 5, 2, 2, INK);
      break;
    case "sleepy":
      st.px(x, y + 5, 2, 2, INK);
      break;
    case "focused":
      st.px(x - 1, y + 5, 3, 1, INK);
      break;
    case "surprised":
      for (const s of [-5, 3]) st.px(x + s, y - 4, 3, 1, INK);
      st.px(x - 1, y + 4, 3, 4, INK);
      break;
    case "cheeky":
      smile(st, x, y);
      st.px(x, y + 6, 2, 2, TONGUE);
      break;
    default:
      smile(st, x, y);
  }
}

function scroll(st: Stage, x: number, foot: number): void {
  st.px(x + 16, foot - 12, 6, 12, C.bone);
  st.px(x + 20, foot - 12, 2, 12, C.boneLo);
  for (const y of [9, 7, 5]) st.px(x + 17, foot - y, 3, 1, C.ring);
  for (const y of [13, 1]) {
    st.px(x + 15, foot - y, 8, 1, GOLD.mid);
    st.px(x + 15, foot - y, 2, 1, GOLD.hi);
  }
}

function snore(st: Stage, x: number, foot: number, t: number): void {
  for (let k = 0; k < 2; k++) {
    const p = (t * 0.28 + k * 0.5) % 1;
    if (p >= 0.88) continue;
    const zx = Math.round(x + 16 + p * 5);
    const zy = Math.round(foot - 20 - p * 16);
    st.px(zx, zy, 4, 1, C.boneLo);
    st.px(zx + 2, zy + 1, 1, 1, C.boneLo);
    st.px(zx + 1, zy + 2, 1, 1, C.boneLo);
    st.px(zx, zy + 3, 4, 1, C.boneLo);
  }
}

/** The moment a still picture shows: eyes open, feet down. */
export const STILL = 1;

/** One god standing at `x` with its feet on row `foot`, `t` seconds in. `seed` keeps a row of
 *  them from blinking together. */
export function drawGod(
  st: Stage,
  look: BlobLook,
  state: GodState,
  x: number,
  foot: number,
  t: number,
  seed = 0,
): void {
  const busy = Boolean(state.working) && !state.resting;
  const breath = !busy && Math.sin(t * 1.5 + seed) > 0.3 ? 1 : 0;
  const feet = foot - (busy ? Math.round(1.5 + 1.5 * Math.sin(t * 4)) : 0);
  const top = feet - Math.round(GOD.size * 0.93) + breath;
  const body = bodyArt(look.shape, look.color, GOD.size);
  st.ctx.drawImage(body, x - GOD.size / 2, top, GOD.size, GOD.size - breath);
  const face = state.resting ? "sleepy" : look.face;
  const eyes = top + Math.round((BODIES[look.shape][1] / 100) * GOD.size);
  drawFace(st, face, x, eyes, t !== STILL && (t + seed) % 4.3 < 0.14);
  if (state.resting) snore(st, x, foot, t);
  else if (state.waiting) scroll(st, x, foot);
}

/** A number from a name, so each keeps its own time. */
export const seedOf = (id: string): number => {
  let n = 0;
  for (let i = 0; i < id.length; i++) n = (n * 31 + id.charCodeAt(i)) % 997;
  return hash(n) * 4;
};
