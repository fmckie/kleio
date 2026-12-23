import fs from "node:fs/promises";
import type { Message } from "@kleio/ai";
import path from "node:path";
import readline from "node:readline";

import {
  CHAT_AGENT_IDS,
  chatAgentSessionsDir,
  sessionsDirForChatAgent,
  type ChatAgentId,
} from "./chat-agents/index.js";
import {
  listForeignSessions,
  listRecentSessions,
  type RecentSession,
} from "./core/project-discovery.js";
import { SessionManager, type SessionEntry } from "./core/session-manager.js";
import { cleanSessionName, readSessionNames, saveSessionName } from "./core/session-names.js";
import { getUserSessionPrompt } from "./core/session-preview.js";
import {
  isSessionPath,
  isSessionTempPath,
  openSessionReadStream,
  plainSessionPath,
  resolveSessionPath,
  sessionGroupPaths,
} from "./core/session-storage.js";
import { sessionFilesFromMessages } from "./session-files.js";
import { MOTION_SESSIONS_QUERY, motionSessionsDir } from "./motion-agent/motion-agent.js";

const CODING_SESSION_LIMIT = 20;
const CHAT_SESSION_LIMIT = 30;
const MOTION_SESSION_LIMIT = 30;
/** Foreign rows are additive, so keep them a short tail under the native list. */
const FOREIGN_SESSION_LIMIT = 5;

export type SidecarSession = RecentSession & { chatAgent?: ChatAgentId };

/**
 * List coding or chat sessions using the caps exposed by the gg-app sidecar.
 *
 * `homeDir` only exists so tests can point the Claude Code / Codex lookup at a
 * fixture home; production always uses the real one.
 */
export async function listSidecarSessions(
  cwd: string,
  requestedAgent: string | null,
  coderSessionsDir: string,
  homeDir?: string,
): Promise<SidecarSession[]> {
  const names = await readSessionNames(coderSessionsDir);
  if (requestedAgent === MOTION_SESSIONS_QUERY) {
    return listRecentSessions(
      cwd,
      MOTION_SESSION_LIMIT,
      motionSessionsDir(coderSessionsDir),
      names,
    );
  }
  if (requestedAgent !== "all") {
    // Chat agents have their own private stores; only the coding list (no
    // requested agent) shares a cwd with Claude Code and Codex.
    if (requestedAgent) {
      return listRecentSessions(
        cwd,
        CHAT_SESSION_LIMIT,
        sessionsDirForChatAgent(coderSessionsDir, requestedAgent),
        names,
      );
    }
    return listCodingSessions(cwd, coderSessionsDir, names, homeDir);
  }

  const groups = await Promise.all(
    CHAT_AGENT_IDS.map(async (agentId) => {
      const sessions = await listRecentSessions(
        cwd,
        CHAT_SESSION_LIMIT,
        chatAgentSessionsDir(coderSessionsDir, agentId),
        names,
      );
      return sessions.map((session) => ({ ...session, chatAgent: agentId }));
    }),
  );
  const dated = await Promise.all(
    groups.flat().map(async (session) => ({
      session,
      mtime: await fs
        .stat(session.path)
        .then((stat) => stat.mtimeMs)
        .catch(() => 0),
    })),
  );
  return dated
    .sort((left, right) => right.mtime - left.mtime)
    .slice(0, CHAT_SESSION_LIMIT)
    .map(({ session }) => session);
}

/**
 * GG Coder's own sessions for this project plus any Claude Code / Codex
 * transcripts recorded against the same cwd.
 *
 * The project picker already surfaces those stores, so a project can appear
 * *because* it has Claude Code history and then show an empty session list.
 * Foreign rows close that gap; the app imports one on click and opens it.
 *
 * A foreign store being slow or unreadable must never empty the native list,
 * so its failure degrades to "no foreign rows".
 */
async function listCodingSessions(
  cwd: string,
  coderSessionsDir: string,
  names: ReadonlyMap<string, string>,
  homeDir?: string,
): Promise<SidecarSession[]> {
  const [native, foreign] = await Promise.all([
    listRecentSessions(cwd, CODING_SESSION_LIMIT, coderSessionsDir, names),
    listForeignSessions(cwd, FOREIGN_SESSION_LIMIT, homeDir).catch(() => []),
  ]);
  // Native first: a session already resumable here beats one that needs an
  // import, even when the foreign transcript is a little newer.
  return [...native, ...foreign];
}

export type DeleteChatResult =
  | { status: "ok"; removed: number }
  | { status: "invalid"; message: string }
  | { status: "busy"; message: string };

