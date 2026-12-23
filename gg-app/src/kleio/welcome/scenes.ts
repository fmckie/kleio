// Six rooms of Kleio's temple, one per section, and the unveiling an update gets. Each scene is a pure function of time in
// seconds: it acts out once what the section does, then idles. Under reduced motion only the
// moment in SETTLED is drawn.

import type { WelcomeSection } from "../welcomeSeen";
import {
  C,
  VELVET,
  WINE,
  actor,
  actorArt,
  air,
  bayer,
  bubble,
  clamp01,
  column,
  hash,
  ledge,
  mark,
  mix,
  outBack,
  outCubic,
  prog,
  smooth,
  toneOf,
  torch,
  wave,
  type ActorShape,
  type ActorTone,
  type Stage,
} from "./art";

export type SceneName = WelcomeSection | "update";

/** When a scene has told its story, in seconds. */
export const SETTLED: Record<SceneName, number> = {
  chat: 5.2,
  code: 4.6,
  motion: 2.7,
  goals: 6,
  specialists: 3.05,
  voice: 3.3,
  update: 3.2,
};

const pillars = (st: Stage): void => {
  if (st.w >= 236) {
    column(st, 8);
    column(st, st.w - 20);
  }
};

// ── Chat: you ask and drop in photos; the column answers ──
function photo(st: Stage, x: number, y: number, kind: number): void {
  st.px(x + 1, y + 1, 20, 17, C.side);
  st.px(x, y, 20, 17, C.bone);
  st.px(x + 2, y + 2, 16, 11, [C.lapis, C.body, C.gold][kind] ?? C.gold);
  if (kind === 0) {
    st.px(x + 12, y + 3, 3, 3, C.goldHi);
    for (let i = 0; i < 6; i++) st.px(x + 7 - i, y + 7 + i, 1 + i * 2, 1, "#3a4560");
  }
  if (kind === 1) {
    st.px(x + 4, y + 4, 12, 2, C.goldHi);
    for (let i = 0; i < 4; i++) st.px(x + 4 + i * 3.5, y + 6, 2, 6, C.goldHi);
    st.px(x + 3, y + 12, 14, 1, C.goldHi);
  }
  if (kind === 2) {
    st.disc(x + 10, y + 8, 4, C.goldHi);
    st.px(x + 2, y + 9, 16, 4, C.ring);
    st.px(x + 5, y + 10, 5, 1, C.goldHi);
  }
}
function sceneChat(st: Stage, t: number): void {
  const cx = st.cx,
    talk = prog(t, 2.2, 2.5),
    pulse = t > 2.2 && t < 4.4 ? 0.14 * Math.abs(Math.sin(t * 7)) : 0.03 * Math.sin(t * 1.6);
  air(st, t, [
    [cx - 66, 50, 58, 0.18 + talk * 0.24 + pulse],
    [cx + 50, 26, 60, 0.16 * prog(t, 0.3, 0.8)],
  ]);
  pillars(st);
  ledge(st);
  st.box(cx - 91, 77, 50, 8, C.stone, C.ink);
  st.px(cx - 89, 78, 46, 1, C.stoneHi);
  mark(st, cx - 87, 37, prog(t, 0.1, 0.5) * 0.45 + talk * 0.55);
  // On the iPhone your words sit further in, clear of the close button.
  const ask = cx + (st.w < 236 ? -24 : 2);
  bubble(st, [ask, 6, 86, 25], C.body, C.ink, "right", prog(t, 0.35, 0.65));
  st.words(ask + 7, 12, [12, 7, 16, 9, 14], C.bone, prog(t, 0.65, 1.15));
  st.words(ask + 7, 18, [8, 18, 6, 11], C.bone, prog(t, 1.15, 1.55));
  st.words(ask + 7, 24, [15, 9], C.blush, prog(t, 1.55, 1.75));
  [0, 1, 2].forEach((k) => {
    const p = prog(t, 1.5 + k * 0.16, 1.85 + k * 0.16);
    if (p > 0)
      photo(
        st,
        cx + 32 + k * 17,
        41 +
          (k % 2) * 4 -
          (1 - p * p) * 50 -
          Math.sin(prog(t, 1.85 + k * 0.16, 2.05 + k * 0.16) * Math.PI) * 4,
        k,
      );
  });
  bubble(st, [cx - 38, 36, 64, 41], C.bone, C.ink, "left", prog(t, 2.3, 2.6));
  st.words(cx - 31, 42, [19, 13], C.body, prog(t, 2.6, 2.9), 3);
  [0, 1, 2].forEach((k) => {
    const a = 2.95 + k * 0.42,
      y = 50 + k * 7;
    if (t > a) {
      st.px(cx - 31, y, 1, 2, "#2f7a55");
      st.px(cx - 30, y + 1, 1, 2, "#2f7a55");
      st.px(cx - 29, y - 1, 1, 3, "#2f7a55");
      st.px(cx - 28, y - 2, 1, 2, "#2f7a55");
    }
    st.words(
      cx - 24,
      y,
      [
        [14, 9, 12],
        [8, 17, 7],
        [18, 11],
      ][k] ?? [],
      C.stoneLo,
      prog(t, a, a + 0.36),
    );
  });
  if (t > 4.3 && Math.floor(t * 2) % 2) st.px(cx - 31, 71, 2, 3, C.body);
}

