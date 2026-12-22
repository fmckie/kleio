// Pixel tools for the welcome scenes (scenes.ts): the plates' palette
// (KleioPlate.tsx), ordered dithering, and the pieces the scenes share. Drawn in
// art pixels on a small canvas that CSS shows at twice its size.

import { BLOB_TONES } from "../blobLook";

/** The scenes' height in art pixels; the floor starts at 84. */
export const SCENE_H = 104;

export const C = {
  void: "#0c090a",
  ink: "#0e0809",
  stone: "#514a4c",
  stoneHi: "#686062",
  stoneLo: "#3d3638",
  stoneDark: "#2a2325",
  body: "#b31d30",
  ring: "#8c1526",
  side: "#3d0a13",
  sideHi: "#5e101d",
  bright: "#ff5c69",
  blush: "#ff8a95",
  bone: "#f3e9e6",
  boneLo: "#b9a9a6",
  gold: "#b8975a",
  goldHi: "#f1e4c3",
  lapis: "#94a2c4",
  done: "#66b48c",
};
export const WINE = ["#0c090a", "#1a0b0f", "#2e0c14", "#4e0f1c", "#7a1424", "#b31d30", "#ff5c69"];
export const VELVET = ["#1d060a", "#3d0a13", "#5e101d", "#8c1526", "#b31d30", "#d53446"];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
/** The 4x4 Bayer threshold at a pixel: what breaks a gradient into dots. */
export const bayer = (x: number, y: number): number => BAYER[(y & 3) * 4 + (x & 3)] ?? 0.5;

type Rgb = readonly [number, number, number];

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
export const prog = (t: number, a: number, b: number): number => clamp01((t - a) / (b - a));
export const outCubic = (p: number): number => 1 - (1 - p) ** 3;
export const smooth = (p: number): number => p * p * (3 - 2 * p);
export const outBack = (p: number): number =>
  p <= 0 ? 0 : 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
export const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};
const rgb = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
export const mix = (a: string, b: string, p: number): string => {
  const [r, g, bl] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const blend = (v: number, w: number): number => Math.round(v + (w - v) * p);
  const n = (blend(r, r2) << 16) | (blend(g, g2) << 8) | blend(bl, b2);
  return `#${n.toString(16).padStart(6, "0")}`;
};
export const wave = (x: number, y: number, t: number): number =>
  0.5 +
  0.25 * Math.sin(x * 0.045 + t * 0.5 + Math.sin(y * 0.05) * 1.4) +
  0.25 * Math.sin(y * 0.09 - t * 0.35 + x * 0.022);

const ramps = new Map<readonly string[] | string, number[]>();
/** A ramp's colours as ImageData words. */
function words(ramp: readonly string[]): number[] {
  const key = ramp.join();
  let kept = ramps.get(key);
  if (!kept) {
    kept = ramp.map((c) => {
      const [r, g, b] = rgb(c);
      return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
    });
    ramps.set(key, kept);
  }
  return kept;
}

export class Stage {
  readonly cx: number;
  private readonly scratch = document.createElement("canvas");
  /** The floor, drawn once per size. */
  ledge: HTMLCanvasElement | null = null;

