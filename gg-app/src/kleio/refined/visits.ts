// When each section was last on screen on this device, so it can say what has happened
// since. Kept while someone is there, not when they arrive: what they saw isn't news.

import { useEffect } from "react";
import type { WelcomeSection } from "../welcomeSeen";

export const VISITS_KEY = "kleio.visits";
export type VisitedSection = Exclude<WelcomeSection, "voice">;

/** A shorter absence than this isn't one. */
const AWAY_MS = 10 * 60_000;
const KEEP_MS = 60_000;

function read(): Partial<Record<VisitedSection, number>> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(VISITS_KEY) ?? "{}");
    return typeof kept === "object" && kept !== null && !Array.isArray(kept) ? kept : {};
  } catch {
    return {};
  }
}

export function markVisit(section: VisitedSection, at = Date.now()): void {
  try {
    localStorage.setItem(VISITS_KEY, JSON.stringify({ ...read(), [section]: at }));
  } catch {
    // Not kept: then nothing is ever news here.
  }
}

/** When the person left the section, or null while they haven't been away. */
export function awaySince(section: VisitedSection, now = Date.now()): number | null {
  const at = read()[section];
  return typeof at === "number" && Number.isFinite(at) && now - at >= AWAY_MS ? at : null;
}

/** Someone is in this section (or in none). */
export function useStay(section: VisitedSection | null): void {
  useEffect(() => {
    if (!section) return;
    // Not at once: the section still has to say what happened before now.
    const here = (): void => {
      if (document.hasFocus()) markVisit(section);
    };
    const left = (): void => {
      if (document.visibilityState === "hidden") markVisit(section);
    };
    const timer = window.setInterval(here, KEEP_MS);
    const blur = (): void => markVisit(section);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", left);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", left);
      markVisit(section);
    };
  }, [section]);
}