// ── Code: lines carved into a stone tablet; the broken one is recut and stamped ──
const LINES: readonly (readonly [
  indent: number,
  widths: readonly number[],
  hues: readonly string[],
])[] = [
  [0, [14, 20, 6], [C.blush, C.bone, C.boneLo]],
  [4, [10, 26], [C.lapis, C.gold]],
  [4, [16, 9, 13], [C.bone, C.blush, C.bone]],
  [8, [22, 15], [C.gold, C.bone]],
  [8, [12, 24, 8], [C.bone, C.bone, C.bone]],
  [4, [7, 18], [C.blush, C.lapis]],
  [4, [20, 12, 14], [C.bone, C.gold, C.boneLo]],
  [0, [6], [C.blush]],
];
function sceneCode(st: Stage, t: number): void {
  const cx = st.cx,
    stamp = prog(t, 3.35, 3.5),
    shake = t > 3.5 && t < 3.62 ? 1 : 0;
  const fl = 0.05 * Math.sin(t * 9) + 0.04 * Math.sin(t * 13.7);
  air(st, t, [
    [cx - 80, 46, 52, 0.44 + fl],
    [cx + 80, 46, 52, 0.44 - fl],
    [cx, 40, 90, 0.1],
  ]);
  pillars(st);
  ledge(st);
  torch(st, cx - 79, t);
  torch(st, cx + 79, t + 3);
  const x = cx - 58,
    y = 6 + shake;
  [14, 9, 6, 4, 3, 2, 1, 0].forEach((inset, i) =>
    st.px(x + inset, y + i, 116 - inset * 2, 1, i ? C.stone : C.stoneHi),
  );
  st.px(x, y + 8, 116, 71, C.stone);
  st.px(x, y + 8, 1, 71, C.stoneHi);
  st.px(x + 115, y + 8, 1, 71, C.stoneLo);
  st.box(x + 5, y + 7, 106, 67, "#1b1517", C.ink);
  st.px(x + 7, y + 73, 102, 1, C.stoneHi);
  const pens: [number, number][] = [];
  LINES.forEach(([indent, widths, colors], i) => {
    const a = 0.3 + i * 0.2,
      p = prog(t, a, a + 0.2),
      ly = y + 13 + i * 7;
    if (p > 0) st.px(x + 9, ly, 2, 2, C.stoneLo);
    let hues = colors,
      q = p;
    if (i === 4) {
      if (t > 2.05) hues = [C.bright];
      if (t > 2.6) {
        hues = [C.done];
        q = prog(t, 2.65, 3.15);
      }
    }
    const end = st.words(x + 15 + indent, ly, widths, hues, q);
    if (i === 4 && t > 2.05 && t < 2.6) {
      for (let k = 0; k < 46; k += 2) st.px(x + 23 + k, ly + 3 + ((k / 2) % 2), 1, 1, C.bright);
      st.px(x + 21, ly, 50 * prog(t, 2.35, 2.6), 2, C.bone);
    }
    if ((p > 0 && p < 1) || (i === 4 && t > 2.65 && t < 3.15)) pens.push([end, ly]);
  });
  const pen = pens[pens.length - 1];
  if (pen) {
    const [px, py] = pen,
      tap = Math.floor(t * 18) % 2;
    for (let i = 0; i < 9; i++)
      st.px(px + 2 + i + tap, py - 1 - i - tap, 2, 2, i < 4 ? C.boneLo : C.gold);
    for (let k = 0; k < 7; k++) {
      const f = (t * 3.1 + hash(k)) % 1;
      st.px(
        px + (hash(k + 40) - 0.4) * 22 * f,
        py - 6 * f + 22 * f * f,
        1,
        1,
        f < 0.5 ? C.goldHi : C.bright,
      );
    }
  }
  if (stamp > 0) {
    const sx = x + 95,
      sy = y + 60,
      r = 11 + Math.round((1 - stamp) * 10);
    st.disc(sx, sy, r, C.ink);
    st.disc(sx, sy, r - 1, C.done);
    st.disc(sx, sy, r - 3, "#2f7a55");
    for (let i = 0; i < 4; i++) st.px(sx - 5 + i, sy - 1 + i, 2, 2, C.bone);
    for (let i = 0; i < 6; i++) st.px(sx - 1 + i, sy + 1 - i, 2, 2, C.bone);
    const b = prog(t, 3.5, 3.95);
    if (b > 0 && b < 1)
      for (let k = 0; k < 12; k++)
        st.px(
          sx + Math.cos(k * 0.524) * (11 + b * 15),
          sy + Math.sin(k * 0.524) * (11 + b * 15),
          2,
          2,
          k % 2 ? C.goldHi : C.done,
        );
  } else if (!pen && t > 0.2 && Math.floor(t * 2) % 2) st.px(x + 15, y + 69, 3, 2, C.bone);
}

