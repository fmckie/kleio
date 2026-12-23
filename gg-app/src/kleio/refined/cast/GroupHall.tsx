// Groups in the temple: each one's members stand together on a plinth with its name on it.

import { useEffect, useRef, useState } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import { isPhone } from "../../../platform";
import type { BlobLook } from "../../blobLook";
import type { Group, GroupInput, ModelList } from "../../kleioApi";
import { God } from "./God";
import { GOD } from "./gods";
import { play, type Loop } from "./loop";
import { buildTemple, type Hall } from "./templeArt";
import "../refined.css";
import "./cast.css";
import "./group-form.css";

/** Who answers a message that names nobody. Null: the group works it out. */
export type GroupAnswers = "best" | "everyone";

/** What newer hosts add. Absent from older ones. */
interface Purpose {
  aim?: string | null;
  answers?: GroupAnswers | null;
}
/** `waiting`: it needs something from you. */
export type PurposeGroup = Group & Purpose & { waiting?: boolean };
export type PurposeInput = GroupInput & Purpose;
export type PurposeOffer = ModelList & { groupAim?: boolean; groupAnswers?: readonly string[] };

export interface HallGroup {
  id: string;
  name: string;
  crew: readonly { id: string; look: BlobLook; working?: boolean; resting?: boolean }[];
  waiting?: boolean;
  working?: boolean;
  /** Under its plinth. */
  line: string;
  /** What a screen reader hears for it. */
  label?: string;
}

/** How narrow a group's place may get before the temple scrolls sideways, in CSS pixels. */
const LEAST = { desk: 190, phone: 250 };
/** The most that stand in one line; more make a second line behind. */
const LINE = 4;

function Crowd({
  crew,
  dot,
  room,
  still,
}: {
  crew: HallGroup["crew"];
  dot: number;
  /** The plinth's width in art pixels. */
  room: number;
  still: boolean;
}): React.ReactElement {
  const n = crew.length;
  const spare = room - GOD.size;
  const back = n > LINE || (n > 2 && spare / (n - 1) < 18) ? Math.floor(n / 2) : 0;
  const front = n - back;
  return (
    <span className="rf-band-crowd" aria-hidden="true">
      {crew.map((c, i) => {
        const far = i >= front;
        const line = far ? back : front;
        const gap = Math.min(30, spare / Math.max(1, line - 1));
        const x = ((far ? i - front : i) - (line - 1) / 2) * gap;
        return (
          <span
            key={c.id}
            className={far ? "is-far" : undefined}
            style={{ marginLeft: Math.round(x * dot) }}
          >
            <God
              look={c.look}
              size={GOD.size * dot}
              working={c.working}
              resting={c.resting}
              still={still && !c.working}
            />
          </span>
        );
      })}
    </span>
  );
}

export function GroupHall({
  groups,
  chosen,
  onPick,
  onCreate,
  places = 3,
  still = false,
}: {
  groups: readonly HallGroup[];
  chosen?: string | null;
  /** Without it the groups are only a picture. */
  onPick?: (id: string) => void;
  /** Puts a "New group" button on the first free plinth. */
  onCreate?: () => void;
  /** How many plinths there are at least. */
  places?: number;
  /** Never moving (tests). */
  still?: boolean;
}): React.ReactElement {
  const room = useRef<HTMLDivElement>(null);
  const hall = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const [{ dot, half }, setSize] = useState({ dot: 3, half: 50 });
  const count = Math.max(places, groups.length);
  const lit = groups.findIndex((g) => g.id === chosen);

  useEffect(() => {
    const box = hall.current;
    const canvas = art.current;
    if (!box || !canvas) return;
    let built: Hall | null = null;
    let moving: Loop | null = null;
    let size = "";
    const fit = (): void => {
      const { clientWidth: wide, clientHeight: tall } = box;
      if (!wide || !tall || size === `${wide} ${tall}`) return;
      size = `${wide} ${tall}`;
      const bay = wide / count;
      const s = bay < 260 || tall < 300 ? 2 : 3;
      built = buildTemple(canvas, Math.ceil(wide / s), Math.ceil(tall / s), bay / s, count);
      canvas.style.width = `${Math.ceil(wide / s) * s}px`;
      canvas.style.height = `${Math.ceil(tall / s) * s}px`;
      setSize({ dot: s, half: Math.max(21, Math.min(58, Math.floor(bay / s / 2) - 14)) });
      moving?.again();
    };
    fit();
    // The groups themselves stand over the picture, so it only ever has empty plinths.
    moving = play(box, (t) => built?.paint(t, [], -1), still);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watch?.observe(box);
    return () => {
      watch?.disconnect();
      moving?.stop();
    };
  }, [count, still]);

  useEffect(() => {
    const view = room.current;
    if (!view || lit < 0 || view.scrollWidth <= view.clientWidth) return;
    view.scrollLeft = ((lit + 0.5) / count) * view.scrollWidth - view.clientWidth / 2;
  }, [lit, count]);

  const free = count - groups.length;
  return (
    <div className="rf-temple" ref={room} {...(onPick ? {} : { "aria-hidden": true })}>
      <div
        ref={hall}
        className="rf-temple-hall"
        {...(onPick ? { role: "group", "aria-label": "Groups" } : {})}
        style={
          {
            minWidth: count > 1 ? count * (isPhone() ? LEAST.phone : LEAST.desk) : undefined,
            "--rf-dot": `${dot}px`,
            "--rf-plinth": `${half * 2 * dot}px`,
          } as React.CSSProperties
        }
      >
        <canvas ref={art} aria-hidden="true" />
        {groups.map((g) => {
          const on = g.id === chosen;
          const live = Boolean(g.waiting || g.working);
          const className = `rf-temple-place rf-band${on ? " is-on" : ""}${live ? " is-live" : ""}`;
          const inside = (
            <>
              <Crowd crew={g.crew} dot={dot} room={half * 2 - 6} still={still || !on} />
              <strong
                style={{ "--rf-fit": Math.max(0.6, Math.min(1, 18 / g.name.length)) } as object}
              >
                {g.name}
              </strong>
              <span className="rf-temple-line">{g.line}</span>
            </>
          );
          return onPick ? (
            <button
              key={g.id}
              type="button"
              className={className}
              aria-label={g.label ?? `${g.name}. ${g.line}`}
              aria-pressed={on}
              onClick={() => onPick(g.id)}
            >
              {inside}
            </button>
          ) : (
            <span key={g.id} className={className}>
              {inside}
            </span>
          );
        })}
        {Array.from({ length: free }, (_, i) =>
          i === 0 && onCreate ? (
            <button
              key="new"
              type="button"
              className="rf-temple-place rf-band is-free"
              onClick={onCreate}
            >
              <PlusIcon size={22} aria-hidden="true" />
              <span className="rf-temple-line">New group</span>
            </button>
          ) : (
            <span key={i} className="rf-temple-place" />
          ),
        )}
      </div>
    </div>
  );
}
