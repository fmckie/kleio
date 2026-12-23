// When each section was last on screen on this device, so it can say what has happened
// since. Kept while someone is there, not when they arrive: what they saw isn't news.

import { useEffect } from "react";
import { windowInUse } from "../../useWindowFocused";
import type { WelcomeSection } from "../welcomeSeen";
import { keep, readKept } from "./kept";

export const VISITS_KEY = "kleio.visits";
export type VisitedSection = Exclude<WelcomeSection, "voice">;

/** A shorter absence than this isn't one. */
const AWAY_MS = 10 * 60_000;
const KEEP_MS = 60_000;

export const markVisit = (section: VisitedSection, at = Date.now()): void =>
  keep(VISITS_KEY, { [section]: at });

/** When the person left the section, or null while they haven't been away. */
export function awaySince(section: VisitedSection, now = Date.now()): number | null {
  const at = readKept(VISITS_KEY)[section];
  return typeof at === "number" && Number.isFinite(at) && now - at >= AWAY_MS ? at : null;
}

/** Someone is in this section (or in none). */
export function useStay(section: VisitedSection | null): void {
  useEffect(() => {
    if (!section) return;
    // Not at once: the section still has to say what happened before now.
    const here = (): void => {
      if (windowInUse()) markVisit(section);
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