const OPEN_CHAT_MESSAGE = "This chat is open in a window. Close it there first.";
const INVALID_CHAT_MESSAGE = "Only saved chats can be deleted.";

async function realpathOrNull(target: string): Promise<string | null> {
  try {
    return await fs.realpath(target);
  } catch {
    return null;
  }
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** A session file a client named, once it is known to be one folder deep in `storeDirs`. */
type LocatedSession =
  | { status: "found"; dir: string; file: string; conversationId: string }
  | { status: "gone" }
  | { status: "invalid" };

async function locateSession(
  input: unknown,
  storeDirs: readonly string[],
): Promise<LocatedSession> {
  if (
    typeof input !== "string" ||
    !input ||
    !path.isAbsolute(input) ||
    !isSessionPath(input) ||
    isSessionTempPath(input) ||
    input.split(/[\\/]/).includes("..")
  ) {
    return { status: "invalid" };
  }
  const roots = (await Promise.all(storeDirs.map(realpathOrNull))).filter(
    (root): root is string => root !== null,
  );
  const dir = path.dirname(input);
  const realDir = await realpathOrNull(dir);
  if (realDir === null) {
    // Folder already gone: fine if it would have been inside a store.
    return storeDirs.some((root) => isInside(path.resolve(root), path.resolve(dir)))
      ? { status: "gone" }
      : { status: "invalid" };
  }
  // Store root itself or one encoded-cwd folder below it — nothing deeper.
  if (
    !roots.some(
      (root) => realDir === root || (isInside(root, realDir) && path.dirname(realDir) === root),
    )
  ) {
    return { status: "invalid" };
  }
  const file = path.join(realDir, path.basename(input));
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat) return { status: "gone" };
  const conversationId = stat.isFile() ? await readConversationId(file) : null;
  return conversationId
    ? { status: "found", dir: realDir, file, conversationId }
    : { status: "invalid" };
}

const chatStoreDirs = (coderSessionsDir: string): string[] =>
  CHAT_AGENT_IDS.map((id) => chatAgentSessionsDir(coderSessionsDir, id));

/** First-line `conversationId` (falls back to the session id); null if unreadable. */
async function readConversationId(filePath: string): Promise<string | null> {
  let opened: Awaited<ReturnType<typeof openSessionReadStream>> | undefined;
  try {
    opened = await openSessionReadStream(filePath);
    const rl = readline.createInterface({ input: opened.stream, crlfDelay: Infinity });
    for await (const line of rl) {
      rl.close();
      const header = JSON.parse(line) as { type?: unknown; id?: unknown; conversationId?: unknown };
      if (header.type !== "session") return null;
      if (typeof header.conversationId === "string" && header.conversationId) {
        return header.conversationId;
      }
      return typeof header.id === "string" && header.id ? header.id : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    opened?.close();
  }
}

async function removePath(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
  } catch {
    return false;
  }
  await fs.rm(target, { recursive: true, force: true });
  return true;
}

/**
 * Permanently delete one chat conversation: every generation sharing the
 * row's `conversationId` in its encoded-cwd folder, their `.gz` / `.assets`
 * siblings, and redirect stubs that resolve to them. Only paths inside a
 * chat-agent store are accepted; a chat open in any live window is refused.
 * Deleting a chat that is already gone is a no-op success.
 */
export async function deleteChatSession(opts: {
  path: unknown;
  coderSessionsDir: string;
  /** Session paths currently open in live sidecar sessions. */
  openPaths: readonly string[];
}): Promise<DeleteChatResult> {
  const located = await locateSession(opts.path, chatStoreDirs(opts.coderSessionsDir));
  if (located.status === "invalid") return { status: "invalid", message: INVALID_CHAT_MESSAGE };
  if (located.status === "gone") return { status: "ok", removed: 0 };
  const { dir: realDir, conversationId } = located;

  // Every regular session file in the folder whose (redirect-resolved)
  // header belongs to this conversation. Stubs resolve to their target, so
  // they match too.
  const entries = await fs.readdir(realDir, { withFileTypes: true });
  const doomed: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isSessionPath(entry.name) || isSessionTempPath(entry.name)) continue;
    const file = path.join(realDir, entry.name);
    if ((await readConversationId(file)) === conversationId) doomed.push(file);
  }
  const doomedPlain = new Set(doomed.map((file) => plainSessionPath(file)));

  for (const open of opts.openPaths) {
    if (!open) continue;
    const resolved = await resolveSessionPath(open).catch(() => path.resolve(open));
    const real = (await realpathOrNull(resolved)) ?? resolved;
    if (
      doomedPlain.has(plainSessionPath(real)) ||
      doomedPlain.has(plainSessionPath(path.resolve(open)))
    ) {
      return { status: "busy", message: OPEN_CHAT_MESSAGE };
    }
  }

  let removed = 0;
  for (const plain of doomedPlain) {
    const group = sessionGroupPaths(plain);
    const results = await Promise.all([
      removePath(group.plainPath),
      removePath(group.archivePath),
      removePath(group.assetsPath),
    ]);
    if (results.some(Boolean)) removed++;
  }
  // The chat is gone either way: a name left behind names nothing.
  await saveSessionName(opts.coderSessionsDir, conversationId, null).catch(() => {});
  return { status: "ok", removed };
}

