// How hard Kleio thinks: the levels a model has, and moving between them.

import { useCallback, useEffect, useRef, useState } from "react";
import { cycleThinking, type ThinkingState } from "../../../agent";

export interface ThinkingChoice {
  /** `null` is no thinking. */
  level: string | null;
  label: string;
  why: string;
}

const CHOICES: readonly ThinkingChoice[] = [
  { level: null, label: "Off", why: "Answers straight away" },
  { level: "low", label: "Low", why: "A quick think" },
  { level: "medium", label: "Medium", why: "A good balance" },
  { level: "high", label: "High", why: "Takes more care" },
  { level: "xhigh", label: "X-High", why: "Checks itself twice" },
  { level: "max", label: "Max", why: "Takes its time" },
  { level: "ultra", label: "Ultra", why: "Takes the longest" },
];

/** Where a level sits on the whole scale, from 0 for off. */
export const thinkingAt = (level: string | null | undefined): number =>
  Math.max(
    0,
    CHOICES.findIndex((choice) => choice.level === (level ?? null)),
  );

export const thinkingLabel = (level: string | null | undefined): string =>
  CHOICES.find((choice) => choice.level === (level ?? null))?.label ?? level ?? "Off";

/** The levels a model has, lowest first; none when it can't think. */
export function thinkingChoices(
  levels: readonly string[],
  requiresThinking = false,
): ThinkingChoice[] {
  if (levels.length === 0) return [];
  return CHOICES.filter(({ level }) =>
    level === null ? !requiresThinking : levels.includes(level),
  );
}

// The app can only cycle, so step until the level is reached. A full turn of
// the cycle without it stops back where it started, changing nothing.
export async function applyThinkingLevel(
  target: string | null,
  start: string | null,
  cycle: () => Promise<ThinkingState | null> = cycleThinking,
): Promise<boolean> {
  if (target === start) return true;
  for (let step = 0; step < CHOICES.length; step++) {
    const result = await cycle();
    if (!result) return false;
    if (result.thinkingLevel === target) return true;
    if (result.thinkingLevel === start) return false;
  }
  return false;
}

/** The level in use, and a way to set it. It shows the one asked for while the change is on its way. */
export function useThinkingLevel(
  saved: string | null,
  { onSet, onFail }: { onSet: (level: string | null) => void; onFail: () => void },
): [level: string | null, set: (level: string | null) => void] {
  const [asked, setAsked] = useState<{ level: string | null } | null>(null);
  const latest = useRef({ saved, onSet, onFail });
  useEffect(() => {
    latest.current = { saved, onSet, onFail };
  });
  const target = useRef<string | null>(null);
  const moving = useRef(false);
  const set = useCallback((level: string | null): void => {
    target.current = level;
    setAsked({ level });
    // One change at a time: two cycling at once would never land.
    if (moving.current) return;
    moving.current = true;
    void (async () => {
      let at = latest.current.saved;
      try {
        while (at !== target.current) {
          const next = target.current;
          if (!(await applyThinkingLevel(next, at))) {
            latest.current.onFail();
            return;
          }
          at = next;
          latest.current.onSet(at);
        }
      } catch {
        latest.current.onFail();
      } finally {
        moving.current = false;
        setAsked(null);
      }
    })();
  }, []);
  return [asked ? asked.level : saved, set];
}
