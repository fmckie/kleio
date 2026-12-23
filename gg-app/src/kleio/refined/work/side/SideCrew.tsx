// The specialists and the groups they work in, beside the chat with one of them.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRightIcon,
  MagnifyingGlassIcon,
  NotePencilIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { ListSkeleton } from "../../../../Skeleton";
import { formatClock, formatWhen, nextRun, plainSummary } from "../../../blobFormat";
import { lookOf } from "../../../blobLook";
import { errorText, listBlobs, listGroups, type Blob, type Group } from "../../../kleioApi";
import { God } from "../../cast/God";
import type { RoomNav } from "../../Places";
import { useNow } from "../../rows";
import { useAside, type Aside } from "./aside";
import "./left.css";
import "./side-crew.css";

const REFRESH_MS = 10_000;
/** How many of a group's members its picture has room for. */
const HEADS = 3;
/** How far in from the list's edges a row must be, clear of where they fade. */
const FADE = { top: 8, bottom: 32 };

export interface CrewPick {
  kind: "specialist" | "group";
  id: string;
}

/** Only hosts that know when a group is waiting on you say so. */
type Band = Group & { waiting?: boolean };

interface Crew {
  readonly blobs: readonly Blob[];
  readonly groups: readonly Band[];
}

interface CrewLine extends CrewPick {
  readonly name: string;
  readonly sub: string;
  /** What the search looks through. */
  readonly words: string;
  readonly art: React.ReactElement;
  readonly working: boolean;
  readonly you: boolean;
}

/** The host's last answer, so coming back to the room shows it at once. */
let kept: { host: string; crew: Crew } | null = null;
export function forgetCrew(): void {
  kept = null;
}