const sessionStoreDirs = (coderSessionsDir: string): string[] => [
  coderSessionsDir,
  motionSessionsDir(coderSessionsDir),
  ...chatStoreDirs(coderSessionsDir),
];

/**
 * Name a saved chat, coding session or video, or give it back its own title with an
 * empty name. False when there is no such session here.
 */
export async function renameSession(opts: {
  path: unknown;
  name: unknown;
  coderSessionsDir: string;
}): Promise<boolean> {
  const located = await locateSession(opts.path, sessionStoreDirs(opts.coderSessionsDir));
  if (located.status !== "found") return false;
  await saveSessionName(opts.coderSessionsDir, located.conversationId, cleanSessionName(opts.name));
  return true;
}

/** Enough of a message to know a conversation by. */
const PEEK_TEXT_MAX = 600;

/** The last thing said in a session, or null when nothing was or it isn't here. */
export async function peekSession(opts: {
  path: unknown;
  coderSessionsDir: string;
}): Promise<StoredMessage | null> {
  const located = await locateSession(opts.path, sessionStoreDirs(opts.coderSessionsDir));
  if (located.status !== "found") return null;
  const last = storedMessages(await readStoredBranch(located.file)).pop();
  return last ? { role: last.role, text: clipWords(last.text, PEEK_TEXT_MAX) } : null;
}

// ── Saved sessions, read-only (Kleio's voice) ──────────────────────────────

export type StoredSessionKind = "chat" | "code";

/** A `kind` query value, or null when it isn't one. */
export function parseStoredSessionKind(value: unknown): StoredSessionKind | null {
  return value === "chat" || value === "code" ? value : null;
}

export interface StoredSession {
  /** The newest checkpoint's id; reading looks it up in this same listing. */
  id: string;
  kind: StoredSessionKind;
  /** Which chat agent, for chats. */
  chatAgent?: ChatAgentId;
  /** What the app lists it as: its saved title, else its first prompt. */
  title: string;
  cwd: string;
  /** ISO time of its last write. */
  lastActivity: string;
}

export interface StoredMessage {
  role: "user" | "assistant";
  text: string;
}

const STORED_LIST_DEFAULT = 30;
const STORED_LIST_MAX = 200;
const STORED_READ_DEFAULT = 8;
const STORED_READ_MAX = 40;
/** A title is often a whole first prompt: this much is enough to know it by. */
const STORED_TITLE_MAX = 200;
/** One message's words; a long reply keeps its start. */
const STORED_TEXT_MAX = 8_000;

type StoredRow = StoredSession & { path: string };

function countOr(value: number | undefined, fallback: number, max: number): number {
  return value !== undefined && Number.isInteger(value) && value > 0
    ? Math.min(value, max)
    : fallback;
}

function clipWords(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Every saved chat (from each chat agent) or coding session with messages, newest first. */
async function storedRows(kind: StoredSessionKind, coderSessionsDir: string): Promise<StoredRow[]> {
  const sources: { dir: string; chatAgent?: ChatAgentId }[] =
    kind === "code"
      ? [{ dir: coderSessionsDir }]
      : CHAT_AGENT_IDS.map((chatAgent) => ({
          dir: chatAgentSessionsDir(coderSessionsDir, chatAgent),
          chatAgent,
        }));
  const lists = await Promise.all(
    sources.map(async ({ dir, chatAgent }) => {
      const summaries = await new SessionManager(dir).listAllSummaries();
      return summaries
        .filter((summary) => summary.hasMessages)
        .map((summary): StoredRow => ({
          id: summary.id,
          kind,
          ...(chatAgent ? { chatAgent } : {}),
          title: clipWords(summary.preview?.trim() || "Untitled", STORED_TITLE_MAX),
          cwd: summary.cwd,
          lastActivity: summary.lastActivity,
          path: summary.path,
        }));
    }),
  );
  return lists
    .flat()
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity) || a.id.localeCompare(b.id));
}

