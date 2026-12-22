// One small pixel picture per example, in the scenes' palette, shown at twice its size.

import type { WelcomeSection } from "../welcomeSeen";
import { C, Stage } from "./art";
import { ROCKET } from "./scenes";

export const ICON_SIZE = 14;

const doc = (s: Stage, x: number, y: number, head: string = C.body): void => {
  s.box(x, y, 9, 11, C.bone, C.ink);
  s.px(x + 2, y + 2, 5, 1, head);
  s.px(x + 2, y + 4, 5, 1, C.stone);
  s.px(x + 2, y + 6, 4, 1, C.stone);
};
const win = (s: Stage): void => {
  s.box(0, 1, 14, 12, C.bone, C.ink);
  s.px(1, 2, 12, 2, C.body);
  s.px(2, 2, 1, 1, C.goldHi);
  s.px(4, 2, 1, 1, C.goldHi);
};
type Draw = (s: Stage) => void;
const ICONS: Record<WelcomeSection, readonly Draw[]> = {
  chat: [
    (s) => {
      doc(s, 0, 0, C.lapis);
      doc(s, 2, 1, C.gold);
      doc(s, 4, 3);
      s.disc(11, 11, 2.6, C.done);
    },
    (s) => {
      s.box(0, 1, 14, 10, C.bone, C.ink);
      s.px(2, 3, 4, 1, C.body);
      s.px(2, 5, 3, 3, C.lapis);
      s.px(7, 4, 1, 4, C.body);
      s.px(8, 6, 3, 1, C.body);
      s.px(10, 5, 1, 3, C.body);
      s.px(2, 11, 2, 3, C.gold);
      s.px(10, 11, 2, 3, C.gold);
    },
    (s) => {
      s.box(0, 0, 14, 14, "#7a1424", C.ink);
      s.disc(9, 5, 3, C.goldHi);
      s.px(1, 9, 12, 4, C.lapis);
      s.px(3, 10, 4, 1, C.bone);
      s.px(8, 11, 3, 1, C.bone);
      s.px(2, 5, 4, 4, C.bone);
      s.px(1, 4, 6, 1, C.bright);
      s.px(2, 3, 4, 1, C.bright);
      s.px(3, 6, 1, 3, C.stoneDark);
    },
  ],
  code: [
    (s) => {
      for (const y of [4, 7, 10]) {
        s.px(1, y, 12, 1, C.boneLo);
      }
      s.px(4, 0, 1, 2, C.boneLo);
      s.px(9, 0, 1, 2, C.boneLo);
      s.disc(7, 8, 4.4, C.ink);
      s.disc(7, 8, 3.6, C.bright);
      s.disc(7, 3, 2.4, C.body);
      s.px(7, 5, 1, 7, C.ink);
      s.px(5, 7, 1, 2, C.ink);
      s.px(9, 7, 1, 2, C.ink);
    },
    (s) => {
      s.disc(7, 7, 6, C.goldHi);
      s.disc(10, 5, 5, C.stoneDark);
      s.px(10, 3, 1, 1, C.bone);
      s.px(12, 6, 1, 1, C.bone);
      s.px(9, 7, 1, 1, C.boneLo);
    },
    (s) => {
      s.px(6, 4, 2, 4, C.boneLo);
      s.px(2, 7, 10, 1, C.boneLo);
      s.px(2, 7, 1, 3, C.boneLo);
      s.px(11, 7, 1, 3, C.boneLo);
      s.px(4, 0, 6, 5, C.bright);
      s.px(5, 1, 4, 3, C.body);
      s.px(0, 9, 5, 5, C.lapis);
      s.px(9, 9, 5, 5, C.gold);
      s.px(1, 11, 3, 1, C.bone);
      s.px(10, 11, 3, 1, C.bone);
    },
  ],
  motion: [
    (s) => {
      s.sprite(ROCKET, 2, 0, { "#": C.bone, b: C.lapis, r: C.body, d: C.gold });
      s.px(6, 12, 1, 2, C.bright);
    },
    (s) => {
      s.box(3, 0, 8, 14, C.boneLo, C.ink);
      s.px(4, 2, 6, 9, C.void);
      s.px(5, 3, 4, 2, C.bright);
      s.px(5, 6, 4, 1, C.bone);
      s.px(5, 8, 3, 1, C.bone);
      s.px(6, 12, 2, 1, C.ink);
    },
    (s) => {
      win(s);
      for (let i = 0; i < 5; i++) s.px(5 + i, 8 - (5 - i) / 2 + 0.5, 1, 5 - i, C.body);
    },
  ],
  goals: [
    (s) => {
      (
        [
          [8, 0, 3],
          [7, 1, 3],
          [6, 2, 3],
          [5, 3, 3],
          [4, 4, 3],
          [3, 5, 8],
          [3, 6, 7],
          [6, 7, 3],
          [5, 8, 3],
          [5, 9, 2],
          [4, 10, 2],
          [4, 11, 1],
        ] as const
      ).forEach(([x, y, w]) => {
        s.px(x + 1, y + 1, w, 1, C.sideHi);
        s.px(x, y, w, 1, C.goldHi);
      });
    },
    (s) => {
      s.px(0, 9, 4, 5, C.lapis);
      s.px(5, 6, 4, 8, C.body);
      s.px(10, 11, 4, 3, C.gold);
      s.px(5, 6, 4, 1, C.bright);
      s.px(6, 0, 1, 6, C.bone);
      s.px(7, 0, 5, 3, C.goldHi);
    },
    (s) => {
      s.box(1, 9, 12, 5, C.body, C.ink);
      s.px(4, 11, 7, 1, C.bone);
      s.box(0, 5, 11, 5, C.lapis, C.ink);
      s.px(3, 7, 6, 1, C.bone);
      s.box(2, 1, 11, 5, C.gold, C.ink);
      s.px(5, 3, 6, 1, C.bone);
    },
  ],
  specialists: [
    (s) => {
      s.disc(9, 4, 3.6, C.goldHi);
      s.disc(4, 7, 3, C.bone);
      s.disc(8, 7, 3.4, C.bone);
      s.px(2, 8, 10, 2, C.bone);
      s.px(2, 10, 10, 1, C.boneLo);
      for (const x of [3, 6, 9]) s.px(x, 12, 1, 2, C.lapis);
    },
    (s) => {
      s.box(0, 1, 14, 9, C.goldHi, C.ink);
      s.px(1, 2, 12, 2, C.body);
      s.px(1, 7, 12, 2, C.body);
      s.px(3, 10, 4, 1, C.body);
      s.px(3, 11, 2, 1, C.body);
      s.px(4, 5, 2, 1, C.ink);
      s.px(7, 5, 3, 1, C.ink);
    },
    (s) => {
      s.px(0, 5, 14, 9, C.stoneHi);
      s.px(1, 6, 12, 7, C.stoneLo);
      for (let y = 0; y < 3; y++)
        for (let x = 0; x < 14; x++) s.px(x, 1 + y, 1, 1, (x + y) % 6 < 3 ? C.bone : C.body);
      s.px(3, 8, 5, 1, C.bone);
      s.px(3, 10, 8, 1, C.boneLo);
    },
  ],
  voice: [
    (s) => {
      win(s);
      s.px(2, 6, 5, 5, C.lapis);
      s.px(8, 6, 4, 1, C.stone);
      s.px(8, 8, 3, 1, C.stone);
    },
    (s) => {
      doc(s, 2, 1);
      s.px(4, 9, 3, 1, C.stone);
      s.box(8, 7, 6, 6, C.gold, C.ink);
      s.px(10, 9, 2, 2, C.ink);
    },
    (s) => {
      s.circle(5, 5, 4, C.bone, 0, 1, 2);
      s.px(3, 4, 2, 2, C.lapis);
      for (let i = 0; i < 5; i++) s.px(8 + i, 8 + i, 2, 2, C.gold);
    },
  ],
};
export function drawIcon(canvas: HTMLCanvasElement, section: WelcomeSection, index: number): void {
  const stage = Stage.on(canvas, ICON_SIZE, ICON_SIZE);
  if (stage) ICONS[section][index]?.(stage);
}
