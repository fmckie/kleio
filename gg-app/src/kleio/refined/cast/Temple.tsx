// The specialists side by side in their temple: one picture, with a button over each of them.

import { useEffect, useMemo, useRef, useState } from "react";
import { windowInUse } from "../../../useWindowFocused";
import { isPhone } from "../../../platform";
import { outCubic, prog } from "../../welcome/art";
import { STILL } from "./gods";
import { play, type Loop } from "./loop";
import { buildTemple, MOST, type Hall, type Place } from "./templeArt";
import "./cast.css";

export interface TempleMember extends Place {
  name: string;
  /** Said after its name and state, for who can't see its card. */
  job?: string | undefined;
  /** What to say under it instead of its state: when it is next due, say. */
  line?: string | undefined;
}

export interface TempleProps {
  /** Up to seven; any more are left out. */
  crew: readonly TempleMember[];
  /** The id of the one that is lit. */
  chosen?: string | null | undefined;
  onPick: (id: string) => void;
  /** How many places there are at least: the ones nobody has taken are empty plinths. */
  places?: number | undefined;
  /** One still picture, never moving. */
  still?: boolean | undefined;
}

/** How narrow a place may get before the temple scrolls sideways, in CSS pixels. */
const LEAST = { desk: 118, phone: 196 };
/** A phone's room is low: its temple keeps its height, in art pixels, and the roof is out of view. */
const PHONE_TALL = 190;
/** Seconds the halo takes to open. */
const OPENS = 0.35;

function stateOf(m: TempleMember): string {
  if (m.waiting) return "Needs you";
  if (m.resting) return "Resting";
  if (m.working) return "Working now";
  return "Ready";
}

const STEPS: Record<string, (at: number, last: number) => number> = {
  ArrowLeft: (at) => at - 1,
  ArrowRight: (at) => at + 1,
  Home: () => 0,
  End: (_, last) => last,
};

export function Temple({
  crew,
  chosen,
  onPick,
  places: atLeast = 3,
  still = false,
}: TempleProps): React.ReactElement {
  const room = useRef<HTMLDivElement>(null);
  const hall = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const loop = useRef<Loop | null>(null);
  const [scale, setScale] = useState(3);
  const here = useMemo(() => crew.slice(0, MOST), [crew]);
  const count = Math.min(MOST, Math.max(1, atLeast, here.length));
  const lit = here.findIndex((m) => m.id === chosen);
  const now = useRef({ here, lit });

  useEffect(() => {
    now.current = { here, lit };
    loop.current?.again();
  }, [here, lit]);

  useEffect(() => {
    const box = hall.current;
    const canvas = art.current;
    if (!box || !canvas) return;
    let built: Hall | null = null;
    let size = "";
    let last = now.current.lit;
    let since = -OPENS;

    const paint = (t: number): void => {
      const { here: places, lit: at } = now.current;
      if (at !== last) [last, since] = [at, t];
      // Nothing would come along to finish opening it.
      const whole = t === STILL || !windowInUse();
      built?.paint(t, places, at, whole ? 1 : outCubic(prog(t, since, since + OPENS)));
    };
    const fit = (): void => {
      const { clientWidth: wide, clientHeight: tall } = box;
      if (!wide || !tall || size === `${wide} ${tall}`) return;
      size = `${wide} ${tall}`;
      const s = wide / count < 150 || tall < 270 ? 2 : 3;
      const W = Math.ceil(wide / s);
      const H = Math.max(Math.ceil(tall / s), isPhone() ? PHONE_TALL : 0);
      built = buildTemple(canvas, W, H, wide / s / count, count);
      canvas.style.width = `${W * s}px`;
      canvas.style.height = `${H * s}px`;
      setScale(s);
      loop.current?.again();
    };

    fit();
    const moving = play(box, paint, still);
    loop.current = moving;
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watch?.observe(box);
    return () => {
      watch?.disconnect();
      moving.stop();
      loop.current = null;
    };
  }, [count, still]);

  // Where the temple is wider than its place, the one that is lit comes to the middle.
  useEffect(() => {
    const view = room.current;
    if (!view || lit < 0 || view.scrollWidth <= view.clientWidth) return;
    view.scrollLeft = ((lit + 0.5) / count) * view.scrollWidth - view.clientWidth / 2;
  }, [lit, count]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
    const at = buttons.findIndex((b) => b === e.target);
    const to = at < 0 ? undefined : STEPS[e.key]?.(at, buttons.length - 1);
    if (to === undefined) return;
    e.preventDefault();
    const next = here[to];
    if (!next || to === at) return;
    buttons[to]?.focus({ preventScroll: true });
    onPick(next.id);
  };

  const least = count * (isPhone() ? LEAST.phone : LEAST.desk);
  return (
    <div className="rf-temple" ref={room}>
      <div
        ref={hall}
        className="rf-temple-hall"
        role="group"
        aria-label="Specialists"
        style={{ minWidth: least, "--rf-dot": `${scale}px` } as React.CSSProperties}
        onKeyDown={onKeyDown}
      >
        <canvas ref={art} aria-hidden="true" />
        {here.map((m, i) => {
          const state = stateOf(m);
          const said = m.waiting || m.working ? state : (m.line ?? state);
          const live = Boolean(m.waiting) || (Boolean(m.working) && !m.resting);
          return (
            <button
              key={m.id}
              type="button"
              className={live ? "rf-temple-place is-live" : "rf-temple-place"}
              aria-label={`${m.name}, ${said}`}
              aria-description={m.job}
              aria-pressed={i === lit}
              tabIndex={i === Math.max(0, lit) ? 0 : -1}
              onClick={() => onPick(m.id)}
            >
              {live && (
                <span className={m.waiting ? "rf-temple-say is-you" : "rf-temple-say"}>
                  {m.waiting ? "Needs you" : "Working"}
                </span>
              )}
              <strong style={{ "--rf-fit": Math.min(1, 9 / m.name.length) } as React.CSSProperties}>
                {m.name}
              </strong>
              <span className="rf-temple-line">{said}</span>
            </button>
          );
        })}
        {Array.from({ length: count - here.length }, (_, i) => (
          <span key={i} className="rf-temple-place" />
        ))}
      </div>
    </div>
  );
}
