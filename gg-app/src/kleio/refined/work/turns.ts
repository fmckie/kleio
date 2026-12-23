// Who is speaking, row by row: a name goes above the first thing each speaker says in a turn.

import type { Item } from "../../../transcript-item";

export type Speaker = "kleio" | "helper";

/** The speaker of a row, "you" for your own, or null for the app's notices. */
function speakerOf(item: Item): Speaker | "you" | null {
  switch (item.kind) {
    case "user":
      return "you";
    case "ken":
    case "autopilot":
      return "helper";
    case "info":
    case "error":
    case "security":
    case "plan_decision":
    case "compaction":
    case "task":
      return null;
    default:
      return "kleio";
  }
}

export interface Turns {
  /** The rows a name goes above, and whose. */
  names: ReadonlyMap<number, Speaker>;
  /** Who spoke last since your last message. */
  last: Speaker | null;
  /** The row Kleio's latest name in this turn is above. */
  kleio: number | null;
}

export function turnsOf(items: readonly Item[]): Turns {
  const names = new Map<number, Speaker>();
  let last: Speaker | null = null;
  let kleio: number | null = null;
  for (const item of items) {
    const who = speakerOf(item);
    if (who === null) continue;
    if (who === "you") {
      // A message still waiting its turn hasn't interrupted anyone.
      if (item.kind === "user" && item.queued) continue;
      last = null;
      kleio = null;
    } else if (last !== who) {
      last = who;
      names.set(item.id, who);
      if (who === "kleio") kleio = item.id;
    }
  }
  return { names, last, kleio };
}

/** How long a turn took: "42 sec", "6 min", "1 hr 5 min". */
export function tookWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} hr${rest ? ` ${rest} min` : ""}`;
}
