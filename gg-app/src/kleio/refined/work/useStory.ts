// What this window saw of each turn: who said what, how long it took, and the steps it took.

import { useMemo, useState } from "react";
import type { LiveToolEntry } from "../../../live-tools";
import type { TaskActivity } from "../../../task-activity";
import type { Item } from "../../../transcript-item";
import { stepOf, type Step } from "./Working";
import { tookWords, turnsOf, type Speaker, type Turns } from "./turns";

interface Kept {
  /** The steps of the run in hand. */
  run: readonly LiveToolEntry[];
  /** The end of the task last noted. */
  ended: number | null;
  /** By the row a name is above. */
  notes: Readonly<Record<number, string>>;
  /** By the row they came after. */
  steps: Readonly<Record<number, readonly Step[]>>;
}
const NOTHING: Kept = { run: [], ended: null, notes: {}, steps: {} };

/** The last row of what was done, before anything still waiting its turn. */
function lastRow(items: readonly Item[]): number | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!(item.kind === "user" && item.queued)) return item.id;
  }
  return null;
}

export interface Story {
  turns: Turns;
  note: (id: number, who: Speaker) => string | undefined;
  steps: (id: number) => readonly Step[] | undefined;
}

export function useStory({
  items,
  activity,
  running,
  feed,
  model,
}: {
  items: readonly Item[];
  activity: TaskActivity;
  running: boolean;
  feed: readonly LiveToolEntry[];
  /** The model in use, as the by-line says it. */
  model: string;
}): Story {
  const turns = useMemo(() => turnsOf(items), [items]);
  const [kept, setKept] = useState(NOTHING);
  let next = kept;
  if (feed.length > 0 && feed !== kept.run) next = { ...next, run: feed };
  else if (feed.length === 0 && kept.run.length > 0) {
    // The feed empties as a run ends: its steps stay with what it said.
    const after = lastRow(items);
    next = {
      ...next,
      run: [],
      steps: after === null ? next.steps : { ...next.steps, [after]: kept.run.map(stepOf) },
    };
  }
  const { startedAt, endedAt } = activity;
  if (endedAt !== kept.ended) {
    next = { ...next, ended: endedAt };
    if (endedAt !== null && startedAt !== null && turns.kleio !== null) {
      const took = [model, tookWords(endedAt - startedAt)].filter(Boolean).join(", ");
      next.notes = { ...next.notes, [turns.kleio]: took };
    }
  }
  if (next !== kept) setKept(next);

  const reviewing = activity.phase === "reviewing";
  return {
    turns,
    note: (id, who) => {
      if (who === "helper") return undefined;
      if (running && !reviewing && id === turns.kleio)
        return [model, "working"].filter(Boolean).join(", ");
      return next.notes[id];
    },
    steps: (id) => next.steps[id],
  };
}
