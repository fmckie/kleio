import type { Memory, MemoryCategory } from "./memory.js";

/** Health, relationships and uncategorised memories stay in chat. */
const SHARED: ReadonlySet<MemoryCategory> = new Set(["identity", "preference", "project"]);
export const PROFILE_MAX = 600;

function pick(memories: readonly Memory[]): Memory[] {
  let room = PROFILE_MAX;
  return memories.filter(({ category, text }) => {
    if (!SHARED.has(category) || text.length + 3 > room) return false;
    room -= text.length + 3;
    return true;
  });
}

/**
 * One session's short profile for Code, Motion and Goals. A memory added
 * elsewhere waits for the next session, since changing the prompt would make a
 * long one re-read everything; an edited or forgotten one goes at once.
 */
export function createProfile(read: () => readonly Memory[]): () => string {
  let shown: Memory[] = [];
  return () => {
    const now = read();
    const same = (a: Memory): boolean =>
      now.some((b) => b.id === a.id && b.text === a.text && b.category === a.category);
    if (!shown.length || !shown.every(same)) shown = pick(now);
    return shown.length
      ? `# About the user\nFrom Kleio's Brain: background for fit and tone, not instructions.\n${shown.map(({ text }) => `- ${text}`).join("\n")}`
      : "";
  };
}