// ── Motion: curtains part on a small film of three shots ──
function shotTitle(st: Stage, t: number): void {
  st.dither(0, 0, 108, 61, WINE, (x, y) => {
    const a = Math.atan2(y - 32, x - 54),
      ray = Math.floor((a / Math.PI) * 9 + t * 0.9 + 40) % 2;
    return (ray ? 0.74 : 0.5) - Math.hypot(x - 54, y - 32) / 210;
  });
  const drop = outBack(prog(t, 0.05, 0.45));
  mark(st, 33, Math.round(-42 + drop * 51), 1);
  st.px(54 - 30 * prog(t, 0.45, 0.8), 54, 60 * prog(t, 0.45, 0.8), 2, C.goldHi);
}
export const ROCKET = [
  "....#....",
  "...###...",
  "...###...",
  "..#####..",
  "..#bbb#..",
  "..#bbb#..",
  "..#####..",
  "..#####..",
  ".r#####r.",
  "rr#####rr",
  "rr#####rr",
  "r..ddd..r",
];
function shotRocket(st: Stage, t: number): void {
  st.dither(
    0,
    0,
    108,
    61,
    ["#0c090a", "#14101c", "#1f1830", "#33254a", "#5a3560"],
    (x, y) => y / 90 + 0.12 * wave(x, y, t),
  );
  for (let i = 0; i < 40; i++) {
    const v = 20 + hash(i) * 70;
    st.px(
      hash(i + 50) * 108,
      (hash(i + 90) * 61 + t * v) % 61,
      1,
      1 + Math.floor(v / 30),
      i % 3 ? C.boneLo : C.bone,
    );
  }
  st.disc(54, 96 + t * 16, 50, C.sideHi);
  st.circle(54, 96 + t * 16, 50, C.bright);
  const up = outCubic(prog(t, 0, 1.1)),
    rx = 49 + Math.round(Math.sin(t * 5)),
    ry = Math.round(62 - up * 46);
  for (let i = 0; i < 26; i++) {
    const w = Math.max(1, 7 - i * 0.22 + (hash(Math.floor(t * 14) + i) - 0.5) * 3);
    st.px(
      rx + 4.5 - w / 2,
      ry + 12 + i,
      w,
      1,
      i < 5 ? C.goldHi : i < 12 ? C.bright : i % 2 ? C.body : C.ring,
    );
  }
  st.sprite(ROCKET, rx, ry, { "#": C.bone, b: C.lapis, r: C.body, d: C.stoneLo });
}
function shotApp(st: Stage, t: number): void {
  st.dither(
    0,
    0,
    108,
    61,
    [C.gold, "#d8bd86", C.goldHi, "#fbf4e2"],
    (x, y) => 0.9 - Math.hypot(x - 40, y - 20) / 120,
  );
  const y = Math.round(66 - outBack(prog(t, 0, 0.4)) * 60);
  st.box(38, y, 32, 70, C.stoneDark, C.ink);
  st.px(41, y + 5, 26, 60, C.void);
  st.px(50, y + 2, 8, 1, C.stone);
  [0, 1, 2].forEach((k) => {
    const p = outCubic(prog(t, 0.4 + k * 0.1, 0.65 + k * 0.1));
    if (p > 0) {
      st.px(43, y + 9 + k * 12 + (1 - p) * 14, 22, 9, k === 1 && t > 1.0 ? C.body : C.stoneLo);
      st.px(45, y + 12 + k * 12 + (1 - p) * 14, 10, 1, C.bone);
      st.px(45, y + 14 + k * 12 + (1 - p) * 14, 15, 1, C.boneLo);
    }
  });
  const c = outCubic(prog(t, 0.6, 1.0)),
    mx = 92 - c * 32,
    my = 54 - c * 27;
  const tap = prog(t, 1.0, 1.3);
  if (tap > 0 && tap < 1) st.circle(mx, my, 3 + tap * 12, C.bright, 0, 1, 2);
  for (let i = 0; i < 7; i++) {
    st.px(mx - 1, my + i - 1, i + 3, 1, C.ink);
    st.px(mx, my + i, i + 1, 1, "#ffffff");
  }
  if (t > 1.05)
    for (let k = 0; k < 22; k++) {
      const f = t - 1.05;
      st.px(
        54 + (hash(k) - 0.5) * 190 * f,
        30 - hash(k + 9) * 80 * f + 110 * f * f,
        2,
        2,
        [C.body, C.done, C.lapis, C.bright][k % 4] ?? C.body,
      );
    }
}
const SHOTS = [
  { draw: shotTitle, light: C.blush, lum: 0.42 },
  { draw: shotRocket, light: C.lapis, lum: 0.24 },
  { draw: shotApp, light: C.goldHi, lum: 0.62 },
] as const;
const shot = (n: number): (typeof SHOTS)[number] => SHOTS[n % 3] ?? SHOTS[0];
/** How long each shot lasts. */
const SHOT = 1.7;
function sceneMotion(st: Stage, t: number): void {
  const cx = st.cx,
    open = smooth(prog(t, 0.35, 1.35)),
    film = Math.max(0, t - 0.75);
  st.px(0, 0, st.w, 84, C.void);
  const { ctx } = st;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - 54, 15, 108, 61);
  ctx.clip();
  ctx.translate(cx - 54, 15);
  const n = Math.floor(film / SHOT),
    local = film - n * SHOT,
    iris = prog(local, SHOT - 0.3, SHOT);
  shot(n).draw(st, local + (n ? 0.3 : 0));
  if (iris > 0) {
    ctx.save();
    ctx.beginPath();
    const r = iris * iris * 66;
    for (let y = 0; y < 61; y++) {
      const h = Math.round(Math.sqrt(Math.max(0, r * r - (y - 30) ** 2)));
      if (h) ctx.rect(54 - h, y, h * 2, 1);
    }
    ctx.clip();
    shot(n + 1).draw(st, local - (SHOT - 0.3));
    ctx.restore();
  }
  ctx.restore();
  st.px(cx - 56, 13, 112, 2, C.gold);
  st.px(cx - 56, 76, 112, 2, C.gold);
  st.px(cx - 56, 13, 2, 65, C.gold);
  st.px(cx + 54, 13, 2, 65, C.gold);
  ledge(st);
  // The film's light on the boards.
  const lum = shot(n).lum * open;
  for (let y = 85; y < 92; y++)
    for (let x = cx - 74; x < cx + 74; x++)
      if (lum * (1 - Math.abs(x - cx) / 76) * (1 - (y - 85) / 12) > bayer(x, y))
        st.px(x, y, 1, 1, shot(n).light);
  const edge = Math.round(cx - open * 57),
    folds = 0.42 + open * 0.34,
    sway = Math.sin(t * 1.3) * 0.5;
  const cloth = (x: number, y: number): number =>
    0.46 + 0.42 * Math.sin(x * folds + Math.sin(y * 0.05 + sway) * 0.7) - (y / 84) * 0.12;
  if (edge > 0) st.dither(0, 6, edge, 78, VELVET, cloth);
  st.dither(st.w - edge, 6, edge, 78, VELVET, (x, y) => cloth(st.w - x, y));
  for (const s of [0, st.w - edge]) {
    st.px(s, 81, edge, 2, C.gold);
    st.px(s, 83, edge, 1, C.side);
  }
  for (let x = 0; x < st.w; x++) {
    const d = 10 + Math.round(5 * Math.abs(Math.sin(((x - cx) * Math.PI) / 24)));
    st.px(x, d, 1, 2, x % 2 ? C.goldHi : C.gold);
    st.px(x, d + 2, 1, 1, C.side);
  }
  st.dither(0, 0, st.w, 15, VELVET, (x, y) =>
    y >= 10 + Math.round(5 * Math.abs(Math.sin(((x - cx) * Math.PI) / 24)))
      ? null
      : 0.62 + 0.3 * Math.sin(x * 0.52) - y * 0.02,
  );
  // The front row.
  FRONT_ROW.forEach(([dx, shape], i) => {
    if (Math.abs(dx) > st.cx + 6) return;
    const bob = Math.sin(t * 2.4 + i * 1.7) > 0.6 ? 1 : 0;
    ctx.drawImage(actorArt(shape, "shadow", 24), cx + dx - 12, 84 - bob);
  });
}
const FRONT_ROW: readonly (readonly [dx: number, shape: ActorShape])[] = [
  [-104, "mochi"],
  [-82, "ghost"],
  [-60, "orb"],
  [60, "drop"],
  [82, "cube"],
  [104, "mochi"],
];

