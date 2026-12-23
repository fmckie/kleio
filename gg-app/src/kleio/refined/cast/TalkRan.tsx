// When a scheduled run in a specialist's chat ran. The conversation itself carries no
// times, so each run is found in the host's list by its schedule and what it replied.

import type { HistoryEntry } from "../../../agent";
import { formatClock, scheduledPrompt } from "../../blobFormat";
import type { Run } from "../../kleioApi";

/** All the host has to go on when a quiet run said no more than this (blobs.ts there). */
const ONLY_QUIET = /^[\s*_"“]*nothing to report[\s.!*_"”]*$/i;

/** "Today, 08:02", "Yesterday, 08:02", "Mon 14 Dec, 08:02", with the year once it is another
 *  one. */
export function ranOn(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (then.toDateString() === now.toDateString()) return `Today, ${formatClock(iso)}`;
  if (then.toDateString() === yesterday.toDateString()) return `Yesterday, ${formatClock(iso)}`;
  const day = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  })
    .format(then)
    .replace(",", "");
  return `${day}, ${formatClock(iso)}`;
}

/** Whether a reply is the one a finished run kept. */
function saidBy(run: Run, reply: string): boolean {
  const summary = run.summary?.trim();
  return summary ? reply.includes(summary) : Boolean(run.quiet) && ONLY_QUIET.test(reply);
}

/** The run behind each scheduled message, by its place in the conversation. Left out when no
 *  run is surely that one. */
export function runsOf(
  history: readonly HistoryEntry[],
  runs: readonly Run[],
): ReadonlyMap<number, Run> {
  const found = new Map<number, Run>();
  let left = [...runs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  let reply = "";
  let newest = true;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (!m || m.compacted) continue;
    if (m.role === "assistant") {
      reply ||= m.text.trim();
      continue;
    }
    const label = scheduledPrompt(m.text)?.label;
    if (label !== undefined) {
      const at = left.findIndex(
        (r) => r.label === label && (r.endedAt ? saidBy(r, reply) : newest),
      );
      const run = left[at];
      if (run) {
        found.set(i, run);
        left = left.slice(at + 1);
      }
    }
    reply = "";
    newest = false;
  }
  return found;
}

export function TalkRan({ at }: { at: string }): React.ReactElement {
  return <time dateTime={at}>{ranOn(at)}</time>;
}
