// How the wreath and the sky-machine in it move. Kleio's voice runs up the branches from the
// stems and through the mark as light; yours runs down from the tips. A thought turns the
// rings right round and takes the mark apart. Numbers only, so all of it can be tested.

import { clamp01 } from "../welcome/art";
import type { OrbMood } from "../VoiceOrb";

/** Points along a branch that the voice passes through. */
export const WAVE = 17;
/** How long the wreath takes to grow, in seconds. */
export const GROW = 1.9;
/** The logo stands alone this long before the wreath grows round it. */
export const HOLD = 0.9;
/** Folding away is this much quicker than growing. */
const FOLD = 1.7;
/** How lit it is while Kleio talks and her voice isn't measured: steady, so it never passes for one. */
export const PRESENT = 0.6;
const TOOTH = (Math.PI * 2) / 90;
const STEP = 1 / 60;

export interface Pose {
  /** 0 is the logo alone, 1 the whole wreath. */
  open: number;
  /** How much each mood shows, 0 to 1. */
  speak: number;
  listen: number;
  think: number;
  mute: number;
  /** Light from the room, from the middle, and the haze behind. */
  key: number;
  glow: number;
  halo: number;
  /** How far it leans towards you. */
  near: number;
  /** Where the thinking light has got to, round the wreath. */
  handAt: number;
  time: number;
  wave: Float32Array;
  /** The whole wreath, nodding and turning. */
  turn: [number, number];
  /** The three rings: how far each has swung, and rolled. */
  angles: [number, number, number];
  rolls: [number, number, number];
  /** The mark, nodding and turning, and its five parts sliding in and out. */
  face: [number, number];
  keys: [number, number, number, number, number];
  /** How far the mark has come apart, and the flash as it shuts. */
  apart: number;
  snap: number;
}

export interface Motion {
  readonly pose: Readonly<Pose>;
  /** Moves on by `dt` seconds; `level` is how loud whoever is talking is, 0 to 1. */
  move(dt: number, mood: OrbMood, level: number): void;
  /** The one still picture of `mood`, the same every time. */
  settle(mood: OrbMood): void;
  /** Whether it has finished arriving in `mood`. */
  arrived(mood: OrbMood): boolean;
}

const ease = (from: number, to: number, dt: number, time: number): number =>
  from + (to - from) * (1 - Math.exp(-dt / time));

/** How long each still picture is left to run before it is taken: where its rings sit best. */
const STILL_SECONDS: Partial<Record<OrbMood, number>> = { thinking: 2.2 };
const STILL_USUAL = 3;

const SHOWS = { speak: "speaking", listen: "listening", think: "thinking", mute: "muted" } as const;

