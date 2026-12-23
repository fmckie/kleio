import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { atomicWrite } from "./session-storage.js";

/**
 * Names people give their chats and sessions, kept apart from the conversations: a
 * rename never touches a conversation's file, so it can't lose words, reorder the list
 * or be undone by a session that is open. Keyed by conversation id, which every
 * compaction checkpoint of a conversation shares.
 */
const SESSION_NAMES_FILE = "session-names.json";
export const SESSION_NAME_MAX = 80;

const fileSchema = z.looseObject({ names: z.record(z.string(), z.string()) });
type NamesFile = z.infer<typeof fileSchema>;

/** Beside the coding store; the chat and Motion stores are its siblings and share it. */
export function sessionNamesPath(coderSessionsDir: string): string {
  return path.resolve(coderSessionsDir, "..", SESSION_NAMES_FILE);
}

async function read(file: string): Promise<NamesFile> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { names: {} };
    throw error;
  }
  return fileSchema.parse(JSON.parse(raw));
}

/** Every name given. A file that can't be read leaves the lists with their own titles. */
export async function readSessionNames(
  coderSessionsDir: string,
): Promise<ReadonlyMap<string, string>> {
  try {
    return new Map(Object.entries((await read(sessionNamesPath(coderSessionsDir))).names));
  } catch {
    return new Map();
  }
}

// Read, changed and written back: one at a time, in this process.
let writes: Promise<unknown> = Promise.resolve();

/**
 * Give a conversation a name, or take it back with null. Throws rather than replace a
 * file it couldn't read, which would lose every other name.
 */
export function saveSessionName(
  coderSessionsDir: string,
  conversationId: string,
  name: string | null,
): Promise<void> {
  const change = async (): Promise<void> => {
    const file = sessionNamesPath(coderSessionsDir);
    const kept = await read(file);
    if ((Object.hasOwn(kept.names, conversationId) ? kept.names[conversationId] : null) === name)
      return;
    const names = new Map(Object.entries(kept.names));
    if (name === null) names.delete(conversationId);
    else names.set(conversationId, name);
    await atomicWrite(
      file,
      `${JSON.stringify({ ...kept, names: Object.fromEntries(names) }, null, 2)}\n`,
    );
  };
  const next = writes.then(change, change);
  writes = next.catch(() => {});
  return next;
}

/** One line, trimmed; null when nothing is left. */
export function cleanSessionName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/\s+/g, " ").trim().slice(0, SESSION_NAME_MAX).trim() || null;
}