  private constructor(
    readonly ctx: CanvasRenderingContext2D,
    readonly w: number,
    readonly h: number,
  ) {
    this.cx = Math.floor(w / 2);
  }
  /** Null where a canvas can't be drawn on. */
  static on(canvas: HTMLCanvasElement, w: number, h: number): Stage | null {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    return new Stage(ctx, w, h);
  }
  px(x: number, y: number, w: number, h: number, c: string): void {
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = c;
    this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }
  /** Fill a region from a colour ramp, `fn` giving 0..1, broken up by a 4x4 Bayer matrix. */
  dither(
    x0: number,
    y0: number,
    w: number,
    h: number,
    ramp: readonly string[],
    fn: (x: number, y: number) => number | null,
  ): void {
    if (w <= 0 || h <= 0) return;
    const colors = words(ramp);
    const top = colors.length - 1;
    const { scratch } = this;
    if (scratch.width !== w || scratch.height !== h) {
      scratch.width = w;
      scratch.height = h;
    }
    const ctx = scratch.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(w, h);
    const out = new Uint32Array(img.data.buffer);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = fn(x + x0, y + y0);
        if (v === null) continue;
        const s = clamp01(v) * top;
        const lo = Math.floor(s);
        out[y * w + x] = colors[Math.min(top, lo + (s - lo > bayer(x, y) ? 1 : 0))] ?? 0;
      }
    }
    ctx.putImageData(img, 0, 0);
    this.ctx.drawImage(scratch, x0, y0);
  }
  disc(cx: number, cy: number, r: number, c: string): void {
    for (let y = -Math.ceil(r); y <= r; y++) {
      const half = Math.sqrt(Math.max(0, r * r - y * y));
      if (half > 0.3)
        this.px(Math.round(cx - half), cy + y, Math.max(1, Math.round(half * 2)), 1, c);
    }
  }
  circle(cx: number, cy: number, r: number, c: string, from = 0, to = 1, size = 1): void {
    const n = Math.ceil(r * 7);
    for (let i = Math.floor(n * from); i < n * to; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      this.px(cx + Math.cos(a) * r, cy + Math.sin(a) * r, size, size, c);
    }
  }
  /** A box with 2px-cut corners and a 1px edge, as the plates are drawn. */
  box(x: number, y: number, w: number, h: number, fill: string, edge: string): void {
    x = Math.round(x);
    y = Math.round(y);
    w = Math.round(w);
    h = Math.round(h);
    if (w < 5 || h < 5) return this.px(x, y, w, h, edge);
    this.px(x + 2, y, w - 4, h, edge);
    this.px(x, y + 2, w, h - 4, edge);
    this.px(x + 1, y + 1, w - 2, h - 2, edge);
    this.px(x + 2, y + 1, w - 4, h - 2, fill);
    this.px(x + 1, y + 2, w - 2, h - 4, fill);
  }
  sprite(rows: readonly string[], x: number, y: number, colors: Record<string, string>): void {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length;) {
        const ch = row.charAt(i);
        const color = colors[ch];
        let n = 1;
        while (row.charAt(i + n) === ch) n++;
        if (color) this.px(x + i, y + j, n, 1, color);
        i += n;
      }
    });
  }
  /** Words as little bars, `p` of them written so far. Returns the pen's place. */
  words(
    x: number,
    y: number,
    widths: readonly number[],
    colors: string | readonly string[],
    p: number,
    h = 2,
  ): number {
    let left = widths.reduce((a, b) => a + b, 0) * p,
      at = x;
    widths.forEach((w, i) => {
      const n = Math.min(w, left);
      this.px(
        at,
        y,
        Math.round(n),
        h,
        typeof colors === "string" ? colors : (colors[i % colors.length] ?? C.bone),
      );
      left -= n;
      if (n > 0) at += Math.round(n) + (n === w ? 2 : 0);
    });
    return at;
  }
}

// kleio-mark.png on a 42x40 grid: an Ionic column that is also a K.
export const MARK = `
...####################################...
..######################################..
.####................................####.
###....................................###
###..##...###################......##..###
##..#####..#################..#..#####..##
##..#####..#.#####.####.###...#..#####..##
###..####..#..###..####..#...##..####..###
.###..###..#..###..####.....###..###..###.
.#######...#..###..####....#####..#######.
..#####...##..###..####...######...#####..
..........##..###..###...######...........
.........###..###..###..#######...........
.........###..###..##..#######............
.........###..###......######.............
.........###..###.....######..............
.........###..###....######...............
.........###..###...######................
.........###..###..######.................
.........###..###.######..................
.........###..##########..................
.........###..##########..................
.........###..###########.................
.........###..############................
.........###..############................
.........###..####..#######...............
.........###..###....#######..............
.........###..###....#######..............
.........###..###.....#######.............
.........###..###......#######............
.........###..###.......######............
.........###..###.......#######...........
.........###..###........#######..........
.........###..###........########.........
.........###..###.........#######.........
.........###..###..........#######........
.........###..###..........########.......
.........###..###...........#######.......
.........###..###............#######......
........####..###............########.....`
  .trim()
  .split("\n");

export function mark(st: Stage, x: number, y: number, lit = 1): void {
  st.sprite(MARK, x + 1, y + 1, { "#": C.side });
  st.sprite(MARK, x, y, { "#": mix(C.stoneHi, C.bone, lit) });
}

