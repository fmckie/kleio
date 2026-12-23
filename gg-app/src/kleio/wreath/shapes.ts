// The shapes a call is drawn from: laurel leaves along two branches, flat rings with
// bevelled edges, and small round rubies. Numbers only; scene.ts hands them to the GPU.

import { hash } from "../welcome/art";

/** Column-major, as WebGL takes it. */
export type Mat3 = readonly number[];

const TURN = Math.PI * 2;

export function spinX(a: number): Mat3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [1, 0, 0, 0, c, s, 0, -s, c];
}

export function spinY(a: number): Mat3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c, 0, -s, 0, 1, 0, s, 0, c];
}

/** `a` after `b`. */
export function times3(a: Mat3, b: Mat3): Mat3 {
  return b.map((_, i) => {
    const row = i % 3;
    const col = i - row;
    return a[row] * b[col] + a[row + 3] * b[col + 1] + a[row + 6] * b[col + 2];
  });
}

// ── The laurel ──

const LONG = 22;
const WIDE = 10;
/** Leaves come in threes, this many times up each branch. */
const NODES = 16;

/** One leaf as a flat grid, bent into shape by the shader. */
export function leafGrid(): { points: Float32Array; faces: Uint16Array } {
  const points: number[] = [];
  const faces: number[] = [];
  for (let j = 0; j <= WIDE; j++) for (let i = 0; i <= LONG; i++) points.push(i / LONG, j / WIDE);
  for (let j = 0; j < WIDE; j++)
    for (let i = 0; i < LONG; i++) {
      const a = j * (LONG + 1) + i;
      const c = a + LONG + 1;
      faces.push(a, a + 1, c, a + 1, c + 1, c);
    }
  return { points: new Float32Array(points), faces: new Uint16Array(faces) };
}

export interface Leaf {
  /** How far up the branch, 0 to 1. */
  readonly along: number;
  /** Which branch: -1 is the left one. */
  readonly side: -1 | 1;
  /** Which way it points from the branch: -1 in, 1 out, 0 along it; 2 is a piece of stem. */
  readonly kind: -1 | 0 | 1 | 2;
  readonly size: number;
  /** Four numbers from 0 to 1 that make it its own leaf. */
  readonly chance: readonly [number, number, number, number];
}

export function laurel(): readonly Leaf[] {
  const all: Leaf[] = [];
  let n = 0;
  for (const side of [-1, 1] as const)
    for (let i = 0; i < NODES; i++)
      for (const kind of [-1, 1, 0] as const) {
        const along = (i + (kind ? 0 : 0.5)) / NODES;
        n += 5;
        all.push({
          along,
          side,
          kind,
          size: (kind ? 0.275 : 0.225) * (1 - 0.34 * along) * (0.88 + 0.24 * hash(n)),
          chance: [hash(n + 1), hash(n + 2), hash(n + 3), hash(n + 4)],
        });
      }
  for (const side of [-1, 1] as const)
    for (let i = -1; i < NODES; i++)
      all.push({ along: i / NODES, side, kind: 2, size: 0.18, chance: [0.5, 0.5, 0.5, 0.5] });
  return all;
}

/** Eight numbers a leaf: along, side, kind, size, chance. */
export const packLeaves = (leaves: readonly Leaf[]): Float32Array =>
  new Float32Array(leaves.flatMap((l) => [l.along, l.side, l.kind, l.size, ...l.chance]));

// ── The rings and the rubies: eight numbers a corner (place, direction, angle, radius) ──

export const CORNER = 8;

export interface Hoop {
  readonly from: number;
  readonly to: number;
  readonly deep: number;
  /** Teeth round its outside, and how tall they stand. */
  readonly teeth?: number;
  readonly tall?: number;
  /** Lines cut round its face. */
  readonly ticks: number;
}

/** The outer ring first: each hangs in the one before it. */
export const HOOPS: readonly Hoop[] = [
  { from: 0.482, to: 0.506, deep: 0.011, teeth: 90, tall: 0.013, ticks: 0 },
  { from: 0.414, to: 0.449, deep: 0.011, ticks: 120 },
  { from: 0.366, to: 0.381, deep: 0.017, ticks: 0 },
];
const BEVEL = 0.0035;
const ROUND_STEPS = 240;

