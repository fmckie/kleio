// What is in one part of Kleio, beside the work: its name, a field to find in it, and
// one short line a row. Renaming and deleting are on the full page, behind "See all".

import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRightIcon,
  MagnifyingGlassIcon,
  NotePencilIcon,
  PushPinIcon,
  PushPinSlashIcon,
} from "@phosphor-icons/react";
import { ListSkeleton } from "../../../../Skeleton";
import type { RoomPageProps } from "../../RoomPage";
import { prefersStill } from "../../rise";
import { findRows, isToday, useNow, usePins, whenWords, type RoomRow } from "../../rows";
import { Ring } from "../bits";
import { useAside } from "./aside";

export type Pins = ReturnType<typeof usePins>;

export function SideRoom(props: RoomPageProps): React.ReactElement {
  const { section, name, find, query, onQuery, make, also, problem, state, rows, pocket } = props;
  const aside = useAside();
  // Until it is saved, the open session isn't in the list: it is still here.
  const fresh = aside?.here === section && state.kind !== "loading";
  return (
    <>
      {aside?.slot &&
        createPortal(
          <button
            type="button"
            className="rf-icon-btn"
            aria-label={make.label}
            title={make.label}
            disabled={make.disabled}
            onClick={make.run}
          >
            <NotePencilIcon size={17} aria-hidden="true" />
          </button>,
          aside.slot,
        )}
      <div className="rf-side-room">
        <h2>{name}</h2>
        <button type="button" className="rf-text" onClick={() => aside?.seeAll(section)}>
          See all
          <ArrowRightIcon size={13} aria-hidden="true" />
        </button>
      </div>
      <label className="rf-side-find">
        <MagnifyingGlassIcon size={14} aria-hidden="true" />
        <input
          type="search"
          placeholder={find}
          aria-label={find}
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onQuery(event.target.value)}
        />
      </label>
      <div className="rf-side-list" role="region" aria-label={`${name}, scrollable`} tabIndex={0}>
        {problem && (
          <p className="rf-problem" role="alert">
            {problem}
          </p>
        )}
        {state.kind === "loading" ? (
          <div className="rf-waiting" role="status">
            <span className="rf-sr">{state.words ?? "Loading…"}</span>
            <ListSkeleton rows={4} />
          </div>
        ) : state.kind === "words" ? (
          <div className="rf-side-none" role={state.tone}>
            <p>{state.words}</p>
            {state.retry && (
              <button type="button" className="rf-text" onClick={state.retry}>
                Try again
              </button>
            )}
          </div>
        ) : (
          (pocket ?? (
            <Rows
              {...props}
              rows={
                fresh && aside && !rows.some((row) => row.current)
                  ? [unsaved(aside.title), ...rows]
                  : rows
              }
            />
          ))
        )}
        {state.kind === "empty" && !fresh && <p className="rf-side-none">{state.words}</p>}
        {also && state.kind === "empty" && (
          <button type="button" className="rf-text" disabled={also.disabled} onClick={also.run}>
            {also.label}
          </button>
        )}
      </div>
    </>
  );
}

/** The session that is open but hasn't been saved: it can't be opened, pinned or found. */
export const unsaved = (title: string): RoomRow => ({
  key: "unsaved",
  title,
  at: Date.now(),
  ago: "",
  current: true,
  facts: null,
  open: () => {},
});

function Rows({ rows, query, busy, pins: room, none }: RoomPageProps): React.ReactElement {
  const now = useNow();
  const pins = usePins(room ?? "chat");
  const found = findRows(rows, query);
  if (query.trim() && !found.length)
    return (
      <p className="rf-side-none" role="status">
        {none ?? "Nothing matches that."}
      </p>
    );
  if (!room) return <SideRows rows={found} busy={busy} />;
  const pinned = found.filter((row) => pins[0].has(row.key));
  const rest = found.filter((row) => !pins[0].has(row.key));
  return (
    <>
      <Group name="Pinned" rows={pinned} busy={busy} pins={pins} />
      <Group name="Today" rows={rest.filter((row) => isToday(row, now))} busy={busy} pins={pins} />
      <Group
        name="Earlier"
        rows={rest.filter((row) => !isToday(row, now))}
        busy={busy}
        pins={pins}
      />
    </>
  );
}

export function Group({
  name,
  rows,
  busy,
  pins,
}: {
  name: string;
  rows: readonly RoomRow[];
  busy: boolean;
  pins: Pins;
}): React.ReactElement | null {
  if (!rows.length) return null;
  return (
    <section className="rf-side-group" aria-label={name}>
      <h3>{name}</h3>
      <SideRows rows={rows} busy={busy} pins={pins} />
    </section>
  );
}

export function SideRows({
  rows,
  busy,
  pins,
}: {
  rows: readonly RoomRow[];
  busy: boolean;
  pins?: Pins;
}): React.ReactElement {
  const list = useRef<HTMLUListElement>(null);
  const was = useRef(new Map<string, number>());
  // A row that was pinned travels to its new place.
  useLayoutEffect(() => {
    const tops = new Map<string, number>();
    for (const el of list.current?.children ?? []) {
      if (!(el instanceof HTMLElement) || !el.dataset.key) continue;
      tops.set(el.dataset.key, el.offsetTop);
      const from = was.current.get(el.dataset.key);
      const by = from === undefined ? 0 : from - el.offsetTop;
      if (by && !prefersStill() && typeof el.animate === "function")
        el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
          duration: 380,
          easing: "cubic-bezier(0.32, 0.72, 0, 1)",
        });
    }
    was.current = tops;
  }, [rows]);
  return (
    <ul ref={list} className="rf-side-rows">
      {rows.map((row) => (
        <SideRow key={row.key} row={row} busy={busy} pins={pins} />
      ))}
    </ul>
  );
}

function SideRow({
  row,
  busy,
  pins,
}: {
  row: RoomRow;
  busy: boolean;
  pins?: Pins;
}): React.ReactElement {
  const now = useNow();
  const live = useAside()?.live;
  const pinned = pins?.[0].has(row.key) ?? false;
  const working = row.current ? live === "working" : row.note?.tone === "live";
  const you = row.current ? live === "you" : row.note?.tone === "you";
  const saved = row.key !== "unsaved";
  const Pin = pinned ? PushPinSlashIcon : PushPinIcon;
  return (
    <li className={`rf-side-row${row.current ? " is-on" : ""}`} data-key={row.key}>
      <button
        type="button"
        className="rf-side-open-row"
        aria-current={row.current ? "true" : undefined}
        title={row.tip ?? row.title}
        disabled={busy || row.leaving === true}
        onClick={() => {
          if (!row.current) row.open();
        }}
      >
        {row.art && (
          <span className="rf-side-art" aria-hidden="true">
            {row.art}
          </span>
        )}
        <span className="rf-side-name">
          <span>{row.title}</span>
          {row.sub && <small>{row.sub}</small>}
        </span>
        {you && (
          <span className="rf-side-dot">
            <span className="rf-sr">Needs you</span>
          </span>
        )}
        {working ? (
          <>
            <Ring size={14} />
            <span className="rf-sr">Working</span>
          </>
        ) : row.note && !row.note.tone ? (
          <span className="rf-when">{row.note.text}</span>
        ) : (
          <span className="rf-when">{whenWords(row, now, true)}</span>
        )}
      </button>
      {pins && saved && (
        <button
          type="button"
          className="rf-icon-btn rf-side-pin"
          aria-pressed={pinned}
          aria-label={`Pin ${row.title}`}
          title={pinned ? "Unpin" : "Pin"}
          onClick={() => pins[1](row.key)}
        >
          <Pin size={14} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