/** The ledge every scene stands on. The nameplate is set into it. */
export function ledge(st: Stage): void {
  if (!st.ledge) {
    st.ledge = document.createElement("canvas");
    const s = Stage.on(st.ledge, st.w, 20);
    if (!s) return;
    s.px(0, 0, st.w, 8, C.stone);
    s.px(0, 0, st.w, 1, C.stoneHi);
    for (let i = 0; i < st.w * 0.5; i++)
      s.px(hash(i) * st.w, 1 + hash(i + 900) * 6, 1, 1, hash(i + 77) > 0.5 ? C.stoneHi : C.stoneLo);
    s.px(0, 8, st.w, 1, C.ink);
    s.px(0, 9, st.w, 11, C.stoneDark);
    s.px(0, 9, st.w, 1, C.stoneLo);
    for (let x = st.cx % 28; x < st.w; x += 28) s.px(x, 10, 1, 10, C.ink);
  }
  st.ctx.drawImage(st.ledge, 0, 84);
}

export function column(st: Stage, x: number): void {
  const y0 = 0;
  const shaft = [
    C.stoneDark,
    C.stoneLo,
    C.stone,
    C.stoneLo,
    C.ink,
    C.stoneLo,
    C.stone,
    C.stoneLo,
    C.ink,
    C.stoneLo,
    C.stoneDark,
    C.ink,
  ];
  shaft.forEach((c, i) => st.px(x + i, y0 + 9, 1, 72 - y0, c));
  st.px(x - 3, y0, 18, 3, C.stone);
  st.px(x - 3, y0, 18, 1, C.stoneHi);
  for (const s of [x - 4, x + 10]) {
    st.box(s, y0 + 3, 6, 6, C.stoneLo, C.stone);
    st.px(s + 2, y0 + 5, 2, 2, C.ink);
  }
  st.px(x + 2, y0 + 4, 8, 3, C.stoneLo);
  st.px(x - 2, 80, 16, 4, C.stoneLo);
  st.px(x - 2, 80, 16, 1, C.stone);
}

export function torch(st: Stage, x: number, t: number): void {
  st.px(x - 1, 58, 2, 26, C.stoneLo);
  st.px(x - 4, 82, 8, 2, C.stone);
  st.px(x - 4, 55, 8, 3, C.stone);
  st.px(x - 5, 54, 10, 1, C.stoneHi);
  const f = Math.floor(t * 11);
  (
    [
      [9, 15, C.body],
      [7, 11, C.bright],
      [3, 7, C.goldHi],
    ] as const
  ).forEach(([w, h, c], k) => {
    for (let i = 0; i < h; i++) {
      const q = 1 - i / h,
        lean = Math.round(Math.sin(t * 7 + i * 0.55 + x) * (i / h) * 2.2);
      const ww = Math.max(
        1,
        Math.round(w * Math.sin(Math.min(1, q * 1.35) * 1.57) - hash(f + i * 3 + k * 9 + x) * 1.6),
      );
      st.px(x - ww / 2 + lean, 53 - i, ww, 1, c);
    }
  });
}

/** Wine-dark air with lights in it: `glow` is [x, y, radius, strength]. */
export function air(
  st: Stage,
  t: number,
  glow: readonly (readonly [x: number, y: number, r: number, strength: number])[] = [],
): void {
  st.dither(0, 0, st.w, 84, WINE, (x, y) => {
    let v = 0.05 + 0.2 * wave(x, y, t) + 0.06 * (y / 84);
    for (const [gx, gy, r, s] of glow) {
      const d = Math.hypot(x - gx, (y - gy) * 1.1) / r;
      if (d < 1) v += (1 - d) ** 2 * s;
    }
    return v;
  });
}

export function bubble(
  st: Stage,
  [x, y, w, h]: readonly [number, number, number, number],
  fill: string,
  edge: string,
  side: "left" | "right",
  p: number,
): void {
  if (p <= 0) return;
  const g = outBack(p),
    ww = Math.max(4, w * g),
    hh = Math.max(4, h * g);
  const bx = side === "left" ? x : x + w - ww,
    by = y + h - hh;
  const tx = side === "left" ? x + 6 : x + w - 11;
  st.box(bx, by, ww, hh, fill, edge);
  if (p < 0.6) return;
  for (let i = 0; i < 4; i++) {
    const at = side === "left" ? tx : tx + i;
    st.px(at - 1, y + h - 1 + i, 7 - i, 1, edge);
    st.px(at, y + h - 1 + i, 5 - i, 1, fill);
  }
}

