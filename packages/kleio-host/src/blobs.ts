// Blobs: small named helpers, each a pinned chat conversation of its own with
// a persona (name + job) and a model, plus schedules that prompt it on a clock.
//
// State: `blobs.json` next to home.json (atomic write, one at a time), and one
// `runs-<blobId>.jsonl` per Blob. Run lines are appended; a run is written
// when it starts and again when it closes, and a reader keeps the last line
// per id. The file is compacted to the newest 100 runs once it holds 200 lines.
//
// Each Blob's conversation follows the home thread's rules (pinned-thread.ts):
// cwd `<homeCwd>/blobs/<id>`, and every create/resume sends `persona` and
// `model`, since the engine does not persist them. A change to name, job or
// model retires the live session, so the next open resumes the same
// transcript under the new persona/model.
//
// Scheduler: a host ticker (5 s) fires at most one due schedule per tick.
// Missed occurrences are skipped, never replayed. A fire while the Blob's
// conversation is running is logged as a skipped run. A fired run is closed on
// the session's next run_end with the last assistant message as its summary.
// One that fires more than LATE_AFTER_MS after its time (the host was asleep:
// its ticker stops with it) runs once and records `lastRun.late`.
//
// Auto-schedules: creating a Blob (or changing its job) asks the sidecar's
// one-shot `POST /complete` to read timing out of the job (auto-schedules.ts).
// What it finds goes through the same validator as `POST …/schedules` and is
// added with `source: "auto"`; a re-read replaces only the auto ones. The Blob
// is saved first, so a failed extraction never loses it.
//
// Optional, and absent on older records: `thinking` (how hard it thinks),
// `onlyWhenItMatters` (a scheduled run that answers "Nothing to report" is kept
// but marked `quiet`, and nobody is notified) and `waiting` (what it needs from
// its person before it can carry on).

import { randomBytes } from "node:crypto";
import { appendFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Nudge } from "./apns.js";
import { parseAskFrame } from "./ask-push.js";
import {
  EXTRACT_MAX_TOKENS,
  EXTRACT_TIMEOUT_MS,
  extractionPrompt,
  firstJsonObject,
  MAX_AUTO_SCHEDULES,
} from "./auto-schedules.js";
import { nextOccurrence, validTimeZone, type ScheduleKind } from "./blob-schedule.js";
import { atomicWrite } from "./device-registry.js";
import {
  createPinnedThread,
  field,
  type PinnedSession,
  type PinnedSessionError,
  type PinnedThread,
  type SidecarCall,
  sessionIdle,
} from "./pinned-thread.js";
import { err, ok, type Result } from "./result.js";
import { type ActivityEntry, serverToolCalled, toolEnded, toolStarted } from "./tool-activity.js";

export const BLOB_COLORS = [
  "sky",
  "mint",
  "peach",
  "lilac",
  "lemon",
  "rose",
  "coral",
  "amber",
  "teal",
  "indigo",
  "plum",
  "slate",
] as const;
export type BlobColor = (typeof BLOB_COLORS)[number];
export const BLOB_SHAPES = [
  "orb",
  "mochi",
  "drop",
  "puff",
  "pill",
  "cube",
  "ghost",
  "star",
] as const;
export type BlobShape = (typeof BLOB_SHAPES)[number];
export const BLOB_FACES = [
  "calm",
  "happy",
  "curious",
  "sleepy",
  "wink",
  "focused",
  "surprised",
  "cheeky",
] as const;
export type BlobFace = (typeof BLOB_FACES)[number];
/** How hard a Blob thinks, as the engine names it. */
export const BLOB_THINKING = ["off", "low", "medium", "high", "xhigh", "max", "ultra"] as const;
export type BlobThinking = (typeof BLOB_THINKING)[number];
export const DEFAULT_BLOB_MODEL = "local/custom-127-0-0-1-3301/kimi-k3";
export const MAX_BLOBS = 12;
export const MAX_SCHEDULES = 10;
const KEEP_RUNS = 100;
const LIST_RUNS = 50;
const SUMMARY_CHARS = 280;
/** A fired run with no run_end after this long is closed as an error. */
const OPEN_RUN_TIMEOUT_MS = 2 * 3_600_000;
/** A schedule that fires more than this after its time ran late; the 5 s tick is always a little late. */
export const LATE_AFTER_MS = 2 * 60_000;

export interface ScheduleLastRun {
  readonly at: string;
  readonly outcome: "ran" | "skipped" | "error";
  readonly error?: string;
  /** It ran more than LATE_AFTER_MS after its time, `dueAt`: the host was asleep then. */
  readonly late?: { readonly dueAt: string };
}

export interface Schedule {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly kind: ScheduleKind;
  readonly everyMinutes?: number;
  readonly time?: string;
  readonly days?: number[];
  readonly at?: string;
  readonly timezone: string;
  readonly enabled: boolean;
  readonly notify: boolean;
  /** Server-set: "auto" = read out of the job, "manual" = added by POST …/schedules. */
  readonly source: "auto" | "manual";
  readonly nextRunAt: string | null;
  readonly lastRun?: ScheduleLastRun;
}

/** A validated schedule before the server sets id, source and timing state. */
export type ScheduleInput = Omit<Schedule, "id" | "source" | "nextRunAt" | "lastRun">;

/** What a Blob needs from its person: an answer, or an app signed in. */
export type Waiting =
  | { readonly kind: "question"; readonly text: string; readonly since: string }
  | {
      readonly kind: "app";
      readonly toolkit: string;
      readonly name: string;
      readonly since: string;
    };

/** What reading a job for timing did, in POST/PATCH /kleio/blobs answers. */
export interface AutoSchedules {
  readonly status: "ok" | "none" | "failed";
  readonly count: number;
  readonly error?: string;
}

export interface Blob {
  readonly id: string;
  readonly name: string;
  readonly emoji: string;
  readonly color: BlobColor;
  readonly shape: BlobShape;
  readonly face: BlobFace;
  readonly job: string;
  readonly model: string | null;
  /** Absent: as hard as the engine would by itself. */
  readonly thinking?: BlobThinking;
  readonly onlyWhenItMatters?: boolean;
  /** An app its last run needed that isn't signed in. A question is held in memory. */
  readonly waiting?: Waiting;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly sessionId?: string;
  readonly sessionPath?: string | null;
  readonly schedules: Schedule[];
}