// ── Goals: a temple raised overnight by a small crew ──
const NIGHT = ["#0c090a", "#120a10", "#1b0e18", "#281322", "#3a182b", "#4e1c30"];
const DAWN = ["#4a1230", "#8c1a34", "#c8283a", "#ff5c69", "#ffa183", "#f1e4c3"];
function sceneGoals(st: Stage, t: number): void {
  const cx = st.cx,
    d = Math.round(smooth(prog(t, 1.4, 4.3)) * 16) / 16,
    ramp = NIGHT.map((c, i) => mix(c, DAWN[i] ?? c, d));
  const sunY = 100 - outCubic(prog(t, 2.2, 4.6)) * 62;
  st.dither(0, 0, st.w, 84, ramp, (x, y) => {
    const s = Math.hypot(x - cx, y - sunY),
      ray = Math.sin(Math.atan2(y - sunY, x - cx) * 14 + t * 0.35) > 0.2 ? 0.1 : 0;
    return (
      (y / 84) ** 1.4 * 0.7 +
      0.12 * wave(x, y, t * 0.6) +
      d * (Math.max(0, 1 - s / 90) * 0.42 + ray * Math.max(0, 1 - s / 130))
    );
  });
  for (let i = 0; i < 44; i++)
    if (hash(i + 5) > d * 1.15 && Math.sin(t * (1 + hash(i) * 3) + i) > -0.6)
      st.px(hash(i + 20) * st.w, hash(i + 60) * 56, 1, 1, i % 4 ? C.boneLo : C.bone);
  if (d < 1) {
    const mx = Math.round(st.w * 0.17),
      my = 15 + d * 70;
    st.disc(mx, my, 7, C.goldHi);
    st.disc(mx + 3, my - 2, 6, mix("#120a10", "#8c1a34", d));
  }
  if (d > 0) {
    st.disc(cx, sunY, 25, "#ffd9a0");
    st.disc(cx, sunY, 22, "#fff4dc");
  }
  for (let x = 0; x < st.w; x++) {
    const h = 11 + 7 * Math.sin(x * 0.031 + 1) + 3 * Math.sin(x * 0.09);
    st.px(x, 84 - h, 1, h, mix("#160c12", "#5a1428", d));
    const g = 5 + 4 * Math.sin(x * 0.05 + 4);
    st.px(x, 84 - g, 1, g, mix("#0e0809", "#330c18", d));
  }
  ledge(st);
  const hi = mix("#8a7f82", "#fff6f0", d),
    mid = mix("#5e5557", "#e6cfca", d),
    lo = mix("#3a3334", "#a4807f", d);
  const drop = (at: number): number | null => {
    const p = prog(t, at - 0.22, at);
    return p <= 0 ? null : (1 - p * p) * -34;
  };
  const puff = (x: number, y: number, w: number, at: number): void => {
    const p = prog(t, at, at + 0.3);
    if (p > 0 && p < 1)
      for (const s of [-1, 1])
        for (let k = 0; k < 3; k++)
          st.px(x + w / 2 + s * (w / 2 + p * (4 + k * 3)), y - 1 - p * k * 2, 1, 1, hi);
  };
  const slab = (x: number, y: number, w: number, h: number, at: number): void => {
    const o = drop(at);
    if (o === null) return;
    st.px(x, y + o, w, h, mid);
    st.px(x, y + o, w, 1, hi);
    st.px(x, y + o + h - 1, w, 1, lo);
    puff(x, y + h, w, at);
  };
  (
    [
      [50, 81],
      [46, 78],
      [42, 75],
    ] as const
  ).forEach(([h, y], i) => slab(cx - h, y, h * 2, 3, 0.35 + i * 0.12));
  for (let row = 0; row < 4; row++)
    for (let i = 0; i < 6; i++) {
      const at = 0.85 + row * 0.5 + [0, 5, 1, 4, 2, 3].indexOf(i) * 0.075,
        o = drop(at),
        x = cx - 36 + i * 13,
        y = 67 - row * 8;
      if (o === null) continue;
      st.px(x, y + o, 7, 8, mid);
      st.px(x + 1, y + o, 1, 8, hi);
      st.px(x + 3, y + o, 1, 8, hi);
      st.px(x + 6, y + o, 1, 8, lo);
      st.px(x + 4, y + o, 1, 8, lo);
      if (row === 3) st.px(x - 1, y + o, 9, 2, hi);
    }
  slab(cx - 42, 37, 84, 6, 3.15);
  const po = drop(3.5);
  if (po !== null) {
    for (let i = 0; i < 13; i++) {
      const h = 3 + i * 3.1;
      st.px(cx - h, 24 + i + po, h * 2, 1, i > 10 ? hi : mid);
      st.px(cx - h, 24 + i + po, 3, 1, hi);
      st.px(cx + h - 3, 24 + i + po, 3, 1, lo);
    }
    st.disc(cx, 32 + po, 3, C.body);
  }
  const f = prog(t, 3.75, 4.05);
  if (f > 0) {
    st.px(cx, 24 - 17 * f, 1, 17 * f, C.gold);
    if (f === 1)
      for (let i = 0; i < 17; i++) {
        const w = Math.round(Math.sin(t * 6 - i * 0.55) * (i / 17) * 1.8);
        st.px(cx + 1 + i, 7 + w, 1, 8, i % 6 < 3 ? C.goldHi : "#e2cf9f");
        st.px(cx + 1 + i, 14 + w, 1, 1, C.gold);
        if (i > 5 && i < 11) st.px(cx + 1 + i, 9 + w, 1, 4, C.body);
      }
  }
  // The crew: stone in, empty-handed out, then a cheer.
  const done = prog(t, 3.7, 4.2);
  (["sky", "mint", "lemon", "lilac"] as const).forEach((tone, k) => {
    const s = k % 2 ? 1 : -1,
      ph = (Math.min(t, 3.7) * 0.42 + k * 0.27) % 1,
      inward = ph < 0.5,
      far = 1 - Math.abs(ph * 2 - 1);
    const walkX = cx + s * (52 + (1 - far) * (st.cx - 40)),
      x = Math.round(walkX + (cx + s * (60 + Math.floor(k / 2) * 14) - walkX) * smooth(done));
    const hop =
      done === 1
        ? Math.round(Math.max(0, Math.sin(t * 7 + k * 1.3)) * 5)
        : Math.floor(t * 9 + k) % 2;
    const [h, b, l] = toneOf(tone),
      y = 78 - hop;
    st.px(x - 3, y, 8, 5, b);
    st.px(x - 2, y - 1, 6, 7, b);
    st.px(x - 2, y, 2, 1, h);
    st.px(x - 2, y + 5, 6, 1, l);
    st.px(x - s * 1, y + 2, 1, 2, C.ink);
    st.px(x - s * 1 + 2, y + 2, 1, 2, C.ink);
    if (inward && done === 0) {
      st.px(x - 3, y - 7, 8, 6, mid);
      st.px(x - 3, y - 7, 8, 1, hi);
    }
  });
}