function storedSession(row: StoredRow): StoredSession {
  return {
    id: row.id,
    kind: row.kind,
    ...(row.chatAgent ? { chatAgent: row.chatAgent } : {}),
    title: row.title,
    cwd: row.cwd,
    lastActivity: row.lastActivity,
  };
}

/** Saved chats or coding sessions across every folder, newest first. */
export async function listStoredSessions(opts: {
  kind: StoredSessionKind;
  coderSessionsDir: string;
  limit?: number | undefined;
}): Promise<StoredSession[]> {
  const rows = await storedRows(opts.kind, opts.coderSessionsDir);
  const shown = rows.slice(0, countOr(opts.limit, STORED_LIST_DEFAULT, STORED_LIST_MAX));
  return (await withNames(shown, opts.coderSessionsDir)).map(storedSession);
}

/** Rows under the names the person gave them, as the app lists them. */
async function withNames(rows: StoredRow[], coderSessionsDir: string): Promise<StoredRow[]> {
  const names = await readSessionNames(coderSessionsDir);
  if (names.size === 0) return rows;
  return Promise.all(
    rows.map(async (row) => {
      const name = names.get((await readConversationId(row.path)) ?? "");
      return name ? { ...row, title: name } : row;
    }),
  );
}

/**
 * One saved session's latest prompts and replies, oldest first, or null when
 * the listing has no such id (a path is never accepted). Read-only: archives
 * are read in place, never thawed.
 */
export async function readStoredSession(opts: {
  kind: StoredSessionKind;
  id: string;
  coderSessionsDir: string;
  limit?: number | undefined;
  /** Also list the files the session made (`files=1`). */
  files?: boolean | undefined;
}): Promise<{ session: StoredSession; messages: StoredMessage[]; files?: string[] } | null> {
  const found = (await storedRows(opts.kind, opts.coderSessionsDir)).filter(
    (r) => r.id === opts.id,
  );
  const [row] = await withNames(found.slice(0, 1), opts.coderSessionsDir);
  if (!row) return null;
  const branch = await readStoredBranch(row.path);
  const messages = storedMessages(branch);
  return {
    session: storedSession(row),
    messages: messages.slice(-countOr(opts.limit, STORED_READ_DEFAULT, STORED_READ_MAX)),
    ...(opts.files ? { files: sessionFilesFromMessages(branch, row.cwd) } : {}),
  };
}

/** An assistant message's visible words: its text blocks, not thinking or tool calls. */
function replyText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) => {
      if (typeof block !== "object" || block === null) return "";
      const { type, text } = block as { type?: unknown; text?: unknown };
      return type === "text" && typeof text === "string" ? text.trim() : "";
    })
    .filter(Boolean)
    .join("\n\n");
}

/** The active branch's messages, without hidden (runtime-only) ones. */
async function readStoredBranch(filePath: string): Promise<Message[]> {
  let leafId: string | null = null;
  const entries: SessionEntry[] = [];
  const { stream, close } = await openSessionReadStream(filePath);
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line) continue;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        continue; // A torn line, skipped as the loader skips it.
      }
      if (typeof record !== "object" || record === null) continue;
      const { type, leafId: leaf } = record as { type?: unknown; leafId?: unknown };
      if (type === "session") leafId = typeof leaf === "string" ? leaf : null;
      else if (typeof type === "string") entries.push(record as SessionEntry);
    }
  } finally {
    lines.close();
    close();
  }
  const manager = new SessionManager(path.dirname(filePath));
  let messages = manager.getMessages(entries, leafId);
  // A leaf that names nothing here: read it in order rather than say nothing.
  if (messages.length === 0 && leafId) messages = manager.getMessages(entries, null);
  return messages.filter((message) => message.provenance?.visibility !== "hidden");
}

/**
 * The active branch's user-authored prompts and assistant replies, as the app
 * shows them on resume: tool calls and results, thinking, and injected notes
 * (background updates, compaction summaries) are left out.
 */
function storedMessages(messages: readonly Message[]): StoredMessage[] {
  const out: StoredMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const text = getUserSessionPrompt(message.content, message.provenance);
      if (text) out.push({ role: "user", text: clipWords(text, STORED_TEXT_MAX) });
    } else if (message.role === "assistant") {
      const text = replyText(message.content);
      if (text) out.push({ role: "assistant", text: clipWords(text, STORED_TEXT_MAX) });
    }
  }
  return out;
}