export interface Run {
  readonly id: string;
  readonly blobId: string;
  readonly scheduleId: string | null;
  readonly label: string;
  readonly startedAt: string;
  /** Absent while the run is in progress. */
  readonly endedAt?: string;
  readonly outcome: "ok" | "error" | "skipped";
  readonly summary?: string;
  readonly error?: string;
  /** It had nothing to report, so nobody was told. */
  readonly quiet?: true;
}

export type BlobView = Omit<Blob, "sessionPath" | "thinking" | "onlyWhenItMatters"> & {
  thinking: BlobThinking | null;
  onlyWhenItMatters: boolean;
  running: boolean;
  lastRun?: Run;
};

/** A route's answer: status + JSON body. */
export interface Reply {
  readonly status: number;
  readonly body: unknown;
}

export interface BlobsOptions {
  /** blobs.json; runs-<id>.jsonl go next to it. */
  readonly statePath: string;
  /** Parent of each Blob's cwd (`<homeCwd>/blobs`). */
  readonly cwdRoot: string;
  readonly defaultModel: string;
  readonly call: SidecarCall;
  readonly track: (sessionId: string) => Promise<void>;
  readonly untrack: (sessionId: string) => Promise<void>;
  /** The home thread, whose session answers GET /kleio/models. */
  readonly homeSession: () => Promise<Result<PinnedSession, PinnedSessionError>>;
  /** A Blob was deleted (groups drop it). */
  readonly onDeleted?: (blobId: string) => Promise<void>;
  /** A Blob's name, job or model changed (groups retire their sessions with it). */
  readonly onChanged?: (blobId: string) => Promise<void>;
  /** An app that isn't signed in, by its id; null when it is, or when that can't be told. */
  readonly missingApp?: (toolkit: string) => Promise<{ readonly name: string } | null>;
  readonly log?: (msg: string) => void;
  readonly now?: () => Date;
}

export interface Blobs {
  /** Load blobs.json, skip past-due schedules forward. Returns the session ids to track. */
  load(): Promise<string[]>;
  /** A /kleio/blobs or /kleio/models request, or null when the path is not one. */
  route(method: string, path: string, body: () => Promise<unknown>): Promise<Reply | null>;
  /**
   * Every upstream frame of every tracked session. Returns the nudge to send
   * when it closed a scheduled run whose schedule notifies, "quiet" when that
   * run had nothing to report (nobody is told at all), else null.
   */
  onFrame(sessionId: string, raw: string): Nudge | "quiet" | null;
  /** The apps signed in right now: a Blob waiting on one of them no longer is. */
  appsConnected(toolkits: ReadonlySet<string>): Promise<void>;
  /** Fire at most one due schedule. */
  tick(): Promise<void>;
  /**
   * Retire every Blob session that is not mid-run, so its next open resumes
   * the transcript with the current MCP tools. Returns how many were retired.
   */
  retireIdle(): Promise<number>;
  /** Settles once every write started so far has landed. */
  flush(): Promise<void>;
  /** A Blob by id, once blobs.json is loaded. */
  find(blobId: string): Promise<Blob | undefined>;
  /** The model a Blob's conversations use. */
  modelOf(b: Blob): string;
  /** The Blob whose conversation this session is (after load), if any. */
  bySession(sessionId: string): Blob | undefined;
}

// Validators shared with groups.ts. An Invalid is a 400 with its message.
export class Invalid extends Error {}

export const hex = (): string => randomBytes(4).toString("hex");
const chars = (s: string): number => [...s].length;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function text(v: unknown, name: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new Invalid(`${name} is required`);
  const s = v.trim();
  if (chars(s) > max) throw new Invalid(`${name} must be at most ${max} characters`);
  return s;
}

export function emoji(v: unknown): string {
  if (typeof v !== "string" || [...segmenter.segment(v.trim())].length !== 1)
    throw new Invalid("emoji must be a single emoji");
  return v.trim();
}

export function color(v: unknown): BlobColor {
  if (!BLOB_COLORS.includes(v as BlobColor))
    throw new Invalid(`color must be one of ${BLOB_COLORS.join(", ")}`);
  return v as BlobColor;
}

export function shape(v: unknown): BlobShape {
  if (!BLOB_SHAPES.includes(v as BlobShape))
    throw new Invalid(`shape must be one of ${BLOB_SHAPES.join(", ")}`);
  return v as BlobShape;
}

export function face(v: unknown): BlobFace {
  if (!BLOB_FACES.includes(v as BlobFace))
    throw new Invalid(`face must be one of ${BLOB_FACES.join(", ")}`);
  return v as BlobFace;
}

/**
 * The look a Blob gets when none was chosen: FNV-1a (32-bit) over the UTF-16
 * code units of its id; shape from the low 3 bits, face from the next 3. The
 * desktop app computes the same for hosts that predate shape/face, so keep
 * this exactly as it is.
 */
export function defaultLook(id: string): { shape: BlobShape; face: BlobFace } {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return {
    shape: BLOB_SHAPES[h % 8],
    face: BLOB_FACES[Math.floor(h / 8) % 8],
  };
}

/** A stored record's look: a missing or unknown shape/face is its defaultLook. */
function storedLook(b: Blob): { shape: BlobShape; face: BlobFace } {
  const fallback = defaultLook(typeof b.id === "string" ? b.id : "");
  return {
    shape: BLOB_SHAPES.includes(b.shape) ? b.shape : fallback.shape,
    face: BLOB_FACES.includes(b.face) ? b.face : fallback.face,
  };
}

function model(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v !== "string" || !v.trim() || v.length > 200)
    throw new Invalid("model must be a model id or null");
  return v.trim();
}

function thinking(v: unknown): BlobThinking | null {
  if (v === null) return null;
  if (!BLOB_THINKING.includes(v as BlobThinking))
    throw new Invalid(`thinking must be null or one of ${BLOB_THINKING.join(", ")}`);
  return v as BlobThinking;
}

function bool(v: unknown, name: string): boolean {
  if (typeof v !== "boolean") throw new Invalid(`${name} must be true or false`);
  return v;
}

function zone(v: unknown): string {
  const timezone = v === undefined ? "Europe/London" : v;
  if (typeof timezone !== "string" || !validTimeZone(timezone))
    throw new Invalid("timezone must be an IANA time zone, e.g. Europe/London");
  return timezone;
}

export function object(v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new Invalid("body must be a JSON object");
  return v as Record<string, unknown>;
}

const TIMING_KEYS = ["kind", "everyMinutes", "time", "days", "at", "timezone", "enabled"];

