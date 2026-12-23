// Which sections have introduced themselves on this device (welcome/Welcome.tsx).
// A section's welcome shows on the first visit, unless work is already there:
// whoever made it knows the section. Settings can ask for them all again.

import { useCallback, useEffect, useRef, useState } from "react";
import { transitionSettled, withViewTransition } from "../view-transition";
import { loadWelcome } from "./welcome/LazyWelcome";

export const WELCOMES_KEY = "kleio.welcomes";

export const WELCOME_SECTIONS = [
  "chat",
  "code",
  "motion",
  "goals",
  "specialists",
  "voice",
] as const;
export type WelcomeSection = (typeof WELCOME_SECTIONS)[number];

type Marks = Partial<Record<WelcomeSection, "seen" | "again">>;

/** Null when the store can't be read: then nobody is welcomed, rather than every time. */
function read(): Marks | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(WELCOMES_KEY);
  } catch {
    return null;
  }
  const marks: Marks = {};
  try {
    const kept: unknown = JSON.parse(raw ?? "{}");
    if (typeof kept !== "object" || kept === null) return marks;
    for (const section of WELCOME_SECTIONS) {
      const mark = (kept as Record<string, unknown>)[section];
      if (mark === "seen" || mark === "again") marks[section] = mark;
    }
  } catch {
    // Unreadable marks are the same as none.
  }
  return marks;
}

function write(marks: Marks): boolean {
  try {
    localStorage.setItem(WELCOMES_KEY, JSON.stringify(marks));
    return true;
  } catch {
    return false;
  }
}

export function welcomeOwed(section: WelcomeSection, hasWork: boolean): boolean {
  const marks = read();
  if (!marks) return false;
  const mark = marks[section];
  return mark === "again" || (mark === undefined && !hasWork);
}

export function markWelcomed(section: WelcomeSection): void {
  const marks = read();
  if (marks && marks[section] !== "seen") write({ ...marks, [section]: "seen" });
}

/** Whether no section has introduced itself here yet: someone's first day, as far as this device knows. */
export function newHere(): boolean {
  const marks = read();
  return marks !== null && !Object.values(marks).includes("seen");
}

/** Every section introduces itself once more, work or not. False if that couldn't be kept. */
export function showWelcomesAgain(): boolean {
  return write(Object.fromEntries(WELCOME_SECTIONS.map((section) => [section, "again"])));
}

/** Opens a section's window with its plate travelling into it, once the page has arrived. */
export async function openWindow(show: () => void): Promise<void> {
  await Promise.all([loadWelcome().catch(() => {}), transitionSettled()]);
  withViewTransition(show);
}

/**
 * Whether this visit shows the section's welcome, and how to close or show it. `hasWork`
 * is null until the section's list has been read, and the first answer decides.
 */
export function useWelcome(
  section: WelcomeSection,
  hasWork: boolean | null,
): readonly [open: boolean, close: () => void, show: () => void] {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => void openWindow(() => setOpen(true)), []);
  const decided = useRef(false);
  useEffect(() => {
    if (hasWork === null || decided.current) return;
    decided.current = true;
    if (welcomeOwed(section, hasWork)) show();
    else markWelcomed(section);
  }, [section, hasWork, show]);
  const close = useCallback(() => {
    markWelcomed(section);
    setOpen(false);
  }, [section]);
  return [open, close, show];
}