type Vec3 = readonly [number, number, number];
type Spot = readonly [radius: number, z: number];

export function hoopShape({ from, to, deep, teeth = 0, tall = 0 }: Hoop): Float32Array {
  const out: number[] = [];
  const line: Spot[] = []; // angle, outer radius
  if (teeth) {
    const tooth = [
      [0, 0],
      [0.34, 0],
      [0.48, 1],
      [0.86, 1],
    ] as const;
    for (let i = 0; i < teeth; i++)
      for (const [at, up] of tooth) line.push([((i + at) / teeth) * TURN, to + up * tall]);
  } else for (let i = 0; i < ROUND_STEPS; i++) line.push([(i / ROUND_STEPS) * TURN, to]);

  const put = (a: number, [r, z]: Spot, n: Vec3): void => {
    out.push(Math.cos(a) * r, Math.sin(a) * r, z, ...n, a, r);
  };
  /** Two triangles from angle `a` to `b`, between one edge and the next. */
  const strip = (
    [a, b]: readonly [number, number],
    [near1, near2, far1, far2]: readonly [Spot, Spot, Spot, Spot],
    na: Vec3,
    nb: Vec3,
  ): void => {
    put(a, near1, na);
    put(b, near2, nb);
    put(a, far1, na);
    put(b, near2, nb);
    put(b, far2, nb);
    put(a, far1, na);
  };
  const facing = (t: number, s: number): Vec3 => [Math.cos(t) * s, Math.sin(t) * s, 0];
  const lean = (n: Vec3, z: number): Vec3 => [n[0] * 0.707, n[1] * 0.707, z * 0.707];

  const low = deep - BEVEL;
  line.forEach(([a, ra], i) => {
    const [next, rb] = line[(i + 1) % line.length];
    const b = i === line.length - 1 ? next + TURN : next;
    let na = facing(a, 1);
    let nb = facing(b, 1);
    if (teeth) {
      const x = Math.cos(b) * rb - Math.cos(a) * ra;
      const y = Math.sin(b) * rb - Math.sin(a) * ra;
      const long = Math.hypot(x, y);
      na = nb = [y / long, -x / long, 0];
    }
    const ia = facing(a, -1);
    const ib = facing(b, -1);
    const span = [a, b] as const;
    const inner = from + BEVEL;
    for (const z of [1, -1]) {
      const h = z * deep;
      const l = z * low;
      const flat: Vec3 = [0, 0, z];
      strip(
        span,
        [
          [inner, h],
          [inner, h],
          [ra - BEVEL, h],
          [rb - BEVEL, h],
        ],
        flat,
        flat,
      );
      strip(
        span,
        [
          [ra - BEVEL, h],
          [rb - BEVEL, h],
          [ra, l],
          [rb, l],
        ],
        lean(na, z),
        lean(nb, z),
      );
      strip(
        span,
        [
          [inner, h],
          [inner, h],
          [from, l],
          [from, l],
        ],
        lean(ia, z),
        lean(ib, z),
      );
    }
    strip(
      span,
      [
        [ra, low],
        [rb, low],
        [ra, -low],
        [rb, -low],
      ],
      na,
      nb,
    );
    strip(
      span,
      [
        [from, low],
        [from, low],
        [from, -low],
        [from, -low],
      ],
      ia,
      ib,
    );
  });
  return new Float32Array(out);
}

export const BEAD = 0.0165;

export function beadShape(size = BEAD): Float32Array {
  const [round, high] = [18, 12];
  const out: number[] = [];
  const put = (i: number, j: number): void => {
    const a = (i / round) * TURN;
    const b = (j / high) * Math.PI;
    const n = [Math.cos(a) * Math.sin(b), Math.sin(a) * Math.sin(b), Math.cos(b)];
    out.push(...n.map((x) => x * size), ...n, 0, 0);
  };
  const corners = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 0],
    [1, 1],
    [0, 1],
  ] as const;
  for (let j = 0; j < high; j++)
    for (let i = 0; i < round; i++) for (const [x, y] of corners) put(i + x, j + y);
  return new Float32Array(out);
}
