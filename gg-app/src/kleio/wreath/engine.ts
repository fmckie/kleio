// Runs the wreath in its box: one canvas and one loop, which reads the voices' levels, moves
// everything on and draws. The loop stops when nobody can see it move (the page hidden, the
// window not in use, motion turned off) and once a muted or finished call has come to rest.

import { pageZoom } from "../flip";
import { clamp01, smooth } from "../welcome/art";
import type { OrbLevels, OrbMood } from "../VoiceOrb";
import { readMark, type Chiselled } from "./chisel";
import { createMotion, PRESENT } from "./motion";
import { createScene, type Scene } from "./scene";

export interface Wreath {
  setState(mood: OrbMood, reducedMotion: boolean): void;
  dispose(): void;
}

/** The leaves reach a little past the box. */
const OVER = 1.08;
/** The mark's width as a share of the box's (wreath.css draws the logo at the same size). */
export const MARK_WIDE = 0.235;
const MAX_PIXEL_RATIO = 2;
/** How many times finer than the screen it is drawn, and the most pixels across that may be. */
const FINEST = 2;
const MOST_FINE = 1600;
/** How long a lost GPU may take to come back before the call does without it. */
export const RESTORE_MS = 1000;
/** A frame later than this is late, and this many late ones cost it some detail. */
const LATE_MS = 24;
const LATE_MANY = 24;
/** Moods that come to rest. */
const RESTS: ReadonlySet<OrbMood> = new Set<OrbMood>(["muted", "ended"]);

/** A measured level as the wreath takes it: 0 to 1, and 0 when it isn't a number at all. */
const taken = (level: number): number => (level > 0 ? Math.min(level, 1) : 0);

/**
 * Grows the wreath round `logo`, in `host`. Throws when WebGL2 or its shaders aren't there;
 * calls `onFail` (after cleaning up) if a lost GPU stays lost. `levels` is read once a
 * frame, and only while someone is listening or talking.
 */