// The specialists as they are drawn everywhere else (BlobAvatar.tsx), cut to art pixels: a
// body in a 100x100 box and where its face sits.
const BODIES = {
  orb: [
    "M50 12 C74 12 92 30 92 53 C92 76 74 92 50 92 C26 92 8 76 8 53 C8 30 26 12 50 12 Z",
    50,
    54,
  ],
  mochi: [
    "M50 20 C77 20 94 41 94 63 C94 81 79 89 50 89 C21 89 6 81 6 63 C6 41 23 20 50 20 Z",
    50,
    60,
  ],
  drop: [
    "M50 6 C57 22 89 43 89 64 C89 82 72 94 50 94 C28 94 11 82 11 64 C11 43 43 22 50 6 Z",
    50,
    66,
  ],
  ghost: [
    "M50 9 C74 9 89 27 89 50 V82 Q89 93 80 88 Q74 84 68 89 Q62 94 56 89 Q50 84 44 89 Q38 94 32 89 Q26 84 20 88 Q11 93 11 82 V50 C11 27 26 9 50 9 Z",
    50,
    48,
  ],
  cube: ["M35 13 H65 Q89 13 89 37 V67 Q89 91 65 91 H35 Q11 91 11 67 V37 Q11 13 35 13 Z", 50, 55],
} as const;
/** The front row at Motion's film, in the dark. */
const SHADOW: readonly [string, string, string] = ["#3a1218", "#1c0c10", "#0e0809"];

export type ActorShape = keyof typeof BODIES;
export type ActorTone = "sky" | "mint" | "peach" | "lilac" | "lemon" | "shadow";
export const toneOf = (tone: ActorTone): readonly [string, string, string] =>
  tone === "shadow" ? SHADOW : BLOB_TONES[tone];

const cut = new Map<string, HTMLCanvasElement>();
export function actorArt(shape: ActorShape, tone: ActorTone, size: number): HTMLCanvasElement {
  const key = `${shape} ${tone} ${size}`;
  const kept = cut.get(key);
  if (kept) return kept;
  const art = document.createElement("canvas");
  art.width = art.height = size;
  cut.set(key, art);
  const ctx = art.getContext("2d");
  if (!ctx) return art;
  ctx.scale(size / 100, size / 100);
  ctx.fill(new Path2D(BODIES[shape][0]));
  const img = ctx.getImageData(0, 0, size, size);
  const solid = Array.from({ length: size * size }, (_, i) => (img.data[i * 4 + 3] ?? 0) > 127);
  const on = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < size && y < size && solid[y * size + x] === true;
  const [hi, base, lo] = toneOf(tone);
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

export function actor(
  st: Stage,
  { shape, tone, size }: { shape: ActorShape; tone: ActorTone; size: number },
  x: number,
  foot: number,
  { face, blink, squash }: { face: "calm" | "happy" | "sleepy"; blink: boolean; squash: number },
): void {
  const w = size + squash * 2,
    h = size - squash,
    left = Math.round(x - w / 2),
    top = Math.round(foot - h * 0.93);
  st.ctx.drawImage(actorArt(shape, tone, size), left, top, w, h);
  const fx = Math.round(x + (BODIES[shape][1] / 100 - 0.5) * w),
    fy = Math.round(top + (BODIES[shape][2] / 100) * h);
  const gap = Math.max(3, Math.round(size * 0.14)),
    K = "#1b1424";
  for (const s of [-1, 1]) {
    const ex = fx + s * gap - 1;
    if (blink || face === "sleepy") st.px(ex, fy, 3, 1, K);
    else if (face === "happy") {
      st.px(ex, fy - 1, 1, 2, K);
      st.px(ex + 1, fy - 2, 1, 1, K);
      st.px(ex + 2, fy - 1, 1, 2, K);
    } else {
      st.px(ex, fy - 2, 2, 4, K);
      st.px(ex, fy - 2, 1, 1, "#ffffff");
    }
  }
  if (face === "happy") {
    st.px(fx - 1, fy + 3, 3, 1, K);
    st.px(fx, fy + 4, 1, 1, K);
  } else st.px(fx - 1, fy + 4, 2, 1, K);
}