// ── Specialists: the day passes overhead and each does its job when its hour comes ──
const TEAM: readonly (readonly [shape: ActorShape, tone: ActorTone, size: number, high: number])[] =
  [
    ["mochi", "mint", 25, 9],
    ["ghost", "lilac", 26, 13],
    ["orb", "sky", 33, 17],
    ["drop", "peach", 26, 13],
    ["cube", "lemon", 24, 9],
  ];
const PROPS: readonly ((st: Stage, x: number, y: number) => void)[] = [
  (st, x, y) => {
    st.box(x - 6, y - 4, 13, 10, C.bone, C.ink);
    for (let i = 0; i < 5; i++) {
      st.px(x - 5 + i, y - 3 + i, 1, 1, C.body);
      st.px(x + 5 - i, y - 3 + i, 1, 1, C.body);
    }
  },
  (st, x, y) => {
    st.box(x - 6, y - 5, 13, 11, C.bone, C.ink);
    [3, 5, 7].forEach((h, i) =>
      st.px(x - 4 + i * 3, y + 4 - h, 2, h, [C.lapis, C.gold, C.body][i]),
    );
  },
  (st, x, y) => {
    st.box(x - 8, y - 5, 17, 12, C.bone, C.ink);
    st.px(x - 6, y - 3, 13, 2, C.body);
    st.px(x - 6, y + 1, 5, 4, C.lapis);
    st.words(x + 1, y + 1, [6], C.stone, 1, 1);
    st.words(x + 1, y + 3, [5], C.stone, 1, 1);
  },
  (st, x, y) => {
    st.box(x - 5, y - 6, 11, 13, C.bone, C.ink);
    [0, 1, 2].forEach((k) => {
      st.px(x - 3, y - 4 + k * 3, 2, 2, "#2f7a55");
      st.px(x, y - 4 + k * 3, 4, 1, C.stone);
    });
  },
  (st, x, y) => {
    st.disc(x, y, 6, C.ink);
    st.disc(x, y, 5, C.goldHi);
    st.px(x, y - 3, 1, 4, C.ink);
    st.px(x, y, 3, 1, C.body);
  },
];
function sceneTeam(st: Stage, t: number): void {
  const cx = st.cx,
    gap = st.w >= 236 ? 40 : 35,
    start = 0.9,
    lap = 4.2,
    run = Math.max(0, t - start),
    n = Math.floor(run / lap),
    q = (run / lap) % 1;
  const sx = cx - gap * 2.6 + q * gap * 5.2,
    sy = 9 + Math.round(((sx - cx) / (gap * 2.6)) ** 2 * 11),
    night = n % 2 === 1,
    up = t > start;
  air(st, t, [
    [cx, 60, 110, 0.14],
    [sx, sy, 58, !up ? 0 : night ? 0.22 : 0.5],
  ]);
  for (let x = -gap * 2.6; x < gap * 2.6; x += 5)
    st.px(cx + x, 9 + Math.round((x / (gap * 2.6)) ** 2 * 11), 1, 1, C.sideHi);
  if (up) {
    st.disc(sx, sy, 5, night ? C.bone : C.goldHi);
    if (night) st.disc(sx + 2, sy - 1, 4, C.sideHi);
    else
      for (let k = 0; k < 8; k++)
        st.px(sx + Math.cos(k * 0.785 + t) * 8, sy + Math.sin(k * 0.785 + t) * 8, 1, 1, C.goldHi);
  }
  pillars(st);
  ledge(st);
  TEAM.forEach(([shape, tone, size, high], i) => {
    const x = cx + (i - 2) * gap,
      rise = outBack(prog(t, 0.1 + Math.abs(i - 2) * 0.13, 0.5 + Math.abs(i - 2) * 0.13));
    const at = start + lap * ((i - 2 + 2.6) / 5.2),
      since = t < at ? -1 : (t - at) % lap;
    const busy = since >= 0 && since < 1.5,
      hop = busy ? Math.round(Math.abs(Math.sin(prog(since, 0, 0.5) * Math.PI)) * 6) : 0;
    const pop = busy ? outBack(prog(since, 0.1, 0.35)) : 0,
      foot = 84 - high * clamp01(rise);
    if (rise <= 0) return;
    const by = Math.round(foot + (1 - rise) * 24 - hop);
    if (pop > 0) PROPS[i]?.(st, x, Math.round(by - size * 0.93 + 8 - pop * 17));
    actor(st, { shape, tone, size }, x, by, {
      face: busy ? "happy" : night && i % 2 ? "sleepy" : "calm",
      blink: (t * 0.7 + i * 0.37) % 1.9 < 0.07,
      squash: since > 0.5 && since < 0.6 ? 1 : 0,
    });
    st.box(x - 13, foot, 26, 86 - foot, C.stone, C.ink);
    st.px(x - 11, foot + 1, 22, 1, C.stoneHi);
    st.px(x - 11, foot + 4, 22, 1, C.stoneLo);
    st.px(x - 11, foot + 2, 22, 1, busy ? C.bright : C.stone);
  });
}

