// Everyone in a group, standing on its message box: who is answering, and who you call on.

import { ArrowRightIcon } from "@phosphor-icons/react";
import { lookOf } from "../../blobLook";
import type { Room } from "../../castLayout";
import type { Blob } from "../../kleioApi";
import { useConnectedApps } from "../../useConnectedApps";
import { God } from "./God";

interface Call {
  blob: Blob;
  start: number;
  end: number;
}

/** Every @Name in a text, first to last, read as the host reads it: longest name first,
 *  and no letter, digit or underscore after it. */
export function callsIn(text: string, members: readonly Blob[]): Call[] {
  let rest = text;
  const calls: Call[] = [];
  for (const blob of [...members].sort((a, b) => b.name.length - a.name.length)) {
    const name = blob.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    rest = rest.replace(new RegExp(`@${name}(?![\\p{L}\\p{N}_])`, "giu"), (hit, at: number) => {
      calls.push({ blob, start: at, end: at + hit.length });
      return " ".repeat(hit.length);
    });
  }
  return calls.sort((a, b) => a.start - b.start);
}

/** The text without any call on this member. */
export function letGo(text: string, member: Blob, members: readonly Blob[]): string {
  return callsIn(text, members)
    .filter((call) => call.blob.id === member.id)
    .reverse()
    .reduce((t, { start, end }) => t.slice(0, start) + t.slice(end).replace(/^\s/, ""), text)
    .trimStart();
}

export function listed(names: readonly string[]): string {
  const last = names[names.length - 1] ?? "";
  return names.length < 2 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
}

function Crew({
  room,
  called,
  asking = [],
  onCall,
  size,
}: {
  room: Room;
  called: readonly Blob[];
  asking?: readonly string[];
  onCall: (member: Blob) => void;
  size: number;
}): React.ReactElement {
  // A question is on you, not on them: nobody is lit or dimmed until you answer it.
  const yours = asking.length > 0;
  const live = !yours && room.members.some((m) => m.tone === "live");
  const asked = new Set(called.map((b) => b.id));
  return (
    <div
      className={`rf-room-crew${live || (!yours && asked.size > 0) ? " has-lit" : ""}`}
      role="group"
      aria-label="Members"
      style={{ "--gaps": Math.max(1, room.members.length - 1) } as React.CSSProperties}
    >
      {room.members.map(({ blob, tone, state, reason }) => {
        const waits = asking.includes(blob.id);
        const lit = live ? tone === "live" : !yours && asked.has(blob.id);
        const said = waits ? "Waiting for you" : reason ? `${state}: ${reason}` : state;
        const label = [`Mention ${blob.name}`, said].filter(Boolean).join(". ");
        return (
          <button
            key={blob.id}
            type="button"
            className={`rf-room-mate${lit ? " is-lit" : ""}`}
            aria-label={label}
            aria-pressed={asked.has(blob.id)}
            title={label}
            onClick={() => onCall(blob)}
          >
            <God look={lookOf(blob)} size={size} working={tone === "live" && !waits} />
          </button>
        );
      })}
    </div>
  );
}

export function RoomPerch({
  room,
  called,
  asking,
  hello,
  onCall,
}: {
  room: Room;
  /** Who the message being written calls on, in order. */
  called: readonly Blob[];
  /** Whoever has a question open. */
  asking: readonly string[];
  /** They stand in the middle of the page instead. */
  hello: boolean;
  onCall: (member: Blob) => void;
}): React.ReactElement {
  const answering = asking.length > 0 ? [] : room.members.filter((m) => m.tone === "live");
  const stuck = room.members.find((m) => m.blob.waiting?.kind === "app")?.blob;
  const app = stuck?.waiting?.kind === "app" ? stuck.waiting : null;
  const apps = useConnectedApps(app !== null);
  const from = room.handoff ? room.members[room.handoff.from]?.blob.name : undefined;
  const busy = answering.length > 0;
  const needs = !busy && asking.length === 0 && called.length === 0 ? app : null;

  let words = room.members.length > 1 ? "Pick who answers" : "";
  if (room.members.length === 0) words = "Nobody is in this group";
  else if (asking.length > 0)
    words = `${listed(asking.map(nameOf))} ${asking.length > 1 ? "are" : "is"} waiting for you`;
  else if (called.length === 1) words = `${called[0]?.name} will answer`;
  else if (called.length > 1)
    words = `${called[0]?.name} answers, then ${listed(called.slice(1).map((b) => b.name))}`;
  else if (needs) words = `${stuck?.name} needs ${needs.name}`;

  function nameOf(id: string): string {
    return room.members.find((m) => m.blob.id === id)?.blob.name ?? "A specialist";
  }

  const yours = !busy && (asking.length > 0 || needs !== null);
  const many = room.members.length > 5 || needs !== null;
  return (
    <div
      className={`rf-talk-perch rf-room-perch${hello ? " is-hello" : ""}${many && !hello ? " is-many" : ""}`}
    >
      {!hello && <Crew room={room} called={called} asking={asking} onCall={onCall} size={68} />}
      {/* While someone answers, the conversation itself says so to a screen reader. */}
      <p
        className={`rf-talk-state${yours ? " is-you" : ""}`}
        {...(busy ? { "aria-hidden": true } : { role: "status" })}
      >
        {busy ? (
          <span>
            <span className="rf-talk-working">
              {listed(answering.map((m) => m.blob.name))} {answering.length > 1 ? "are" : "is"}{" "}
              answering
            </span>
            {from && `, handed over by ${from}`}
          </span>
        ) : (
          <span>{words}</span>
        )}
      </p>
      {needs && apps.connectError && (
        <p className="rf-talk-error" role="alert">
          {apps.connectError.text}
        </p>
      )}
      {needs && (
        <button
          type="button"
          className="rf-go"
          disabled={apps.pending !== null}
          onClick={() => void apps.connect(needs.toolkit)}
        >
          {apps.pending ? "Opening…" : `Sign in to ${needs.name}`}
        </button>
      )}
    </div>
  );
}

/** Nothing said yet: everyone stands in the middle, with ways to begin. */
export function RoomHello({
  name,
  aim,
  room,
  called,
  note,
  busy,
  onCall,
  onSay,
  onEdit,
}: {
  name: string;
  /** What the group is for, once somebody has said. */
  aim?: string | null | undefined;
  room: Room;
  called: readonly Blob[];
  /** How turns are taken, and what that shares. */
  note: string;
  busy: boolean;
  onCall: (member: Blob) => void;
  onSay: (words: string) => void;
  onEdit: () => void;
}): React.ReactElement {
  const names = room.members.map((m) => m.blob.name);
  const row = (words: string, press: () => void): React.ReactElement => (
    <li key={words}>
      <button type="button" className="rf-talk-try" disabled={busy} onClick={press}>
        <span>{words}</span>
        <ArrowRightIcon size={16} aria-hidden="true" />
      </button>
    </li>
  );
  const tries =
    names.length > 1
      ? ["Introduce yourselves", "What should we start with?"]
      : ["Introduce yourself", "What should we start with?"];
  return (
    <div className="rf-talk-hello rf-room-hello">
      <Crew room={room} called={called} onCall={onCall} size={102} />
      <h2>{name}</h2>
      {(aim || names.length > 1) && (
        <p className="rf-talk-job">{aim || `${listed(names)}, in one place.`}</p>
      )}
      <ul>
        {names.length > 0 && tries.map((words) => row(words, () => onSay(words)))}
        {row("Change who’s in", onEdit)}
      </ul>
      <p className="rf-talk-hint">{note}</p>
    </div>
  );
}