export function createWreath(
  host: HTMLElement,
  logo: HTMLImageElement,
  onFail: (reason: unknown) => void,
  levels?: () => OrbLevels | null | undefined,
): Wreath {
  const canvas = document.createElement("canvas");
  canvas.className = "rf-wreath-light";
  const context = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    powerPreference: "low-power",
  });
  if (!context) throw new Error("WebGL2 unavailable");
  const gl: WebGL2RenderingContext = context;
  const letGo = (): void => {
    // Webviews allow only a handful of these at once.
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
    logo.style.opacity = "";
  };

  let mark: Chiselled;
  let scene: Scene;
  const markShare = MARK_WIDE / OVER;
  try {
    mark = readMark(logo);
    scene = createScene(gl, mark, markShare);
  } catch (e) {
    letGo();
    throw e;
  }
  host.prepend(canvas);

  const motion = createMotion();
  let mood: OrbMood = "connecting";
  let reduced = false;
  let focused = document.hasFocus();
  /** The still picture of this mood hasn't been taken yet. */
  let unsettled = true;
  let raf = 0;
  let previous: number | undefined;
  let ratio = 0;
  let side = 0;
  let detail = FINEST;
  let late = 0;
  let resting = "";
  let lost = false;
  let disposed = false;
  let restoreTimer: ReturnType<typeof setTimeout> | undefined;

  const wake = (): void => {
    resting = "";
    if (!raf && !disposed) raf = requestAnimationFrame(frame);
  };

  // The app's own zoom enlarges the box on screen, so it counts as pixel ratio.
  const pixelRatio = (): number =>
    Math.min((window.devicePixelRatio || 1) * pageZoom(), MAX_PIXEL_RATIO);

  function fit(): void {
    ratio = pixelRatio();
    // Even, so a centred box puts its middle between two pixels and every edge stays sharp.
    const next = Math.round((host.clientWidth * OVER * ratio) / 2) * 2;
    if (!next) return;
    side = next;
    if (canvas.width !== side) canvas.width = canvas.height = side;
    canvas.style.width = canvas.style.height = `${side / ratio}px`;
    canvas.style.left = canvas.style.top = `calc(50% - ${side / ratio / 2}px)`;
    scene.size(side, Math.round(Math.min(side * detail, Math.max(side, MOST_FINE))));
  }

  /** How loud whoever is talking is. A reading moves the meter's own needle: once a frame, no more. */
  function hear(): number {
    if (mood !== "speaking" && mood !== "listening") return 0;
    const read = levels?.();
    // Unmeasured, she is simply lit; the person is never imitated.
    if (mood === "speaking") return typeof read?.out === "number" ? taken(read.out) : PRESENT;
    return typeof read?.in === "number" ? taken(read.in) : 0;
  }

  /** A slow machine gets less detail before it gets a stutter. */
  function pace(gap: number): void {
    if (gap > 200) return;
    late = Math.max(0, late + (gap > LATE_MS ? 1 : -0.5));
    if (late <= LATE_MANY || detail === 1) return;
    detail = detail > 1.5 ? 1.5 : 1;
    late = 0;
    fit();
  }

  function draw(): void {
    const { pose } = motion;
    // The logo hands over to the mark it was cut from.
    logo.style.opacity = String(1 - smooth(clamp01((pose.open - 0.1) / 0.12)));
    scene.draw(pose);
  }

  /** Everything that shows while it is at rest: the same twice running, and it has stopped. */
  const signature = (): string => {
    const { open, mute, key, glow, halo, near, apart, wave, turn, angles, rolls, face } =
      motion.pose;
    return [
      open,
      mute,
      key,
      glow,
      halo,
      near,
      apart,
      ...wave,
      ...turn,
      ...angles,
      ...rolls,
      ...face,
    ]
      .map((n) => Math.round(n * 1e4))
      .join();
  };

  function frame(now: number): void {
    raf = 0;
    // Hidden or lost: showing it or getting it back starts the loop again.
    if (document.hidden || lost) {
      previous = undefined;
      return;
    }
    if (pixelRatio() !== ratio) fit();
    if (!side) return;
    if (reduced || !focused) {
      previous = undefined;
      if (unsettled) motion.settle(mood);
      unsettled = false;
      draw();
      return;
    }
    const gap = previous === undefined ? 0 : now - previous;
    if (gap) pace(gap);
    previous = now;
    motion.move(Math.min(gap / 1000, 0.05), mood, hear());
    draw();
    if (RESTS.has(mood) && motion.arrived(mood)) {
      const at = mood === "ended" ? "folded" : signature();
      if (at === resting || mood === "ended") {
        previous = undefined;
        return;
      }
      resting = at;
    }
    raf = requestAnimationFrame(frame);
  }

  const onFocus = (): void => {
    focused = true;
    previous = undefined;
    wake();
  };
  const onBlur = (): void => {
    focused = false;
    // Caught between two moods, it shows the one it was going to; otherwise it just stops.
    unsettled = !motion.arrived(mood);
    cancelAnimationFrame(raf);
    raf = 0;
    if (unsettled) wake();
  };
  const onVisibility = (): void => {
    previous = undefined;
    if (!document.hidden) wake();
  };
  const watch = new ResizeObserver(() => {
    if (disposed || lost) return;
    fit();
    wake();
  });
  watch.observe(host);
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onVisibility);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(restoreTimer);
    watch.disconnect();
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onVisibility);
    canvas.removeEventListener("webglcontextlost", onLost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
    scene.dispose();
    letGo();
  };
  const fail = (reason: unknown): void => {
    if (disposed) return;
    dispose();
    onFail(reason);
  };
  function onLost(event: Event): void {
    event.preventDefault();
    lost = true;
    logo.style.opacity = "";
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(
      () => fail(new Error("the GPU was lost and didn't come back")),
      RESTORE_MS,
    );
  }
  function onRestored(): void {
    clearTimeout(restoreTimer);
    try {
      scene = createScene(gl, mark, markShare);
      fit();
    } catch (e) {
      fail(e);
      return;
    }
    lost = false;
    wake();
  }
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  fit();
  wake();

  return {
    setState(next, still) {
      if (disposed || (next === mood && still === reduced)) return;
      mood = next;
      reduced = still;
      unsettled = true;
      wake();
    },
    dispose,
  };
}
