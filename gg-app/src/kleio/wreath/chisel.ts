// The Kleio mark as a chiselled surface, worked out from the app's own picture of it, so
// the call never carries a second drawing. The cuts are in that picture's own pixels.

import { clamp01 } from "../welcome/art";

/** The mark's picture (assets/kleio-mark.png). The cuts below and in the shader fit no other size. */
export const MARK_W = 381;
export const MARK_H = 360;
/** Empty room round it, for its edge to soften into. */
export const PAD = 12;
/** The middles of its two scrolls. */
export const EYES = [
  [52, 53],
  [328, 53],
] as const;

export interface Chiselled {
  /**
   * RGBA: which way each point leans (red, green), how far inside the edge it is (blue),
   * and which part it is in and how far along the light's path (alpha).
   */
  readonly data: Uint8Array;
  readonly w: number;
  readonly h: number;
}

const FAR = 1e9;
/** How far in from the edge the slope runs, in pixels. */
const SLOPE = 9;

/** Squared distance to the nearest zero along one line (Felzenszwalb's sweep), into `out`. */
function sweep(f: Float64Array, out: Float64Array, v: Int32Array, z: Float64Array): void {
  const n = f.length;
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s: number;
    do {
      s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]);
    } while (s <= z[k] && --k >= 0);
    v[++k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  for (let q = 0, j = 0; q < n; q++) {
    while (z[j + 1] < q) j++;
    out[q] = (q - v[j]) ** 2 + f[v[j]];
  }
}

/** How far each point is from the nearest one that is (or isn't) in the shape. */
function away(solid: Uint8Array, inside: 0 | 1, w: number, h: number): Float64Array {
  const grid = Float64Array.from(solid, (s) => (s === inside ? FAR : 0));
  const long = Math.max(w, h);
  const v = new Int32Array(long);
  const z = new Float64Array(long + 1);
  const column = new Float64Array(h);
  const swept = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) column[y] = grid[y * w + x];
    sweep(column, swept, v, z);
    for (let y = 0; y < h; y++) grid[y * w + x] = swept[y];
  }
  const row = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    sweep(grid.subarray(y * w, y * w + w), row, v, z);
    grid.set(row, y * w);
  }
  return grid.map(Math.sqrt);
}

/** One pass of a small blur, so the slopes have no steps in them. */
function soften(deep: Float64Array, w: number, h: number): Float64Array {
  const out = deep.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const beside = deep[i - 1] + deep[i + 1] + deep[i - w] + deep[i + w];
      const across = deep[i - w - 1] + deep[i - w + 1] + deep[i + w - 1] + deep[i + w + 1];
      out[i] = (deep[i] * 4 + beside * 2 + across) / 16;
    }
  return out;
}

/** How many steps from `seeds` to everywhere they reach through `open`; -1 where they don't. */
function trail(
  seeds: readonly number[],
  open: (i: number) => boolean,
  w: number,
  size: number,
): Int32Array {
  const far = new Int32Array(size).fill(-1);
  let edge = seeds;
  for (const i of edge) far[i] = 0;
  for (let d = 1; edge.length; d++) {
    const next: number[] = [];
    for (const i of edge)
      for (const j of [i - 1, i + 1, i - w, i + w])
        if (j >= 0 && j < size && far[j] < 0 && open(j)) {
          far[j] = d;
          next.push(j);
        }
    edge = next;
  }
  return far;
}

const most = (list: Int32Array): number => list.reduce((a, b) => Math.max(a, b), 1);

/** `pixels` is the mark's RGBA with PAD of empty room on every side. */
export function chiselled(pixels: Uint8ClampedArray, w: number, h: number): Chiselled {
  const size = w * h;
  const solid = new Uint8Array(size);
  for (let i = 0; i < size; i++) solid[i] = pixels[i * 4 + 3] > 127 ? 1 : 0;

  const beyond = away(solid, 0, w, h);
  let deep = away(solid, 1, w, h).map((d, i) => d - beyond[i]);
  deep = soften(soften(deep, w, h), w, h);

  const data = new Uint8Array(size * 4);
  const high = (i: number): number => {
    const t = clamp01(deep[i] / SLOPE);
    return (t - (t * t) / 2) * SLOPE;
  };
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      data[i * 4] = 127.5 + (127.5 * (high(i - 1) - high(i + 1))) / 2.4;
      data[i * 4 + 1] = 127.5 + (127.5 * (high(i + w) - high(i - w))) / 2.4;
      data[i * 4 + 2] = 255 * clamp01(0.5 + deep[i] / 56);
    }

  // Light starts in the scrolls' eyes, meets over the column, then runs down it.
  const spot = (x: number, y: number): number => (y + PAD) * w + x + PAD;
  const inShape = (i: number): boolean => solid[i] === 1;
  const scroll = trail(
    EYES.map(([x, y]) => spot(x, y)),
    inShape,
    w,
    size,
  );
  const shaft = trail(
    Array.from({ length: 160 }, (_, k) => spot(100 + k, 40)).filter(inShape),
    (i) => inShape(i) && scroll[i] < 0,
    w,
    size,
  );
  const long = most(scroll);
  const tall = most(shaft);
  let rim: number[] = [];
  for (let i = 0; i < size; i++)
    if (solid[i]) {
      data[i * 4 + 3] =
        scroll[i] >= 0 ? 134 + (121 * scroll[i]) / long : (120 * Math.max(0, shaft[i])) / tall;
      rim.push(i);
    }
  // Where the picture is empty, the nearest part's answer carries on, so no edge changes sides.
  const done = solid.slice();
  while (rim.length) {
    const next: number[] = [];
    for (const i of rim)
      for (const j of [i - 1, i + 1, i - w, i + w])
        if (j >= 0 && j < size && !done[j]) {
          done[j] = 1;
          data[j * 4 + 3] = data[i * 4 + 3];
          next.push(j);
        }
    rim = next;
  }
  return { data, w, h };
}

/** Reads the mark off the page. Throws where a picture can't be read back. */
export function readMark(img: HTMLImageElement): Chiselled {
  const paper = document.createElement("canvas");
  const w = (paper.width = MARK_W + PAD * 2);
  const h = (paper.height = MARK_H + PAD * 2);
  const ink = paper.getContext("2d", { willReadFrequently: true });
  if (!ink) throw new Error("no 2D canvas to read the mark with");
  ink.drawImage(img, PAD, PAD, MARK_W, MARK_H);
  return chiselled(ink.getImageData(0, 0, w, h).data, w, h);
}