export function createMotion(): Motion {
  const pose: Pose = {
    open: 0,
    speak: 0,
    listen: 0,
    think: 0,
    mute: 0,
    key: 0,
    glow: 0,
    halo: 0,
    near: 0,
    handAt: 0,
    time: 0,
    wave: new Float32Array(WAVE),
    turn: [0, 0],
    angles: [0, 0, 0],
    rolls: [0, 0, 0],
    face: [0, 0],
    keys: [0, 0, 0, 0, 0],
    apart: 0,
    snap: 0,
  };
  let last: OrbMood | null = null;
  /** Seconds in this mood. */
  let age = 0;
  /** The last 0.8 seconds of voice, newest first. */
  const past = new Array<number>(48).fill(0);
  let beat = 0;
  const speeds = [0, 0, 0];
  const home = [0, 0, 0];
  const heard = [0, 0, 0];
  let parting = 0;
  let ticks = 0;
  let muse = 0;

  function reset(): void {
    Object.assign(pose, { open: 0, speak: 0, listen: 0, think: 0, mute: 0 });
    Object.assign(pose, { key: 0.5, glow: 0, halo: 0, near: 0, handAt: 0, time: 0 });
    Object.assign(pose, { apart: 0, snap: 0 });
    pose.turn = [-0.12, 0.2];
    for (const list of [pose.angles, pose.rolls, pose.face, pose.keys, speeds, home, heard, past])
      list.fill(0);
    pose.wave.fill(0);
    last = null;
    age = beat = parting = ticks = muse = 0;
  }
  reset();

  const awake = (mood: OrbMood): boolean =>
    mood !== "ended" && (mood !== "connecting" || age >= HOLD);

  function breathe(dt: number, level: number): void {
    const { speak, listen, think, mute } = pose;
    pose.time += dt;
    pose.handAt = (pose.handAt + dt * 2.1) % (Math.PI * 2);
    for (beat += dt; beat >= STEP; beat -= STEP) {
      past.pop();
      past.unshift(level);
    }
    for (let i = 0; i < WAVE; i++) {
      const hers = speak * past[Math.round(i * 2.1)] * 0.95;
      const yours = listen * past[Math.round((WAVE - 1 - i) * 2.1)] * 0.6;
      pose.wave[i] = ease(pose.wave[i], hers + yours, dt, 0.06);
    }
    const t = pose.time;
    const free = 1 - mute;
    const key = 0.74 + 0.04 * speak + (0.2 + 0.35 * level) * listen - 0.36 * think - 0.48 * mute;
    pose.key = ease(pose.key, key, dt, 0.25);
    const glow = 0.12 + speak * (0.55 + 0.9 * level) + listen * 0.45 * level;
    pose.glow = ease(pose.glow, glow, dt, 0.12);
    const halo = 0.02 + speak * (0.07 + 0.13 * level) + listen * (0.05 + 0.06 * level);
    pose.halo = ease(pose.halo, halo, dt, 0.16);
    pose.near = ease(pose.near, 0.2 * listen + 0.08 * speak * level - 0.1 * think, dt, 0.6);
    const nod = -0.13 + 0.05 * Math.sin(t * 0.53) * free;
    pose.turn[0] = ease(pose.turn[0], nod * (1 - 0.8 * listen) - 0.16 * think, dt, 0.7);
    const look = 0.24 * Math.sin(t * 0.41 + 0.9) * free;
    pose.turn[1] = ease(pose.turn[1], look * (1 - 0.75 * listen) + 0.16 * think, dt, 0.7);
  }

  function wind(dt: number, level: number): void {
    const { speak, listen, think, mute, time: t, angles, rolls, face, keys } = pose;
    const thinking = think > 0.5;
    const loose = Math.max(0, 1 - 0.94 * listen - mute);
    const free = 1 - mute;
    for (let i = 0; i < 3; i++) {
      heard[i] = ease(heard[i], level, dt, [0.05, 0.11, 0.18][i]);
      if (thinking) {
        speeds[i] = ease(speeds[i], [1.25, -1.8, 2.5][i], dt, 0.45);
        // Where it will come to rest: the nearest half turn ahead, so it never winds back.
        home[i] = Math.round((angles[i] + speeds[i] * 0.3) / Math.PI) * Math.PI;
      } else {
        // The inner ring leans against the outer one, so neither crosses the mark as she talks.
        const drift =
          [0.3, 0.32, -0.4][i] * Math.sin(t * [0.55, 0.47, 0.61][i] + [0.9, 2.4, 0.6][i]);
        const swing = speak * heard[i] * [0.52, -0.54, -0.92][i];
        const to = home[i] + drift * loose * (1 - 0.35 * speak) + swing;
        speeds[i] += ((to - angles[i]) * 34 - speeds[i] * 7) * dt;
      }
      angles[i] += speeds[i] * dt;
    }
    // The toothed ring ticks round like a watch.
    ticks += dt * free * (1.7 + 8 * speak * level + 7 * listen * level + 7 * think);
    rolls[0] = ease(rolls[0], Math.floor(ticks) * TOOTH, dt, 0.045);
    rolls[1] -= dt * free * (0.07 + 0.5 * speak * level + 1.5 * listen * level + 0.5 * think);
    for (let i = 0; i < 5; i++)
      keys[i] = speak * heard[i % 3] * [0.015, 0.045, -0.035, 0.034, -0.015][i];

    // A thought floats the parts away from each other; an answer snaps them shut.
    const was = pose.apart;
    const pull = ((thinking ? 1 : 0) - was) * (thinking ? 22 : 90);
    parting += (pull - parting * (thinking ? 8 : 11)) * dt;
    pose.apart = Math.max(-0.04, was + parting * dt);
    const shut = was > 0.04 && pose.apart <= 0.04 && !thinking;
    pose.snap = shut ? 1 : pose.snap * Math.exp(-dt / 0.35);

    muse = thinking ? muse + dt : 0;
    const nod = (-0.1 + 0.06 * Math.sin(t * 0.6)) * loose + 0.1 * speak * heard[1] - 0.08 * think;
    face[0] = ease(face[0], nod, dt, 0.35);
    const look = thinking
      ? 0.62 * Math.sin(muse * 1.5)
      : (0.3 + 0.06 * speak) * Math.sin(t * 0.62 + 0.7) * loose;
    face[1] = ease(face[1], look, dt, thinking ? 0.25 : 0.4);
  }

  function move(dt: number, mood: OrbMood, level: number): void {
    age = mood === last ? age + dt : 0;
    last = mood;
    pose.open = clamp01(pose.open + ((awake(mood) ? 1 : -FOLD) * dt) / GROW);
    for (const key of ["speak", "listen", "think", "mute"] as const) {
      const to = mood === SHOWS[key] ? 1 : 0;
      const next = ease(pose[key], to, dt, 0.35);
      // Land exactly, so a muted wreath can come to rest and stop being drawn.
      pose[key] = Math.abs(to - next) < 1e-3 ? to : next;
    }
    breathe(dt, level);
    wind(dt, level);
  }

  return {
    pose,
    move,
    settle(mood) {
      reset();
      const level = mood === "speaking" ? PRESENT : 0;
      const seconds = STILL_SECONDS[mood] ?? STILL_USUAL;
      for (let t = 0; t < seconds; t += STEP) move(STEP, mood, level);
      pose.open = mood === "ended" ? 0 : 1;
      age = HOLD;
    },
    arrived(mood) {
      if (last !== mood || pose.open !== (mood === "ended" ? 0 : 1)) return false;
      return (["speak", "listen", "think", "mute"] as const).every(
        (key) => Math.abs(pose[key] - (mood === SHOWS[key] ? 1 : 0)) < 0.02,
      );
    },
  };
}