/** Validate a whole schedule (input merged over the stored one); timing fields per kind only. */
function scheduleFields(o: Record<string, unknown>): ScheduleInput {
  const kind = o.kind;
  if (kind !== "interval" && kind !== "daily" && kind !== "weekly" && kind !== "once")
    throw new Invalid("kind must be interval, daily, weekly or once");
  const timezone = zone(o.timezone);
  const base = {
    label: text(o.label, "label", 60),
    prompt: text(o.prompt, "prompt", 4000),
    kind,
    timezone,
    enabled: o.enabled === undefined ? true : bool(o.enabled, "enabled"),
    notify: o.notify === undefined ? true : bool(o.notify, "notify"),
  } as const;
  if (kind === "interval") {
    const n = o.everyMinutes;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 15 || n > 525_600)
      throw new Invalid("everyMinutes must be a whole number of minutes, at least 15");
    return { ...base, everyMinutes: n };
  }
  if (kind === "once") {
    if (typeof o.at !== "string" || !Number.isFinite(Date.parse(o.at)))
      throw new Invalid("at must be an ISO date-time");
    return { ...base, at: new Date(Date.parse(o.at)).toISOString() };
  }
  if (typeof o.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.time))
    throw new Invalid("time must be HH:MM (24-hour)");
  if (kind === "daily") return { ...base, time: o.time };
  const days = o.days;
  if (
    !Array.isArray(days) ||
    days.length === 0 ||
    !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  )
    throw new Invalid("days must be a non-empty list of weekdays, 0 = Sunday … 6 = Saturday");
  return { ...base, time: o.time, days: [...new Set(days as number[])].sort() };
}

function parseRun(line: string): Run | null {
  try {
    const r = JSON.parse(line) as Run;
    return typeof r?.id === "string" && typeof r.blobId === "string" ? r : null;
  } catch {
    return null;
  }
}

/** Added to a scheduled prompt while `onlyWhenItMatters` is on. The app leaves it out of the chat. */
export const QUIET_RULE =
  'If nothing here needs my attention, make the first line of your reply exactly "Nothing to report", then say why in one sentence.';
/** Only a whole first line counts: "Nothing to report from Gmail, but…" is news. */
const QUIET_LINE = /^[\s*_"“]*nothing to report[\s.!*_"”]*$/i;

/** A reply that says it found nothing: what it said after that. Null for any other reply. */
export function quietReply(reply: string): string | null {
  const [first = "", ...rest] = reply.trim().split("\n");
  return QUIET_LINE.test(first) ? rest.join("\n").trim() : null;
}

/** Composio's tool for starting a sign-in: called when the app a run needs isn't connected. */
const SIGN_IN_TOOL = /COMPOSIO_MANAGE_CONNECTIONS$/;
const TOOLKIT = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** The app a call to it asks for; null when it names none. */
function appWanted(args: unknown): string | null {
  const list =
    typeof args === "object" && args !== null
      ? (args as { toolkits?: unknown }).toolkits
      : undefined;
  for (const item of Array.isArray(list) ? list : []) {
    const name =
      typeof item === "object" && item !== null ? (item as { name?: unknown }).name : item;
    if (typeof name === "string" && TOOLKIT.test(name.toLowerCase())) return name.toLowerCase();
  }
  return null;
}

interface OpenRun {
  run: Run;
  sessionId: string;
  notify: boolean;
  /** It may answer that there was nothing to report. */
  mayBeQuiet: boolean;
  text: string;
  /** A tool call or turn end came after the text: the next text is a new message. */
  stale: boolean;
  error?: string;
}

