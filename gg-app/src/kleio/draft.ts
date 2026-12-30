// What you were writing, kept on this device for each chat: leaving a chat, closing the app or
// iOS ending it in the background doesn't lose it. Sent or cleared, it's gone.

import { useCallback, useLayoutEffect, useRef } from "react";
import { localStorageOrNull } from "../app-entry-view";

const STORE = "kleio.drafts";
/** The latest chats only, and no draft so long that it crowds out the rest of the storage. */
const MOST = 40;
const LONGEST = 20_000;

type Kept = Record<string, { text: string; at: number }>;

function read(): Kept {
  try {
    const kept: unknown = JSON.parse(localStorageOrNull()?.getItem(STORE) ?? "{}");
    return kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Kept) : {};
  } catch {
    return {};
  }
}

export function keptDraft(key: string | null): string {
  const text: unknown = key === null ? "" : read()[key]?.text;
  return typeof text === "string" ? text : "";
}

export function keepDraft(key: string, text: string): void {
  const kept = read();
  if (!text.trim() ? !(key in kept) : kept[key]?.text === text) return;
  if (text.trim()) kept[key] = { text: text.slice(0, LONGEST), at: Date.now() };
  else delete kept[key];
  const latest = Object.entries(kept)
    .sort(([, a], [, b]) => (b.at || 0) - (a.at || 0))
    .slice(0, MOST);
  try {
    localStorageOrNull()?.setItem(STORE, JSON.stringify(Object.fromEntries(latest)));
  } catch {
    // Full, or storage is off: the draft lives as long as the chat stays open.
  }
}

/**
 * Keeps `text` for the chat `key` names, and puts back what was kept when it opens empty.
 * Call what it returns when the words are sent: a first message changes the chat's key in the
 * same breath, which would otherwise look like leaving it with the words still in the box.
 */
export function useKeptDraft(
  key: string | null,
  text: string,
  restore: (kept: string) => void,
): () => void {
  const latest = useRef({ text, restore });
  // Layout effects: a later one could undo a send pressed as soon as the kept words are shown.
  useLayoutEffect(() => {
    if (key === null) return;
    const kept = keptDraft(key);
    if (kept && !latest.current.text.trim()) latest.current.restore(kept);
    const save = (): void => keepDraft(key, latest.current.text);
    // The last thing iOS promises before it may end the app.
    const away = (): void => {
      if (document.hidden) save();
    };
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", save);
    return () => {
      document.removeEventListener("visibilitychange", away);
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [key]);
  // After the effect above, so its goodbye still sees what was in this chat's box.
  useLayoutEffect(() => {
    latest.current = { text, restore };
    if (key === null) return;
    const timer = setTimeout(() => keepDraft(key, text), 300);
    return () => clearTimeout(timer);
  }, [key, text, restore]);
  return useCallback(() => {
    latest.current.text = "";
  }, []);
}
