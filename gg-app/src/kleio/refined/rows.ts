// One line in a section's list, whatever the section: what the Mac and the iPhone
// draw from (RoomPage.tsx), and the words and groups they share.

import { useCallback, useEffect, useMemo, useState } from "react";
import { keep, readKept } from "./kept";

export interface RoomRow {
  /** Stays the same however the row is renamed or moves. */
  readonly key: string;
  readonly title: string;
  /** When it was last active; without it, `ago` is the host's own words. */
  readonly at?: number;
  readonly ago: string;
  readonly note?: { readonly text: string; readonly tone?: "you" | "live"; readonly tip?: string };
  /** The one that is open behind this list. */
  readonly current?: boolean;
  /** It is being removed. */
  readonly leaving?: boolean;
  /** Searched as well as the title. */
  readonly words?: string;
  /** A short fact or two, shown with its details. */
  readonly facts: React.ReactNode;
  /** What was last said, or how to find out. Null when nothing was. */
  readonly last?: string | (() => Promise<string | null>);
  /** The iPhone's second line, where a section has one. */
  readonly sub?: string;
  /** The iPhone's picture beside it. */
  readonly art?: React.ReactNode;
  readonly tip?: string;
  readonly open: () => void;
  readonly rename?: RowRename;
  readonly remove?: RowRemove;
}

export interface RowRename {
  readonly value: string;
  readonly max: number;
  /** Shown in an empty field: what it goes back to. Without it a name is required. */
  readonly own?: string;
  /** Null when it is saved, else why not. */
  readonly save: (name: string) => Promise<string | null>;
}

export interface RowRemove {
  /** "Delete" or "Hide". */
  readonly act: string;
  /** Names the row, for a screen reader. */
  readonly name: string;
  /** Asked once, in the row. Without it there is nothing to lose and nothing is asked. */
  readonly ask?: { readonly words: string; readonly yes: string; readonly no: string };
  readonly run: () => void;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "2 min", "1 hr", "Yesterday", "5 days"; or "2m", "1h", "1d", "5d" where room is short. */
export function whenWords(row: Pick<RoomRow, "at" | "ago">, now: number, short = false): string {
  if (!row.at) return row.ago.replace(/ ago$/, "");
  const passed = Math.max(0, now - row.at);
  if (passed < MIN) return short ? "now" : "Now";
  const say = (n: number, one: string, many: string, letter: string): string =>
    short ? `${n}${letter}` : `${n} ${n === 1 ? one : many}`;
  if (passed < HOUR) return say(Math.floor(passed / MIN), "min", "min", "m");
  const today = startOfDay(now);
  if (row.at >= today) return say(Math.floor(passed / HOUR), "hr", "hr", "h");
  // By the calendar: late last night is yesterday, not "9 hr".
  const days = Math.round((today - startOfDay(row.at)) / DAY);
  if (days === 1) return short ? "1d" : "Yesterday";
  if (days < 14) return say(days, "day", "days", "d");
  if (days < 61) return say(Math.floor(days / 7), "week", "weeks", "w");
  if (days < 365) return say(Math.floor(days / 30.5), "month", "months", "mo");
  return say(Math.floor(days / 365), "year", "years", "y");
}

/** The same, as a sentence: for the iPhone, where a row can show how it's going instead. */
export function lastActive(row: Pick<RoomRow, "at" | "ago">, now: number): string {
  if (!row.at && !row.ago) return "";
  const when = whenWords(row, now, false);
  if (when === "Now") return "Last active just now";
  return `Last active ${when === "Yesterday" ? "yesterday" : `${when} ago`}`;
}

function startOfDay(ms: number): number {
  const day = new Date(ms);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
}

export const isToday = (row: Pick<RoomRow, "at">, now: number): boolean =>
  row.at !== undefined && row.at >= startOfDay(now);

/** The newest few always show; after that, only the last days do. */
const ALWAYS = 5;
const LATELY = 3 * DAY;

/** The rows to show, and the ones behind "Show earlier". Newest first, as they came. */
export function splitEarlier(
  rows: readonly RoomRow[],
  now: number,
): readonly [now: readonly RoomRow[], earlier: readonly RoomRow[]] {
  const old = rows.findIndex((row) => row.at !== undefined && now - row.at > LATELY);
  const cut = old < 0 ? rows.length : Math.max(old, ALWAYS);
  return [rows.slice(0, cut), rows.slice(cut)];
}

export function findRows(rows: readonly RoomRow[], query: string): readonly RoomRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  // A line that only counts messages isn't something to find.
  return rows.filter((row) =>
    `${row.title} ${row.words ?? ""} ${row.sub === row.facts ? "" : (row.sub ?? "")}`
      .toLowerCase()
      .includes(needle),
  );
}

/** The time now, kept fresh while a list is on screen. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MIN);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

// ── Pins: kept on this device, by a conversation's own id ──

export type PinRoom = "chat" | "code";
const PINS_KEY = "kleio.pins";
/** More than anyone pins; a list of long-gone ones shouldn't grow for ever. */
const PINS_MAX = 60;

function pinsIn(room: PinRoom): readonly string[] {
  const kept = readKept(PINS_KEY)[room];
  return Array.isArray(kept)
    ? kept.filter((key: unknown): key is string => typeof key === "string")
    : [];
}

export function usePins(
  room: PinRoom,
): readonly [pinned: ReadonlySet<string>, toggle: (key: string) => void] {
  const [pins, setPins] = useState(() => pinsIn(room));
  const toggle = useCallback(
    (key: string): void => {
      const was = pinsIn(room);
      const next = was.includes(key)
        ? was.filter((one) => one !== key)
        : [key, ...was].slice(0, PINS_MAX);
      keep(PINS_KEY, { [room]: next });
      setPins(next);
    },
    [room],
  );
  return [useMemo(() => new Set(pins), [pins]), toggle];
}