function useCrew(
  stamp: number,
  host: string,
): {
  crew: Crew | null;
  error: string | null;
  again: () => void;
} {
  const [crew, setCrew] = useState(kept?.host === host ? kept.crew : null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    const read = async (): Promise<void> => {
      try {
        const [blobs, groups] = await Promise.all([
          listBlobs(),
          // An older host has no groups: its specialists are still there.
          listGroups().catch(() => null),
        ]);
        if (!live) return;
        const before = kept?.host === host ? kept.crew.groups : [];
        kept = { host, crew: { blobs, groups: groups ?? before } };
        setCrew(kept.crew);
        setError(null);
      } catch (e) {
        if (live) setError(errorText(e));
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [stamp, tries, host]);
  return {
    crew,
    error,
    again: () => {
      setError(null);
      setTries((n) => n + 1);
    },
  };
}

function stateOf(blob: Blob, now: Date): string {
  const { waiting, lastRun } = blob;
  if (waiting) return waiting.kind === "app" ? `Sign in to ${waiting.name}` : waiting.text;
  if (blob.running)
    return lastRun && !lastRun.endedAt
      ? `Working since ${formatClock(lastRun.startedAt)}`
      : "Working";
  if (lastRun?.endedAt && lastRun.outcome === "error")
    return lastRun.error ? `Last run failed: ${lastRun.error}` : "Last run failed";
  const next = nextRun(blob.schedules);
  if (next) return `Next ${formatWhen(next, now)}`;
  return blob.schedules.length && blob.schedules.every((s) => !s.enabled)
    ? "Paused"
    : "Ready when you ask";
}

const specialistLine = (blob: Blob, now: Date): CrewLine => ({
  kind: "specialist",
  id: blob.id,
  name: blob.name,
  sub: stateOf(blob, now),
  words: `${blob.name} ${blob.job}`,
  art: <God look={lookOf(blob)} size={28} still />,
  working: blob.running,
  you: Boolean(blob.waiting),
});

function groupLine(group: Band, blobs: readonly Blob[]): CrewLine {
  const heads = group.members.flatMap((id) => blobs.find((b) => b.id === id) ?? []).slice(0, HEADS);
  const said = group.lastMessage;
  return {
    kind: "group",
    id: group.id,
    name: group.name,
    sub: said ? `${said.authorName}: ${plainSummary(said.text)}` : "No messages yet",
    words: group.name,
    art: heads.length ? (
      <span className="rf-side-trio">
        {heads.map((b) => (
          <God key={b.id} look={lookOf(b)} size={20} still />
        ))}
      </span>
    ) : (
      <UsersThreeIcon size={20} />
    ),
    working: group.typing.length > 0,
    you: Boolean(group.waiting),
  };
}

export function SideCrew({
  nav,
  current,
  host = "",
}: {
  nav: RoomNav;
  /** The one open beside it. */
  current?: CrewPick | undefined;
  /** Whose specialists they are. */
  host?: string | undefined;
}): React.ReactElement {
  const aside = useAside();
  const { crew, error, again } = useCrew(aside?.stamp ?? 0, host);
  const [query, setQuery] = useState("");
  const now = new Date(useNow());
  const list = useRef<HTMLDivElement>(null);

  const isCurrent = (line: CrewPick): boolean =>
    line.kind === current?.kind && line.id === current.id;
  const needle = query.trim().toLowerCase();
  const found = (lines: readonly CrewLine[]): readonly CrewLine[] =>
    needle ? lines.filter((line) => line.words.toLowerCase().includes(needle)) : lines;
  const groups = found(crew?.groups.map((g) => groupLine(g, crew.blobs)) ?? []);
  const specialists = found(crew?.blobs.map((b) => specialistLine(b, now)) ?? []);
  const listed = [...groups, ...specialists].some(isCurrent);

  // Only the list moves: scrollIntoView would take the page with it.
  useLayoutEffect(() => {
    const box = list.current;
    const row = box?.querySelector(".is-on");
    if (!listed || !box || !row) return;
    const room = box.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    const above = room.top + FADE.top - at.top;
    const below = at.bottom - (room.bottom - FADE.bottom);
    if (above > 0) box.scrollTop -= above;
    else if (below > 0) box.scrollTop += below;
  }, [current?.kind, current?.id, listed]);

  const create = (): void => nav.crew("specialist", null);
  const rows = (name: string, lines: readonly CrewLine[]): React.ReactElement | null =>
    lines.length ? (
      <section className="rf-side-group" aria-label={name}>
        <h3>{name}</h3>
        <ul className="rf-side-rows">
          {lines.map((line) => (
            <CrewRow
              key={line.id}
              line={line}
              on={isCurrent(line)}
              live={isCurrent(line) ? (aside?.live ?? null) : null}
              onOpen={() => nav.crew(line.kind, line.id)}
            />
          ))}
        </ul>
      </section>
    ) : null;

  return (
    <>
      {aside?.slot &&
        createPortal(
          <button
            type="button"
            className="rf-icon-btn"
            aria-label="New specialist"
            title="New specialist"
            onClick={create}
          >
            <NotePencilIcon size={17} aria-hidden="true" />
          </button>,
          aside.slot,
        )}
      <div className="rf-side-room">
        <h2>Specialists</h2>
        <button type="button" className="rf-text" onClick={() => nav.go("specialists")}>
          See all
          <ArrowRightIcon size={13} aria-hidden="true" />
        </button>
      </div>
      <label className="rf-side-find">
        <MagnifyingGlassIcon size={14} aria-hidden="true" />
        <input
          type="search"
          placeholder="Find a specialist"
          aria-label="Find a specialist"
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div
        ref={list}
        className="rf-side-list"
        role="region"
        aria-label="Specialists, scrollable"
        tabIndex={0}
      >
        {error && (
          <div className="rf-side-none" role="alert">
            <p>{error}</p>
            <button type="button" className="rf-text" onClick={again}>
              Try again
            </button>
          </div>
        )}
        {!crew ? (
          !error && (
            <div role="status">
              <span className="rf-sr">Loading…</span>
              <ListSkeleton rows={4} />
            </div>
          )
        ) : needle && !groups.length && !specialists.length ? (
          <p className="rf-side-none" role="status">
            Nothing matches that.
          </p>
        ) : (
          <>
            {rows("Groups", groups)}
            {rows("Specialists", specialists)}
            {!crew.blobs.length && (
              <>
                <p className="rf-side-none">No specialists yet.</p>
                <button type="button" className="rf-text" onClick={create}>
                  New specialist
                </button>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

function CrewRow({
  line,
  on,
  live,
  onOpen,
}: {
  line: CrewLine;
  on: boolean;
  /** How the open one is doing, which its own page knows sooner. */
  live: Aside["live"];
  onOpen: () => void;
}): React.ReactElement {
  return (
    <li className={`rf-side-row rf-side-crew${on ? " is-on" : ""}`}>
      <button
        type="button"
        className="rf-side-open-row"
        aria-current={on ? "true" : undefined}
        title={line.name}
        onClick={() => {
          if (!on) onOpen();
        }}
      >
        <span className="rf-side-art" aria-hidden="true">
          {line.art}
        </span>
        <span className="rf-side-name">
          <span>{line.name}</span>
          <small>{line.sub}</small>
        </span>
        {(live ? live === "you" : line.you) ? (
          <span className="rf-side-dot">
            <span className="rf-sr">Needs you</span>
          </span>
        ) : (
          (live === "working" || line.working) && (
            <span className="rf-when rf-side-busy">Working</span>
          )
        )}
      </button>
    </li>
  );
}