export function createBlobs(options: BlobsOptions): Blobs {
  const log = options.log ?? ((): void => {});
  const now = options.now ?? ((): Date => new Date());
  const dir = join(options.statePath, "..");
  let blobs: Blob[] = [];
  let loading: Promise<void> | null = null;
  const threads = new Map<string, PinnedThread>();
  /** Blob sessions with a run in progress, from run_start/run_end frames. */
  const running = new Set<string>();
  /** A fired schedule (or run-now) waiting for its run_end, by Blob id. */
  const open = new Map<string, OpenRun>();
  /** Each Blob's tool calls in its current or last run, by Blob id. */
  const activity = new Map<string, ActivityEntry[]>();
  /** Questions not answered yet, by Blob id, then by the question's id. */
  const asked = new Map<string, Map<string, Waiting>>();
  /** The app each Blob's current run asked to have signed in, by Blob id. */
  const wanted = new Map<string, string>();
  let ticking = false;
  /** blobs.json is there but can't be read: it is never written over. */
  let unreadable = false;

  // ---------------------------------------------------------------- blobs.json

  let writes: Promise<void> = Promise.resolve();
  function save(): Promise<void> {
    if (unreadable) return Promise.resolve();
    const p = writes
      .catch(() => {})
      .then(() => atomicWrite(options.statePath, `${JSON.stringify({ blobs }, null, 2)}\n`, 0o600));
    writes = p;
    return p.catch((e) => log(`[blobs] writing ${options.statePath} failed: ${String(e)}`));
  }

  function loaded(): Promise<void> {
    const unread = (e: unknown): void => {
      log(`[blobs] ${options.statePath} can't be read, so it is left alone: ${String(e)}`);
      unreadable = true;
      // Read again at the next request: it may have been put right.
      loading = null;
    };
    loading ??= readFile(options.statePath, "utf8").then(
      (raw) => {
        try {
          const parsed = JSON.parse(raw) as { blobs?: unknown };
          unreadable = false;
          // Schedules from before auto-schedules read as manual.
          if (Array.isArray(parsed.blobs))
            blobs = (parsed.blobs as Blob[]).map((b) => ({
              ...b,
              // Records from before shape/face get their default look.
              ...storedLook(b),
              schedules: (b.schedules ?? []).map((s) => ({ ...s, source: s.source ?? "manual" })),
            }));
        } catch (e) {
          unread(e);
        }
      },
      (e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT")
          unreadable = false; // first start
        else unread(e);
      },
    );
    return loading;
  }

  const find = (id: string): Blob | undefined => blobs.find((b) => b.id === id);
  function replace(next: Blob): Blob {
    blobs = blobs.map((b) => (b.id === next.id ? next : b));
    return next;
  }
  function replaceSchedule(blobId: string, next: Schedule): void {
    const b = find(blobId);
    if (b) replace({ ...b, schedules: b.schedules.map((s) => (s.id === next.id ? next : s)) });
  }

  // ---------------------------------------------------------------- runs

  const runCache = new Map<string, { runs: Run[]; lines: number }>();
  const runWrites = new Map<string, Promise<void>>();
  const runsPath = (blobId: string): string => join(dir, `runs-${blobId}.jsonl`);

  async function runLog(blobId: string): Promise<{ runs: Run[]; lines: number }> {
    let c = runCache.get(blobId);
    if (c) return c;
    const raw = await readFile(runsPath(blobId), "utf8").catch(() => "");
    const byId = new Map<string, Run>();
    let lines = 0;
    for (const line of raw.split("\n")) {
      const r = line.trim() ? parseRun(line) : null;
      if (!r) continue;
      lines += 1;
      byId.set(r.id, { ...byId.get(r.id), ...r });
    }
    // A concurrent caller may have filled the cache while we read.
    c = runCache.get(blobId) ?? { runs: [...byId.values()].slice(-KEEP_RUNS), lines };
    runCache.set(blobId, c);
    return c;
  }

  /** Write a new or updated run: append its line, compacting when the file grows. */
  function putRun(run: Run): Promise<void> {
    const prev = runWrites.get(run.blobId) ?? Promise.resolve();
    const p = prev
      .catch(() => {})
      .then(async () => {
        const c = await runLog(run.blobId);
        const i = c.runs.findIndex((r) => r.id === run.id);
        if (i >= 0) c.runs[i] = run;
        else c.runs.push(run);
        if (c.runs.length > KEEP_RUNS) c.runs.splice(0, c.runs.length - KEEP_RUNS);
        if (!find(run.blobId)) return; // deleted meanwhile
        if (c.lines + 1 >= 2 * KEEP_RUNS) {
          await atomicWrite(
            runsPath(run.blobId),
            c.runs.map((r) => JSON.stringify(r) + "\n").join(""),
            0o600,
          );
          c.lines = c.runs.length;
        } else {
          await appendFile(runsPath(run.blobId), JSON.stringify(run) + "\n", { mode: 0o600 });
          c.lines += 1;
        }
      });
    runWrites.set(run.blobId, p);
    return p.catch((e) => log(`[blobs] writing runs for ${run.blobId} failed: ${String(e)}`));
  }

  async function lastRun(blobId: string): Promise<Run | undefined> {
    const { runs } = await runLog(blobId);
    return runs[runs.length - 1];
  }

  // ---------------------------------------------------------------- sessions

  function effectiveModel(b: Blob): string {
    return b.model ?? options.defaultModel;
  }

  function thread(blobId: string): PinnedThread {
    let t = threads.get(blobId);
    if (t) return t;
    t = createPinnedThread({
      name: `blob ${blobId}`,
      cwd: join(options.cwdRoot, blobId),
      store: {
        get: async () => {
          const b = find(blobId);
          if (!b) return null;
          return {
            ...(b.sessionId ? { sessionId: b.sessionId } : {}),
            sessionPath: b.sessionPath ?? null,
            createdAt: b.createdAt,
            updatedAt: b.updatedAt,
          };
        },
        put: async (rec) => {
          const b = find(blobId);
          if (!b) return;
          const { sessionId: _old, ...rest } = b;
          replace({
            ...rest,
            ...(rec.sessionId ? { sessionId: rec.sessionId } : {}),
            sessionPath: rec.sessionPath,
          });
          await save();
        },
      },
      sessionFields: () => {
        const b = find(blobId);
        return b
          ? {
              persona: { name: b.name, instructions: b.job },
              model: effectiveModel(b),
              ...(b.thinking ? { thinking: b.thinking } : {}),
            }
          : {};
      },
      call: options.call,
      track: options.track,
      untrack: options.untrack,
      log,
      now,
    });
    threads.set(blobId, t);
    return t;
  }

  function isBusy(b: Blob): boolean {
    return open.has(b.id) || (b.sessionId !== undefined && running.has(b.sessionId));
  }

  async function view(b: Blob): Promise<BlobView> {
    const { sessionPath: _p, waiting: app, ...rest } = b;
    const last = await lastRun(b.id);
    const waiting = [...(asked.get(b.id)?.values() ?? [])][0] ?? app;
    return {
      ...rest,
      // Always there, so an app knows this host has them.
      thinking: b.thinking ?? null,
      onlyWhenItMatters: b.onlyWhenItMatters ?? false,
      running: isBusy(b),
      ...(last ? { lastRun: last } : {}),
      ...(waiting ? { waiting } : {}),
    };
  }

  /** Note or clear the app a Blob waits on. */
  function setWaiting(blobId: string, next: Waiting | null): void {
    const b = find(blobId);
    if (!b || (!next && !b.waiting)) return;
    const { waiting: _old, ...rest } = b;
    replace({ ...rest, ...(next ? { waiting: next } : {}) });
    void save();
  }

  /** A run asked for a sign-in: it waits on that only if the app really isn't signed in. */
  async function noteMissing(blobId: string, sessionId: string, toolkit: string): Promise<void> {
    const app = await options.missingApp?.(toolkit).catch(() => null);
    if (!app || running.has(sessionId)) return;
    setWaiting(blobId, { kind: "app", toolkit, name: app.name, since: now().toISOString() });
  }

  // ---------------------------------------------------------------- scheduling

  /** Initial nextRunAt for a (re)timed schedule. */
  function firstRun(s: ScheduleInput, t: number): string | null {
    if (!s.enabled) return null;
    const next = nextOccurrence(s, t);
    return next === null ? null : new Date(next).toISOString();
  }

  /** The schedule after an occurrence at `due` was handled (fired or skipped) at `t`. */
  function advanced(s: Schedule, due: number, t: number): Schedule {
    if (s.kind === "once") return { ...s, enabled: false, nextRunAt: null };
    const next = nextOccurrence(s, t, due);
    return { ...s, nextRunAt: next === null ? null : new Date(next).toISOString() };
  }

  function closeRun(blobId: string, patch: Partial<Run>): OpenRun | null {
    const o = open.get(blobId);
    if (!o) return null;
    open.delete(blobId);
    o.run = { ...o.run, ...patch, endedAt: now().toISOString() };
    void putRun(o.run);
    if (o.run.outcome === "error" && o.run.scheduleId) {
      const s = find(blobId)?.schedules.find((x) => x.id === o.run.scheduleId);
      if (s) {
        replaceSchedule(blobId, {
          ...s,
          lastRun: { at: o.run.startedAt, outcome: "error", error: o.run.error ?? "failed" },
        });
        void save();
      }
    }
    return o;
  }

  /** Prompt a Blob with a schedule now. Records and returns the run. `dueAt`: the time it was for. */
  async function fire(blobId: string, s: Schedule, dueAt?: number): Promise<Run> {
    const startedAt = now().toISOString();
    const late =
      dueAt !== undefined && Date.parse(startedAt) - dueAt > LATE_AFTER_MS
        ? { dueAt: new Date(dueAt).toISOString() }
        : undefined;
    const base = { id: `r_${hex()}`, blobId, scheduleId: s.id, label: s.label, startedAt };
    const finish = async (run: Run, lastRun: ScheduleLastRun): Promise<Run> => {
      const cur = find(blobId)?.schedules.find((x) => x.id === s.id);
      if (cur) replaceSchedule(blobId, { ...cur, lastRun });
      await Promise.all([putRun(run), save()]);
      return run;
    };
    const failed = (error: string): Promise<Run> => {
      log(`[blobs] ${blobId} "${s.label}" failed: ${error}`);
      return finish(
        { ...base, endedAt: now().toISOString(), outcome: "error", error },
        { at: startedAt, outcome: "error", error },
      );
    };
    const skipped = (): Promise<Run> => {
      log(`[blobs] ${blobId} "${s.label}" skipped: the conversation is running`);
      return finish(
        { ...base, endedAt: startedAt, outcome: "skipped", error: "conversation was busy" },
        { at: startedAt, outcome: "skipped" },
      );
    };

    const b = find(blobId);
    if (!b) return failed("specialist deleted");
    if (isBusy(b)) return skipped();
    const session = await thread(blobId).resolve();
    if (!session.ok)
      return failed(
        session.error.detail
          ? `${session.error.error}: ${session.error.detail}`
          : session.error.error,
      );
    const sessionId = session.value.sessionId;
    // The frames may have missed a run started before the host did.
    const st = await options.call("GET", "/state", { session: sessionId });
    const state = st?.status === 200 ? field(st.body, "runState") : null;
    if (state && state !== "idle") return skipped();
    if (open.has(blobId)) return skipped();

    const run: Run = { ...base, outcome: "ok" };
    const mayBeQuiet = b.onlyWhenItMatters === true;
    open.set(blobId, { run, sessionId, notify: s.notify, mayBeQuiet, text: "", stale: false });
    const done = finish(run, { at: startedAt, outcome: "ran", ...(late ? { late } : {}) });
    if (late) log(`[blobs] ${blobId} "${s.label}" ran late: it was due at ${late.dueAt}`);
    const r = await options.call("POST", "/prompt", {
      session: sessionId,
      body: {
        text: `⏰ Scheduled task "${s.label}":\n${s.prompt}${mayBeQuiet ? `\n\n${QUIET_RULE}` : ""}`,
      },
      timeoutMs: 30_000,
    });
    await done;
    // The sidecar answers 202 (accepted, or queued behind a run the checks
    // above didn't see); either way the run's frames will close it.
    if (r && r.status >= 200 && r.status < 300) {
      log(`[blobs] ${blobId} "${s.label}" fired in ${sessionId}`);
      return open.get(blobId)?.run ?? run;
    }
    const error = r ? `POST /prompt -> ${r.status}` : "sidecar unavailable";
    return (
      closeRun(blobId, { outcome: "error", error })?.run ?? { ...run, outcome: "error", error }
    );
  }

  async function tick(): Promise<void> {
    if (ticking) return;
    ticking = true;
    try {
      await loaded();
      const t = now().getTime();
      for (const [blobId, o] of open)
        if (t - Date.parse(o.run.startedAt) > OPEN_RUN_TIMEOUT_MS)
          closeRun(blobId, { outcome: "error", error: "no end of run seen" });
      let due: { blobId: string; s: Schedule; at: number } | null = null;
      for (const b of blobs)
        for (const s of b.schedules) {
          const at = s.enabled && s.nextRunAt ? Date.parse(s.nextRunAt) : NaN;
          if (at <= t && (!due || at < due.at)) due = { blobId: b.id, s, at };
        }
      if (!due) return;
      // Advance first, so a slow fire can never fire the same occurrence twice.
      replaceSchedule(due.blobId, advanced(due.s, due.at, t));
      await save();
      await fire(due.blobId, due.s, due.at);
    } catch (e) {
      log(`[blobs] tick failed: ${String(e)}`);
    } finally {
      ticking = false;
    }
  }

  // ---------------------------------------------------------------- auto-schedules

  /** Ask the sidecar for the timing in a job; the valid schedules found, at most 5. */
  async function extract(
    job: string,
    modelId: string,
    timezone: string,
  ): Promise<Result<ScheduleInput[], string>> {
    const at = now();
    const r = await options.call("POST", "/complete", {
      body: {
        model: modelId,
        system: extractionPrompt(at, timezone),
        prompt: job,
        maxTokens: EXTRACT_MAX_TOKENS,
        // A second under ours, so the sidecar's own timeout answers first.
        timeoutMs: EXTRACT_TIMEOUT_MS - 1_000,
      },
      timeoutMs: EXTRACT_TIMEOUT_MS,
    });
    if (!r) return err("sidecar unavailable");
    if (r.status !== 200) {
      const detail = field(r.body, "error");
      return err(`POST /complete -> ${r.status}${detail ? `: ${detail}` : ""}`);
    }
    const reply = field(r.body, "text");
    const parsed = reply === null ? null : firstJsonObject(reply);
    const items =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { schedules?: unknown }).schedules
        : undefined;
    if (!Array.isArray(items)) return err("no schedules in the model's reply");
    const t = at.getTime();
    const found: ScheduleInput[] = [];
    for (const item of items) {
      if (found.length >= MAX_AUTO_SCHEDULES) break;
      if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
      const {
        label,
        prompt,
        kind,
        everyMinutes,
        time,
        days,
        at: when,
      } = item as Record<string, unknown>;
      // A "daily" that names days is a weekly one (models write "daily" for
      // "every weekday at 17:30"); a full week of days is plain daily.
      const named = Array.isArray(days) ? [...new Set(days)] : [];
      const fixedKind =
        kind === "daily" && named.length > 0 && named.length < 7
          ? "weekly"
          : kind === "weekly" && named.length === 7
            ? "daily"
            : kind;
      try {
        const f = scheduleFields({
          ...{
            label,
            prompt,
            kind: fixedKind,
            everyMinutes,
            time,
            days: fixedKind === "daily" ? undefined : days,
            at: when,
          },
          timezone,
          enabled: true,
          notify: true,
        });
        if (f.kind !== "once" || Date.parse(f.at!) > t) found.push(f);
      } catch (e) {
        if (!(e instanceof Invalid)) throw e;
      }
    }
    if (items.length > 0 && found.length === 0) return err("the model's schedules were not valid");
    return ok(found);
  }

  /**
   * Read a Blob's job for timing and add what it finds as auto schedules,
   * replacing its earlier auto ones. A failed read leaves the schedules as
   * they are; manual schedules are never touched.
   */
  async function autoSchedule(blobId: string, timezone: string): Promise<AutoSchedules> {
    const b = find(blobId);
    if (!b) return { status: "failed", count: 0, error: "specialist deleted" };
    const r = await extract(b.job, effectiveModel(b), timezone);
    const cur = find(blobId);
    if (!r.ok || !cur) {
      const error = r.ok ? "specialist deleted" : r.error;
      log(`[blobs] ${blobId} auto-schedules failed: ${error}`);
      return { status: "failed", count: 0, error };
    }
    const kept = cur.schedules.filter((s) => s.source !== "auto");
    const t = now().getTime();
    const added: Schedule[] = r.value
      .slice(0, Math.max(0, MAX_SCHEDULES - kept.length))
      .map((f) => ({ id: `s_${hex()}`, ...f, source: "auto", nextRunAt: firstRun(f, t) }));
    replace({ ...cur, schedules: [...kept, ...added] });
    await save();
    log(`[blobs] ${blobId} auto-schedules: ${added.length}`);
    if (added.length === 0 && r.value.length > 0)
      return {
        status: "failed",
        count: 0,
        error: `A specialist can have at most ${MAX_SCHEDULES} schedules`,
      };
    return { status: added.length > 0 ? "ok" : "none", count: added.length };
  }

  async function suggestSchedules(input: unknown): Promise<Reply> {
    const o = object(input);
    const job = text(o.job, "job", 8000);
    const modelId = (o.model === undefined ? null : model(o.model)) ?? options.defaultModel;
    const r = await extract(job, modelId, zone(o.timezone));
    if (!r.ok) return { status: 502, body: { error: r.error } };
    return { status: 200, body: { schedules: r.value } };
  }

  // ---------------------------------------------------------------- routes

  async function createBlob(input: unknown): Promise<Reply> {
    const o = object(input);
    if (blobs.length >= MAX_BLOBS)
      throw new Invalid(`You can have at most ${MAX_BLOBS} specialists; delete one first`);
    const timezone = zone(o.timezone);
    const auto = o.autoSchedule === undefined ? true : bool(o.autoSchedule, "autoSchedule");
    const at = now().toISOString();
    const id = `b_${hex()}`;
    const look = defaultLook(id);
    const think = o.thinking === undefined ? null : thinking(o.thinking);
    const matters =
      o.onlyWhenItMatters !== undefined && bool(o.onlyWhenItMatters, "onlyWhenItMatters");
    const blob: Blob = {
      id,
      name: text(o.name, "name", 40),
      emoji: o.emoji === undefined ? "🫧" : emoji(o.emoji),
      color: o.color === undefined ? "sky" : color(o.color),
      shape: o.shape === undefined ? look.shape : shape(o.shape),
      face: o.face === undefined ? look.face : face(o.face),
      job: text(o.job, "job", 8000),
      model: o.model === undefined ? null : model(o.model),
      ...(think ? { thinking: think } : {}),
      ...(matters ? { onlyWhenItMatters: true } : {}),
      createdAt: at,
      updatedAt: at,
      schedules: [],
    };
    blobs = [...blobs, blob];
    await save();
    log(`[blobs] created ${blob.id} "${blob.name}"`);
    const autoSchedules = auto ? await autoSchedule(blob.id, timezone) : undefined;
    return {
      status: 200,
      body: {
        blob: await view(find(blob.id) ?? blob),
        ...(autoSchedules ? { autoSchedules } : {}),
      },
    };
  }

  async function patchBlob(b: Blob, input: unknown): Promise<Reply> {
    const o = object(input);
    // Re-reading the job uses the zone the device sends, else the one the
    // auto schedules were made in.
    const timezone =
      o.timezone !== undefined
        ? zone(o.timezone)
        : (b.schedules.find((s) => s.source === "auto")?.timezone ?? "Europe/London");
    const auto = o.autoSchedule === undefined ? true : bool(o.autoSchedule, "autoSchedule");
    const { thinking: _thinking, ...unthought } = b;
    const think = o.thinking === undefined ? (b.thinking ?? null) : thinking(o.thinking);
    const next: Blob = {
      ...unthought,
      ...(think ? { thinking: think } : {}),
      ...(o.name !== undefined ? { name: text(o.name, "name", 40) } : {}),
      ...(o.emoji !== undefined ? { emoji: emoji(o.emoji) } : {}),
      ...(o.color !== undefined ? { color: color(o.color) } : {}),
      ...(o.shape !== undefined ? { shape: shape(o.shape) } : {}),
      ...(o.face !== undefined ? { face: face(o.face) } : {}),
      ...(o.job !== undefined ? { job: text(o.job, "job", 8000) } : {}),
      ...(o.model !== undefined ? { model: model(o.model) } : {}),
      ...(o.onlyWhenItMatters !== undefined
        ? { onlyWhenItMatters: bool(o.onlyWhenItMatters, "onlyWhenItMatters") }
        : {}),
      updatedAt: now().toISOString(),
    };
    replace(next);
    await save();
    // The engine takes persona, model and thinking at create only: retire the live
    // session so the next open resumes the transcript with the new ones.
    if (
      next.name !== b.name ||
      next.job !== b.job ||
      next.model !== b.model ||
      next.thinking !== b.thinking
    ) {
      await thread(b.id).retire();
      closeRun(b.id, { outcome: "error", error: "specialist changed during the run" });
      await options.onChanged?.(b.id);
    }
    const autoSchedules =
      auto && next.job !== b.job ? await autoSchedule(b.id, timezone) : undefined;
    return {
      status: 200,
      body: { blob: await view(find(b.id) ?? next), ...(autoSchedules ? { autoSchedules } : {}) },
    };
  }

  async function deleteBlob(b: Blob): Promise<Reply> {
    await thread(b.id).retire();
    open.delete(b.id);
    activity.delete(b.id);
    asked.delete(b.id);
    wanted.delete(b.id);
    threads.delete(b.id);
    blobs = blobs.filter((x) => x.id !== b.id);
    await save();
    await runWrites.get(b.id)?.catch(() => {});
    runCache.delete(b.id);
    runWrites.delete(b.id);
    await rm(runsPath(b.id), { force: true });
    await options.onDeleted?.(b.id);
    log(`[blobs] deleted ${b.id} "${b.name}"`);
    return { status: 200, body: { ok: true } };
  }

  function session(r: Result<PinnedSession, PinnedSessionError>): Reply {
    if (!r.ok) return { status: 502, body: r.error };
    const { sessionId, sessionPath, created } = r.value;
    return { status: 200, body: { sessionId, sessionPath, created } };
  }

  async function addSchedule(b: Blob, input: unknown): Promise<Reply> {
    if (b.schedules.length >= MAX_SCHEDULES)
      throw new Invalid(`A specialist can have at most ${MAX_SCHEDULES} schedules`);
    const fields = scheduleFields(object(input));
    const t = now().getTime();
    if (fields.kind === "once" && Date.parse(fields.at!) <= t)
      throw new Invalid("at must be in the future");
    const s: Schedule = {
      id: `s_${hex()}`,
      ...fields,
      source: "manual",
      nextRunAt: firstRun(fields, t),
    };
    replace({ ...b, schedules: [...b.schedules, s] });
    await save();
    return { status: 200, body: { schedule: s } };
  }

  async function patchSchedule(b: Blob, s: Schedule, input: unknown): Promise<Reply> {
    const o = object(input);
    const { id, source, nextRunAt, lastRun: last, ...stored } = s;
    const fields = scheduleFields({ ...stored, ...o });
    const retimed = TIMING_KEYS.some((k) => o[k] !== undefined);
    const t = now().getTime();
    if (retimed && fields.kind === "once" && fields.enabled && Date.parse(fields.at!) <= t)
      throw new Invalid("at must be in the future");
    const next: Schedule = {
      id,
      ...fields,
      source,
      nextRunAt: retimed ? firstRun(fields, t) : fields.enabled ? nextRunAt : null,
      ...(last ? { lastRun: last } : {}),
    };
    replaceSchedule(b.id, next);
    await save();
    return { status: 200, body: { schedule: next } };
  }

  async function handle(
    method: string,
    path: string,
    body: () => Promise<unknown>,
  ): Promise<Reply | null> {
    if (method === "GET" && path === "/kleio/models") {
      const home = await options.homeSession();
      if (!home.ok) return { status: 502, body: home.error };
      const r = await options.call("GET", "/models", { session: home.value.sessionId });
      if (!r) return { status: 502, body: { error: "sidecar unavailable" } };
      if (r.status !== 200)
        return {
          status: 502,
          body: { error: "sidecar error", detail: `GET /models -> ${r.status}` },
        };
      let list: {
        id?: unknown;
        name?: unknown;
        provider?: unknown;
        requiresThinking?: unknown;
        thinkingLevels?: unknown;
      }[] = [];
      try {
        const parsed = (JSON.parse(r.body) as { models?: unknown }).models;
        if (Array.isArray(parsed)) list = parsed as typeof list;
      } catch {
        /* an empty list */
      }
      const models = list
        .filter((m) => typeof m.id === "string")
        .map((m) => ({
          id: m.id as string,
          label: typeof m.name === "string" && m.name ? m.name : (m.id as string),
          private: m.provider === "local",
          // Only an engine that says so can be told how hard to think.
          ...(Array.isArray(m.thinkingLevels)
            ? {
                thinking: [
                  ...(m.thinkingLevels.length && m.requiresThinking !== true ? ["off"] : []),
                  ...m.thinkingLevels.filter((l) => BLOB_THINKING.includes(l as BlobThinking)),
                ],
              }
            : {}),
        }))
        .sort((a, c) => Number(c.private) - Number(a.private));
      return {
        status: 200,
        // `onlyWhenItMatters`: a specialist can be asked to keep quiet about nothing.
        // `groupAim`, `groupAnswers`: what a group can be given (groups.ts).
        body: {
          models,
          defaultBlobModel: options.defaultModel,
          onlyWhenItMatters: true,
          groupAim: true,
          groupAnswers: ["best", "everyone"],
        },
      };
    }

    if (path !== "/kleio/blobs" && !path.startsWith("/kleio/blobs/")) return null;
    await loaded();
    if (unreadable)
      return {
        status: 500,
        body: {
          error: "Your host can't read its list of specialists, so nothing in it was changed.",
        },
      };
    if (path === "/kleio/blobs") {
      if (method === "GET")
        return { status: 200, body: { blobs: await Promise.all(blobs.map(view)) } };
      if (method === "POST") return createBlob(await body());
      return { status: 405, body: { error: "method not allowed" } };
    }
    if (path === "/kleio/blobs/suggest-schedules") {
      if (method === "POST") return suggestSchedules(await body());
      return { status: 405, body: { error: "method not allowed" } };
    }
    const m = path.match(/^\/kleio\/blobs\/(b_[0-9a-f]{8})(\/.*)?$/);
    const b = m ? find(m[1]!) : undefined;
    if (!b) return { status: 404, body: { error: "no such agent" } };
    const rest = m![2] ?? "";
    if (rest === "") {
      if (method === "PATCH") return patchBlob(b, await body());
      if (method === "DELETE") return deleteBlob(b);
      if (method === "GET") return { status: 200, body: { blob: await view(b) } };
    }
    if (rest === "/session" && method === "GET") return session(await thread(b.id).resolve());
    if (rest === "/new" && method === "POST") return session(await thread(b.id).startNew());
    if (rest === "/runs" && method === "GET") {
      const { runs } = await runLog(b.id);
      return { status: 200, body: { runs: runs.slice(-LIST_RUNS).reverse() } };
    }
    if (rest === "/activity" && method === "GET") {
      // The run in progress only: between runs the chat shows no tool calls,
      // and a run that has not started yet must not show the last one's.
      const live = b.sessionId ? running.has(b.sessionId) : false;
      const entries = live ? (activity.get(b.id) ?? []) : [];
      return { status: 200, body: { activity: entries.map((e) => ({ ...e })) } };
    }
    if (rest === "/schedules" && method === "POST") return addSchedule(b, await body());
    const sm = rest.match(/^\/schedules\/(s_[0-9a-f]{8})(\/run)?$/);
    const s = sm ? b.schedules.find((x) => x.id === sm[1]) : undefined;
    if (sm && !s) return { status: 404, body: { error: "no such schedule" } };
    if (s && !sm![2]) {
      if (method === "PATCH") return patchSchedule(b, s, await body());
      if (method === "DELETE") {
        replace({ ...b, schedules: b.schedules.filter((x) => x.id !== s.id) });
        await save();
        return { status: 200, body: { ok: true } };
      }
    }
    if (s && sm![2] && method === "POST")
      return { status: 200, body: { run: await fire(b.id, s) } };
    return { status: 404, body: { error: "not found" } };
  }

  // ---------------------------------------------------------------- frames

  function onFrame(sessionId: string, raw: string): Nudge | "quiet" | null {
    const b = blobs.find((x) => x.sessionId === sessionId);
    if (!b) return null;
    const o = open.get(b.id);
    const data = raw.match(/^data: (.*)$/m)?.[1];
    if (!data) return null;
    let f: { type?: unknown; data?: unknown };
    try {
      f = JSON.parse(data) as typeof f;
    } catch {
      return null;
    }
    const d =
      typeof f.data === "object" && f.data !== null ? (f.data as Record<string, unknown>) : {};
    const mine = o && o.sessionId === sessionId ? o : undefined;
    switch (f.type) {
      case "run_start":
        running.add(sessionId);
        // A new run: its tool calls replace the last run's.
        activity.set(b.id, []);
        wanted.delete(b.id);
        setWaiting(b.id, null);
        if (mine) {
          mine.text = "";
          mine.stale = false;
        }
        return null;
      case "text_delta":
        if (mine && typeof d.text === "string") {
          if (mine.stale) mine.text = "";
          mine.stale = false;
          mine.text += d.text;
        }
        return null;
      case "error":
        if (mine) {
          const msg = d.message ?? d.headline;
          if (typeof msg === "string" && msg) mine.error = msg;
        }
        return null;
      case "run_end": {
        running.delete(sessionId);
        // The transcript path appears at the first run end and moves on
        // compaction; re-learn it for every run, scheduled or not.
        void thread(b.id)
          .onRunEnd(sessionId)
          .catch((e) => log(`[blobs] ${b.id} path: ${String(e)}`));
        const toolkit = wanted.get(b.id);
        wanted.delete(b.id);
        if (toolkit) void noteMissing(b.id, sessionId, toolkit);
        if (!mine) return null;
        const failed = d.failed === true || d.cancelled === true;
        const nothing = mine.mayBeQuiet && !failed ? quietReply(mine.text) : null;
        const quiet = nothing !== null && !toolkit;
        const summary = [...(quiet ? nothing : mine.text.trim())].slice(0, SUMMARY_CHARS).join("");
        const closed = closeRun(b.id, {
          outcome: failed ? "error" : "ok",
          ...(summary ? { summary } : {}),
          ...(quiet ? { quiet } : {}),
          ...(failed ? { error: mine.error ?? (d.cancelled ? "cancelled" : "run failed") } : {}),
        });
        log(`[blobs] ${b.id} "${mine.run.label}" ended ${failed ? "with an error" : "ok"}`);
        if (quiet) return "quiet";
        if (!closed?.notify) return null;
        if (d.cancelled === true) return { sessionId, kind: "stopped", name: b.name };
        if (failed) {
          return {
            sessionId,
            kind: "failed",
            name: b.name,
            ...(mine.error ? { text: mine.error } : {}),
          };
        }
        return { sessionId, kind: "finished", name: b.name, text: summary || mine.run.label };
      }
      case "tool_call_start":
      case "tool_call_end":
      case "server_tool_call": {
        const at = now().toISOString();
        let entries = activity.get(b.id);
        if (!entries) activity.set(b.id, (entries = []));
        if (f.type === "tool_call_start") {
          toolStarted(entries, d, at);
          const app =
            typeof d.name === "string" && SIGN_IN_TOOL.test(d.name) ? appWanted(d.args) : null;
          if (app) wanted.set(b.id, app);
        } else if (f.type === "tool_call_end") toolEnded(entries, d, at);
        else serverToolCalled(entries, d, at);
        // A tool call came after the text: the next text is a new message.
        if (mine && f.type !== "server_tool_call") mine.stale = true;
        return null;
      }
      case "ask_user":
      case "ask_user_done":
      case "ask_user_closed": {
        const ask = parseAskFrame(raw);
        const questions = asked.get(b.id) ?? new Map<string, Waiting>();
        if (ask?.type === "ask") {
          questions.set(ask.id, { kind: "question", text: ask.text, since: now().toISOString() });
        } else {
          const closed = Array.isArray(d.ids) ? d.ids : [ask?.id];
          for (const id of closed) if (typeof id === "string") questions.delete(id);
        }
        asked.set(b.id, questions);
        return null;
      }
      default:
        if (
          mine &&
          typeof f.type === "string" &&
          (f.type === "turn_end" || f.type.startsWith("tool_"))
        )
          mine.stale = true;
        return null;
    }
  }

  return {
    async load() {
      await loaded();
      const t = now().getTime();
      let changed = false;
      for (const b of blobs)
        for (const s of b.schedules) {
          const at = s.enabled && s.nextRunAt ? Date.parse(s.nextRunAt) : NaN;
          if (!(at <= t)) continue;
          // Missed while the host was down: skip forward, never replay.
          const next = advanced(s, at, t);
          replaceSchedule(
            b.id,
            s.kind === "once"
              ? { ...next, lastRun: { at: s.nextRunAt!, outcome: "skipped", error: "missed" } }
              : next,
          );
          changed = true;
        }
      if (changed) await save();
      return blobs.flatMap((b) => (b.sessionId ? [b.sessionId] : []));
    },
    async route(method, path, body) {
      try {
        return await handle(method, path, body);
      } catch (e) {
        if (e instanceof Invalid) return { status: 400, body: { error: e.message } };
        throw e;
      }
    },
    onFrame,
    async appsConnected(toolkits) {
      await loaded();
      for (const b of blobs)
        if (b.waiting?.kind === "app" && toolkits.has(b.waiting.toolkit)) setWaiting(b.id, null);
    },
    tick,
    async retireIdle() {
      await loaded();
      let n = 0;
      for (const b of [...blobs]) {
        if (!b.sessionId || isBusy(b) || !(await sessionIdle(options.call, b.sessionId))) continue;
        if (await thread(b.id).retire()) n += 1;
      }
      return n;
    },
    flush: async () => {
      await writes.catch(() => {});
      await Promise.allSettled(runWrites.values());
    },
    async find(blobId) {
      await loaded();
      return find(blobId);
    },
    modelOf: effectiveModel,
    bySession: (sessionId) => blobs.find((b) => b.sessionId === sessionId),
  };
}