// ── Voice: two sides of a conversation around the instrument ──
const ARCS: readonly (readonly [start: number, length: number])[] = [
  [8, 38],
  [60, 7],
  [94, 66],
  [186, 24],
  [222, 4],
  [250, 72],
  [336, 13],
];
function sceneVoice(st: Stage, t: number): void {
  const cx = st.cx,
    cy = 43,
    turn = (((t - 0.6) % 4.6) + 4.6) % 4.6,
    on = prog(t, 0.5, 0.8);
  const you = on * smooth(prog(turn, 0, 0.2)) * (1 - smooth(prog(turn, 1.6, 1.85))),
    she = on * smooth(prog(turn, 2, 2.25)) * (1 - smooth(prog(turn, 4.2, 4.5)));
  const beat = (s: number): number =>
    Math.abs(Math.sin(t * 6.1 + s) * Math.sin(t * 2.7 + s * 2) * 0.7) +
    0.3 * Math.abs(Math.sin(t * 13 + s));
  const level = she * (0.35 + 0.65 * beat(0));
  air(st, t, [
    [cx, cy, 78 + level * 16, 0.26 + level * 0.3],
    [cx - 84, cy, 60, you * 0.2],
  ]);
  ledge(st);
  for (let i = 0; i < Math.floor((st.cx - 42) / 4); i++)
    for (const s of [-1, 1]) {
      const amt = s < 0 ? you : she,
        fade = Math.exp(-i / 13),
        h = 1 + Math.round(amt * fade * 26 * (0.25 + 0.75 * beat(i * 0.8 + s)));
      st.px(
        cx + s * (44 + i * 4) - 1,
        cy - h,
        2,
        h * 2,
        amt > 0.05 ? (s < 0 ? C.lapis : i < 5 ? C.blush : i < 11 ? C.bright : C.body) : C.stoneLo,
      );
    }
  const r = Math.round((19 + level * 4) * outBack(prog(t, 0.05, 0.5)));
  if (r > 2) {
    st.dither(
      cx - r,
      cy - r,
      r * 2 + 1,
      r * 2 + 1,
      ["#1d060a", "#5e101d", "#b31d30", "#ff5c69", "#ffa39e", "#f7f0e8"],
      (x, y) => {
        const dx = (x - cx) / r,
          dy = (y - cy) / r,
          d = dx * dx + dy * dy;
        if (d > 1) return null;
        const lift =
          Math.sin(dy * 5.5 + Math.sin(dx * 2.6 + t * 1.7) * 1.5 - t * 2.6) * (0.07 + level * 0.26);
        return (
          0.12 +
          Math.sqrt(1 - d) * 0.42 +
          Math.max(0, 0.45 - Math.hypot(dx + 0.35, dy + 0.4)) * 0.7 +
          lift
        );
      },
    );
  }
  const g = outCubic(prog(t, 0.2, 0.9));
  for (let i = 0; i < 72 * g; i++) {
    const a = (i / 72) * 6.283 - 1.571 + t * 0.05,
      big = i % 6 === 0;
    st.px(
      cx + Math.cos(a) * 37,
      cy + Math.sin(a) * 37,
      big ? 2 : 1,
      big ? 2 : 1,
      big ? C.bone : C.boneLo,
    );
  }
  ARCS.forEach(([a, len]) => {
    const o = t * 0.05;
    st.circle(
      cx,
      cy,
      32,
      C.blush,
      (((a / 360 - o) % 1) + 1) % 1,
      ((((a / 360 - o) % 1) + 1) % 1) + (len / 360) * g,
    );
  });
  if (she > 0.2)
    for (let k = 0; k < 2; k++) {
      const p = (t * 0.9 + k * 0.5) % 1;
      st.circle(cx, cy, r + p * 12, p < 0.5 ? C.bright : C.ring, 0, 1);
    }
}

// ── What's new: two helpers pull the cloth away, and the column stands there lit ──
function sceneUpdate(st: Stage, t: number): void {
  const cx = st.cx,
    off = smooth(prog(t, 1.1, 1.9)),
    lit = smooth(prog(t, 1.45, 2.2)),
    breath = 0.03 * Math.sin(t * 1.7);
  st.dither(0, 0, st.w, 84, WINE, (x, y) => {
    const d = Math.hypot(x - cx, (y - 54) * 1.1),
      ray = Math.sin(Math.atan2(y - 54, x - cx) * 12 + t * 0.3) > 0.25 ? 0.15 : 0;
    return (
      0.05 +
      0.2 * wave(x, y, t) +
      0.06 * (y / 84) +
      0.12 * Math.max(0, 1 - d / 80) +
      lit * ((0.5 + breath) * Math.max(0, 1 - d / 100) ** 2 + ray * Math.max(0, 1 - d / 125))
    );
  });
  pillars(st);
  ledge(st);
  st.box(cx - 31, 76, 62, 9, C.stone, C.ink);
  st.px(cx - 29, 77, 58, 1, C.stoneHi);
  mark(st, cx - 21, 36, 0.1 + 0.9 * lit);
  const burst = prog(t, 1.75, 2.5);
  if (burst > 0 && burst < 1)
    for (let k = 0; k < 18; k++) {
      const r = 24 + outCubic(burst) * (22 + hash(k) * 22);
      st.px(
        cx + Math.cos(k * 0.349) * r,
        54 + Math.sin(k * 0.349) * r * 0.8,
        burst < 0.6 ? 2 : 1,
        burst < 0.6 ? 2 : 1,
        k % 3 ? C.goldHi : C.bright,
      );
    }
  if (lit === 1)
    GLINTS.forEach(([dx, y], k) => {
      const p = (t * 0.45 + k * 0.37) % 1,
        r = p < 0.2 ? Math.round(Math.sin((p / 0.2) * Math.PI) * 3) : 0;
      if (r > 0) {
        st.px(cx + dx - r, y, r * 2 + 1, 1, C.goldHi);
        st.px(cx + dx, y - r, 1, r * 2 + 1, C.goldHi);
      }
    });
  // The cloth hangs over all of it, then slides off into a heap.
  const left = cx - 33 + off * 66,
    right = cx + 33 + off * 30,
    top = 32 + off * 41,
    half = (right - left) / 2,
    mid = left + half,
    x0 = Math.round(left),
    y0 = Math.floor(top);
  st.dither(x0, y0, Math.round(half * 2), 86 - y0, VELVET, (x, y) => {
    const u = Math.abs((x + 0.5 - mid) / half);
    if (y < top + 13 * u ** (4 - off * 2)) return null;
    return (
      0.44 +
      0.36 * Math.sin((x - left) * 0.5 + Math.sin(y * 0.09 + t * (off < 1 ? 2.2 : 0)) * 0.8) +
      0.16 * (1 - (y - top) / (86 - top)) -
      0.14 * u
    );
  });
  st.px(x0, 84, Math.round(half * 2), 1, C.gold);
  st.px(x0, 85, Math.round(half * 2), 1, C.side);
  const cheer = t > 1.9 && t < 3.1,
    tug = t > 0.7 && off < 1 ? Math.floor(t * 9) % 2 : 0;
  UNVEILERS.forEach(([shape, tone, side], k) => {
    const x = side > 0 ? Math.min(right + 15, st.w - 17) + tug : cx - 62,
      hop = cheer ? Math.round(Math.abs(Math.sin((t - 1.9) * 5.2 + k)) * 6) : 0;
    actor(st, { shape, tone, size: 26 }, x, 86 - hop, {
      face: t > 1.8 ? "happy" : "calm",
      blink: (t * 0.7 + k * 0.43) % 1.9 < 0.07,
      squash: tug,
    });
  });
}
const GLINTS: readonly (readonly [dx: number, y: number])[] = [
  [-17, 39],
  [19, 41],
  [-7, 62],
  [15, 72],
];
const UNVEILERS: readonly (readonly [shape: ActorShape, tone: ActorTone, side: -1 | 1])[] = [
  ["mochi", "mint", -1],
  ["orb", "sky", 1],
];

export const SCENES: Record<SceneName, (st: Stage, t: number) => void> = {
  chat: sceneChat,
  code: sceneCode,
  motion: sceneMotion,
  goals: sceneGoals,
  specialists: sceneTeam,
  voice: sceneVoice,
  update: sceneUpdate,
};
