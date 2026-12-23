// What the app's Changes, Branches, Issues and Pull requests views show. Only reads.
import { realpathSync, statSync } from "node:fs";
import { constants, lstat, open, readlink, realpath } from "node:fs/promises";
import path from "node:path";
import { parseGitHubSlug } from "../utils/github.js";
import { failure, gitRead, gitText, GitWorkError, run, type RunResult } from "./git-run.js";
import { readStatus, type RepoStatus, type StatusFile } from "./git-status.js";

const MAX_FILES = 300;
const MAX_COMMITS = 12;
const MAX_BRANCHES = 100;
const MAX_DIFF_LINES = 2_000;
const MAX_DIFF_BYTES = 200 * 1024;
/** Untracked files are counted by reading them: this much of each, and this many. */
const MAX_COUNT_BYTES = 2 * 1024 * 1024;
const MAX_COUNTED = 2_000;
const GH_TIMEOUT_MS = 10_000;
const GITHUB_CACHE_MS = 30_000;

export interface NoRepo {
  repo: false;
}

export interface ChangedFile {
  path: string;
  from?: string;
  status: StatusFile["status"];
  /** Null when lines can't be counted: binary, too big, or a folder. */
  added: number | null;
  removed: number | null;
  binary: boolean;
}

export interface Changes {
  repo: true;
  branch: string | null;
  detached: boolean;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  state: RepoStatus["state"];
  files: ChangedFile[];
  added: number;
  removed: number;
  more: number;
  commits: { hash: string; subject: string; at: number }[];
  github: string | null;
}

export interface DiffLine {
  kind: "same" | "added" | "removed" | "hunk";
  text: string;
  /** Its number in the new file; in the old one for a removed line. */
  n: number | null;
}

export interface FileDiff {
  path: string;
  binary: boolean;
  cut: boolean;
  lines: DiffLine[];
}

export interface Branch {
  name: string;
  current: boolean;
  at: number | null;
  subject: string;
  merged: boolean;
  upstream: string | null;
  gone: boolean;
  ahead: number;
  behind: number;
  worktree: boolean;
}

export interface Branches {
  repo: true;
  branches: Branch[];
  more: number;
}

export type GithubReason = "no-remote" | "no-gh" | "signed-out" | "offline" | "failed";

export interface Unavailable {
  available: false;
  reason: GithubReason;
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  at: number;
  url: string;
}

export interface CheckCounts {
  passed: number;
  failed: number;
  running: number;
  total: number;
}

export interface Pull {
  number: number;
  title: string;
  body: string;
  author: string;
  at: number;
  url: string;
  branch: string;
  base: string;
  head: string;
  draft: boolean;
  added: number;
  removed: number;
  review: "wanted" | "approved" | "changes" | "none";
  checks: CheckCounts | null;
  mergeable: "yes" | "no" | "unknown";
  state: "open" | "merged";
  mergedAt?: number;
}

export type Issues = Unavailable | { available: true; items: Issue[] };
export type Pulls = Unavailable | { available: true; items: Pull[] };
export type Checks = Unavailable | ({ available: true; url: string | null } & CheckCounts);

// ── Changes ─────────────────────────────────────────────────────────────────

/** What to compare with: HEAD, or nothing at all before the first commit. */
async function diffBase(status: RepoStatus): Promise<string> {
  if (status.head) return status.head;
  return (await gitText(status.root, ["hash-object", "-t", "tree", "--stdin"])).trim();
}

/** The shape of a diff must not depend on the user's settings; submodules are never entered. */
const DIFF_ARGS = ["-M", "--no-color", "--submodule=short", "--ignore-submodules=dirty"];

interface LineCount {
  added: number | null;
  removed: number | null;
}

async function countTracked(status: RepoStatus): Promise<Map<string, LineCount>> {
  const args = ["diff", "--numstat", "-z", ...DIFF_ARGS, await diffBase(status), "--"];
  const fields = (await gitText(status.root, args, { maxBytes: 32 * 1024 * 1024 })).split("\0");
  const counts = new Map<string, LineCount>();
  for (let i = 0; i < fields.length; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(fields[i] ?? "");
    if (!match) continue;
    let file = match[3] ?? "";
    // A rename leaves the path empty and puts the old and new ones in the next two fields.
    if (!file) {
      file = fields[i + 2] ?? "";
      i += 2;
    }
    const before = counts.get(file);
    const plus = (part: string | undefined, had: number | null | undefined): number | null =>
      part === "-" || had === null ? null : Number(part) + (had ?? 0);
    // A file in conflict, or one that became a symlink, is listed twice.
    counts.set(file, {
      added: plus(match[1], before?.added),
      removed: plus(match[2], before?.removed),
    });
  }
  return counts;
}

interface WorkingFile {
  bytes: Buffer;
  whole: boolean;
}

/** The start of a file in the working folder; a symlink is its target's name, never followed. */
async function readWorking(root: string, file: string, max: number): Promise<WorkingFile | null> {
  const full = path.join(root, file);
  try {
    const [realRoot, folder] = await Promise.all([realpath(root), realpath(path.dirname(full))]);
    if (!isInside(realRoot, folder)) return null;
    const info = await lstat(full);
    if (info.isSymbolicLink()) return { bytes: Buffer.from(await readlink(full)), whole: true };
    if (!info.isFile()) return null;
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    const handle = await open(full, flags);
    try {
      const buffer = Buffer.alloc(Math.min(max, info.size) + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      const whole = length < buffer.length;
      return { bytes: buffer.subarray(0, whole ? length : length - 1), whole };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

/** Git's own test: a zero byte near the start. */
const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8_000).includes(0);

async function countUntracked(
  root: string,
  file: string,
): Promise<LineCount & { binary: boolean }> {
  const found = await readWorking(root, file, MAX_COUNT_BYTES);
  const binary = found !== null && isBinary(found.bytes);
  if (!found || binary || !found.whole) return { added: null, removed: null, binary };
  let lines = 0;
  for (const byte of found.bytes) if (byte === 10) lines++;
  if (found.bytes.length > 0 && found.bytes[found.bytes.length - 1] !== 10) lines++;
  return { added: lines, removed: 0, binary };
}

/** When it last changed; for a deleted file, when its folder did. */
async function changedAt(root: string, file: string): Promise<number> {
  const full = path.join(root, file);
  for (const place of [full, path.dirname(full)]) {
    try {
      return (await lstat(place)).mtimeMs;
    } catch {
      // Gone: ask its folder.
    }
  }
  return 0;
}

async function readCommits(status: RepoStatus): Promise<Changes["commits"]> {
  if (!status.head) return [];
  const format = "--format=%H%x09%ct%x09%s";
  const args = ["log", "-z", `-n${MAX_COMMITS}`, "--no-color", "--encoding=UTF-8", format];
  const text = await gitText(status.root, [...args, status.head, "--"]);
  return text.split("\0").flatMap((line) => {
    const match = /^\s*([0-9a-f]+)\t(\d+)\t([^]*)$/.exec(line);
    if (!match) return [];
    return [
      { hash: match[1] ?? "", subject: (match[3] ?? "").trim(), at: Number(match[2]) * 1000 },
    ];
  });
}

export async function readChanges(cwd: string): Promise<Changes | NoRepo> {
  const status = await readStatus(cwd);
  if (!status) return { repo: false };
  const { root } = status;
  const [tracked, commits, github, dated] = await Promise.all([
    status.files.some((file) => file.status !== "untracked")
      ? countTracked(status)
      : new Map<string, LineCount>(),
    readCommits(status),
    slugOf(root),
    Promise.all(status.files.map(async (file) => ({ file, at: await changedAt(root, file.path) }))),
  ]);
  dated.sort((a, b) => b.at - a.at || (a.file.path < b.file.path ? -1 : 1));

  const files: ChangedFile[] = [];
  let untracked = 0;
  for (let i = 0; i < dated.length; i += 32) {
    const counted = dated.slice(i, i + 32).map(async ({ file }): Promise<ChangedFile> => {
      const base = { path: file.path, ...(file.from ? { from: file.from } : {}) };
      if (file.status === "untracked") {
        if (++untracked > MAX_COUNTED)
          return { ...base, status: file.status, added: null, removed: null, binary: false };
        return { ...base, status: file.status, ...(await countUntracked(root, file.path)) };
      }
      const count = tracked.get(file.path) ?? { added: 0, removed: 0 };
      // Git can stop calling it a rename once the file is edited further.
      const old = file.from === undefined ? undefined : tracked.get(file.from);
      const removed =
        count.removed === null || old?.removed === null
          ? null
          : count.removed + (old?.removed ?? 0);
      const binary = count.added === null || removed === null;
      return { ...base, status: file.status, added: count.added, removed, binary };
    });
    files.push(...(await Promise.all(counted)));
  }
  return {
    repo: true,
    branch: status.branch,
    detached: status.detached,
    head: status.head,
    upstream: status.upstream,
    ahead: status.ahead,
    behind: status.behind,
    state: status.state,
    files: files.slice(0, MAX_FILES),
    added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
    removed: files.reduce((sum, file) => sum + (file.removed ?? 0), 0),
    more: Math.max(0, files.length - MAX_FILES),
    commits,
    github,
  };
}

// ── One file's diff ─────────────────────────────────────────────────────────

/** Collects lines until there are too many to show. */
class DiffLines {
  readonly lines: DiffLine[] = [];
  cut = false;
  private bytes = 0;

  add(kind: DiffLine["kind"], raw: string, n: number | null): void {
    if (this.cut) return;
    if (this.lines.length >= MAX_DIFF_LINES) {
      this.cut = true;
      return;
    }
    let text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const room = MAX_DIFF_BYTES - this.bytes;
    const size = Buffer.byteLength(text);
    if (size > room) {
      this.cut = true;
      text = Buffer.from(text)
        .subarray(0, room)
        .toString("utf8")
        .replace(/\uFFFD$/, "");
      if (!text) return;
    }
    this.bytes += size;
    this.lines.push({ kind, text, n });
  }
}

function parsePatch(patch: string): { binary: boolean; found: DiffLines } {
  const found = new DiffLines();
  let binary = false;
  let oldLine = 0;
  let newLine = 0;
  // How much of the hunk is still to come: past that, "--- a/file" is a header, not a removal.
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of patch.split("\n")) {
    if (found.cut) break;
    if (oldLeft <= 0 && newLeft <= 0) {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (hunk) {
        oldLine = Number(hunk[1]);
        oldLeft = Number(hunk[2] ?? 1);
        newLine = Number(hunk[3]);
        newLeft = Number(hunk[4] ?? 1);
        found.add("hunk", line, null);
      } else if (/^Binary files .* differ\r?$/.test(line)) binary = true;
      continue;
    }
    const text = line.slice(1);
    if (line.startsWith("+")) {
      found.add("added", text, newLine++);
      newLeft--;
    } else if (line.startsWith("-")) {
      found.add("removed", text, oldLine++);
      oldLeft--;
    } else if (!line.startsWith("\\")) {
      found.add("same", text, newLine++);
      oldLine++;
      oldLeft--;
      newLeft--;
    }
  }
  return { binary, found };
}

export async function readDiff(cwd: string, file: string): Promise<FileDiff> {
  const status = await readStatus(cwd);
  const changed = status?.files.find((entry) => entry.path === file);
  if (!status || !changed) throw new GitWorkError(404, "That file has no changes to show.");

  if (changed.status === "untracked") {
    const working = await readWorking(status.root, file, MAX_DIFF_BYTES);
    if (!working || isBinary(working.bytes))
      return { path: file, binary: working !== null, cut: false, lines: [] };
    const found = new DiffLines();
    const lines = working.bytes.toString("utf8").split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    lines.forEach((line, i) => found.add("added", line, i + 1));
    return { path: file, binary: false, cut: found.cut || !working.whole, lines: found.lines };
  }

  const paths = changed.from === undefined ? [file] : [changed.from, file];
  const args = ["diff", "-U3", ...DIFF_ARGS, await diffBase(status), "--", ...paths];
  const result = await gitRead(status.root, args, { maxBytes: MAX_DIFF_BYTES + 64 * 1024 });
  if (result.code !== 0 && !result.cut) throw failure("Git couldn't show this file", result);
  const { binary, found } = parsePatch(result.stdout);
  return { path: file, binary, cut: found.cut || result.cut, lines: found.lines };
}

// ── Branches ────────────────────────────────────────────────────────────────

export async function rootOf(cwd: string): Promise<string | null> {
  const result = await gitRead(cwd, ["rev-parse", "--show-toplevel"]);
  const root = result.stdout.replace(/\r?\n$/, "");
  return result.code === 0 && root ? path.resolve(root) : null;
}

/** The default branch here and on the remote, whichever exist. */
async function defaultRefs(root: string): Promise<string[]> {
  const exists = async (ref: string): Promise<boolean> =>
    (await gitRead(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])).code === 0;
  const remote = await gitRead(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  const named = /^refs\/remotes\/origin\/(.+)$/.exec(remote.stdout.trim())?.[1];
  for (const name of named ? [named] : ["main", "master"]) {
    const refs = [`refs/heads/${name}`, `refs/remotes/origin/${name}`];
    const there = await Promise.all(refs.map(exists));
    if (there.includes(true)) return refs.filter((_, i) => there[i]);
  }
  return [];
}

const BRANCH_FIELDS = [
  "%(refname)",
  "%(HEAD)",
  "%(committerdate:unix)",
  "%(upstream:short)",
  "%(upstream:track)",
  "%(worktreepath)",
  "%(contents:subject)",
];

export async function readBranches(cwd: string): Promise<Branches | NoRepo> {
  const root = await rootOf(cwd);
  if (!root) return { repo: false };
  const newest = "--sort=-committerdate";
  const [names, head, defaults] = await Promise.all([
    gitText(root, ["for-each-ref", newest, "--format=%(refname)", "refs/heads"]),
    gitRead(root, ["symbolic-ref", "--quiet", "HEAD"]),
    defaultRefs(root),
  ]);
  const all = names.split(/\r?\n/).filter(Boolean);
  const current = head.code === 0 ? head.stdout.trim() : null;
  const shown = all.slice(0, MAX_BRANCHES);
  // The one you are on always shows, however old it is.
  if (current && all.includes(current) && !shown.includes(current))
    shown[shown.length - 1] = current;

  const branches: Branch[] = [];
  if (shown.length > 0) {
    // Ahead and behind are slow to work out, so only for the ones on show.
    const format = `--format=${BRANCH_FIELDS.map((field) => `${field}%00`).join("")}`;
    const [details, ...mergedLists] = await Promise.all([
      gitText(root, ["for-each-ref", newest, format, ...shown]),
      ...defaults.map((ref) =>
        gitText(root, ["for-each-ref", `--merged=${ref}`, "--format=%(refname)", ...shown]),
      ),
    ]);
    const merged = new Set(mergedLists.flatMap((list) => list.split(/\r?\n/)));
    const fields = details.split("\0");
    for (let i = 0; i + BRANCH_FIELDS.length <= fields.length; i += BRANCH_FIELDS.length) {
      const [rawRef, mark, at, upstream, track, worktree, subject] = fields.slice(i);
      const ref = (rawRef ?? "").trim();
      branches.push({
        name: ref.replace(/^refs\/heads\//, ""),
        current: mark === "*",
        at: at ? Number(at) * 1000 : null,
        subject: subject ?? "",
        merged: merged.has(ref) && !defaults.includes(ref),
        upstream: upstream || null,
        gone: track === "[gone]",
        ahead: Number(/ahead (\d+)/.exec(track ?? "")?.[1] ?? 0),
        behind: Number(/behind (\d+)/.exec(track ?? "")?.[1] ?? 0),
        worktree: Boolean(worktree) && mark !== "*",
      });
    }
  }
  // Before its first commit a branch has a name but isn't listed by git.
  if (current?.startsWith("refs/heads/") && !all.includes(current)) {
    branches.unshift({
      name: current.slice("refs/heads/".length),
      current: true,
      at: null,
      subject: "",
      merged: false,
      upstream: null,
      gone: false,
      ahead: 0,
      behind: 0,
      worktree: false,
    });
  }
  return { repo: true, branches, more: all.length - shown.length };
}

// ── GitHub ──────────────────────────────────────────────────────────────────

export async function slugOf(root: string, remote = "origin"): Promise<string | null> {
  const result = await gitRead(root, ["remote", "get-url", "--", remote]);
  return result.code === 0 ? parseGitHubSlug(result.stdout) : null;
}

export async function githubRepo(cwd: string): Promise<string | null> {
  const root = await rootOf(cwd);
  return root ? slugOf(root) : null;
}

/** On Windows a bare name would be looked for in the project first, so find the real one. */
function resolveGh(): { file: string; first: string[] } | null {
  if (process.platform !== "win32") return { file: "gh", first: [] };
  for (const entry of (process.env.PATH ?? "").split(path.delimiter)) {
    const folder = entry.trim().replace(/^"|"$/g, "");
    if (!folder || !path.isAbsolute(folder)) continue;
    for (const name of ["gh.exe", "gh.cmd"]) {
      const file = path.join(folder, name);
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      if (name === "gh.exe") return { file, first: [] };
      return { file: process.env.ComSpec ?? "cmd.exe", first: ["/d", "/c", file] };
    }
  }
  return null;
}

const GH_ENV = {
  GH_PROMPT_DISABLED: "1",
  GH_NO_UPDATE_NOTIFIER: "1",
  GH_PAGER: "cat",
  NO_COLOR: "1",
  CLICOLOR_FORCE: undefined,
  GH_FORCE_TTY: undefined,
  GH_DEBUG: undefined,
};

/** What cmd.exe would read as code in an argument handed to a .cmd file. */
const CMD_CODE = /["%&|<>^!()\r\n]+/g;

export async function askGh(
  root: string,
  args: string[],
  input?: string,
  timeoutMs = GH_TIMEOUT_MS,
): Promise<RunResult> {
  const gh = resolveGh();
  if (!gh)
    return { code: null, stdout: "", stderr: "", timedOut: false, cut: false, missing: true };
  const safe = gh.first.length ? args.map((arg) => arg.replace(CMD_CODE, " ")) : args;
  return run(gh.file, [...gh.first, ...safe], {
    cwd: root,
    env: GH_ENV,
    timeoutMs,
    ...(input === undefined ? {} : { input }),
  });
}

/** Why `gh` couldn't answer. */
export function githubReason(result: RunResult): Exclude<GithubReason, "no-remote"> {
  if (result.missing) return "no-gh";
  if (result.timedOut) return "offline";
  const said = result.stderr;
  // 4 is gh's own code for "sign in first".
  if (
    result.code === 4 ||
    /gh auth (?:login|refresh)|not logged in|HTTP 401|bad credentials/i.test(said)
  )
    return "signed-out";
  if (
    /error connecting to|internet connection|could not resolve (?:host|proxy)|no such host|dial tcp|network is (?:unreachable|down)|no route to host|connection (?:refused|reset|timed out)|i\/o timeout|handshake timeout|deadline exceeded/i.test(
      said,
    )
  )
    return "offline";
  return "failed";
}

class GithubError extends Error {
  constructor(readonly reason: GithubReason) {
    super(reason);
  }
}

async function askJson<T>(root: string, args: string[], input?: string): Promise<T> {
  const result = await askGh(root, args, input);
  if (result.code !== 0 || result.cut) throw new GithubError(githubReason(result));
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new GithubError("failed");
  }
}

interface CacheEntry {
  root: string;
  until: number;
  answer: Promise<unknown>;
}

const githubCache = new Map<string, CacheEntry>();

export const realFolder = (folder: string): string => {
  try {
    return realpathSync.native(folder);
  } catch {
    return path.resolve(folder);
  }
};

/** Forget what GitHub said about this project, after changing something there. */
export function forgetGithub(cwd: string): void {
  const folder = realFolder(cwd);
  for (const [key, entry] of githubCache) if (isInside(entry.root, folder)) githubCache.delete(key);
}

/** Answers from the last 30 seconds are used again; a failure is always tried afresh. */
async function fromGithub<T extends { available: true }>(
  root: string,
  key: string,
  read: () => Promise<T>,
): Promise<T | Unavailable> {
  const now = Date.now();
  for (const [old, entry] of githubCache) if (entry.until <= now) githubCache.delete(old);
  const id = `${root}\0${key}`;
  let entry = githubCache.get(id);
  if (!entry) {
    entry = { root: realFolder(root), until: now + GITHUB_CACHE_MS, answer: read() };
    githubCache.set(id, entry);
  }
  try {
    return (await entry.answer) as T;
  } catch (error) {
    if (githubCache.get(id) === entry) githubCache.delete(id);
    return { available: false, reason: error instanceof GithubError ? error.reason : "failed" };
  }
}

const NO_REMOTE: Unavailable = { available: false, reason: "no-remote" };

const time = (iso: string | null | undefined): number => Date.parse(iso ?? "") || 0;

interface GhIssue {
  number: number;
  title: string;
  body: string | null;
  labels: { name: string }[] | null;
  createdAt: string;
  url: string;
}

export async function readIssues(cwd: string): Promise<Issues> {
  const root = await rootOf(cwd);
  const slug = root && (await slugOf(root));
  if (!root || !slug) return NO_REMOTE;
  return fromGithub(root, `issues ${slug}`, async () => {
    const args = ["issue", "list", "--repo", `github.com/${slug}`, "--state", "open"];
    const fields = "number,title,body,labels,createdAt,url";
    const result = await askGh(root, [...args, "--limit", "30", "--json", fields]);
    // A project can turn issues off: then there are none, and nothing went wrong.
    if (result.code === 1 && /has disabled issues/i.test(result.stderr))
      return { available: true as const, items: [] };
    if (result.code !== 0 || result.cut) throw new GithubError(githubReason(result));
    const items = (JSON.parse(result.stdout) as GhIssue[]).map((issue) => ({
      number: issue.number,
      title: issue.title,
      body: (issue.body ?? "").slice(0, 2_000),
      labels: (issue.labels ?? []).map((label) => label.name),
      at: time(issue.createdAt),
      url: issue.url,
    }));
    return { available: true as const, items };
  });
}

/** A check run, or the older kind of status that only has a `state`. */
interface GhCheck {
  status?: string | null;
  conclusion?: string | null;
  state?: string | null;
  detailsUrl?: string | null;
  targetUrl?: string | null;
}

function checkResult(check: GhCheck): "passed" | "failed" | "running" {
  if (check.state) {
    if (check.state === "SUCCESS") return "passed";
    return /^(?:PENDING|EXPECTED)$/.test(check.state) ? "running" : "failed";
  }
  if (check.status !== "COMPLETED") return "running";
  return /^(?:SUCCESS|NEUTRAL|SKIPPED)$/.test(check.conclusion ?? "") ? "passed" : "failed";
}

function countChecks(checks: readonly GhCheck[]): CheckCounts {
  const counts = { passed: 0, failed: 0, running: 0, total: checks.length };
  for (const check of checks) counts[checkResult(check)]++;
  return counts;
}

export interface GhPull {
  number: number;
  title: string;
  body: string | null;
  author: { login?: string } | null;
  createdAt: string;
  url: string;
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  isDraft: boolean;
  additions: number;
  deletions: number;
  state: string;
  mergedAt: string | null;
  reviewDecision?: string | null;
  latestReviews?: { state?: string }[] | null;
  statusCheckRollup?: GhCheck[] | null;
  mergeable?: string | null;
}

export const PULL_FIELDS =
  "number,title,body,author,createdAt,url,headRefName,headRefOid,baseRefName,isDraft,additions,deletions,state,mergedAt,reviewDecision,latestReviews";

function reviewOf(pull: GhPull): Pull["review"] {
  if (pull.reviewDecision === "APPROVED") return "approved";
  if (pull.reviewDecision === "CHANGES_REQUESTED") return "changes";
  if (pull.reviewDecision === "REVIEW_REQUIRED") return "wanted";
  // GitHub only decides where a review is required; elsewhere go by what reviewers said.
  const said = (pull.latestReviews ?? []).map((review) => review.state);
  if (said.includes("CHANGES_REQUESTED")) return "changes";
  return said.includes("APPROVED") ? "approved" : "none";
}

export function toPull(pull: GhPull): Pull {
  const checks = pull.statusCheckRollup ?? [];
  const merged = pull.state === "MERGED";
  return {
    number: pull.number,
    title: pull.title,
    body: pull.body ?? "",
    // Apps come as "app/dependabot".
    author: (pull.author?.login ?? "").replace(/^app\//, ""),
    at: time(pull.createdAt),
    url: pull.url,
    branch: pull.headRefName,
    base: pull.baseRefName,
    head: pull.headRefOid,
    draft: pull.isDraft,
    added: pull.additions,
    removed: pull.deletions,
    review: reviewOf(pull),
    checks: checks.length > 0 ? countChecks(checks) : null,
    mergeable:
      pull.mergeable === "MERGEABLE" ? "yes" : pull.mergeable === "CONFLICTING" ? "no" : "unknown",
    state: merged ? "merged" : "open",
    ...(merged ? { mergedAt: time(pull.mergedAt) } : {}),
  };
}

export async function readPulls(cwd: string): Promise<Pulls> {
  const root = await rootOf(cwd);
  const slug = root && (await slugOf(root));
  if (!root || !slug) return NO_REMOTE;
  return fromGithub(root, `pulls ${slug}`, async () => {
    const list = (state: string, limit: string, fields: string): Promise<GhPull[]> => {
      const args = ["pr", "list", "--repo", `github.com/${slug}`, "--state", state];
      return askJson(root, [...args, "--limit", limit, "--json", fields]);
    };
    const [open, merged] = await Promise.all([
      list("open", "20", `${PULL_FIELDS},statusCheckRollup,mergeable`),
      // gh lists by when they were opened, so look a little further back for the last merged.
      list("merged", "30", PULL_FIELDS),
    ]);
    const lately = merged.sort((a, b) => time(b.mergedAt) - time(a.mergedAt)).slice(0, 5);
    return { available: true as const, items: [...open, ...lately].map(toPull) };
  });
}

const CHECKS_QUERY = `query($owner: String!, $name: String!, $sha: GitObjectID!) {
  repository(owner: $owner, name: $name) {
    object(oid: $sha) {
      ... on Commit {
        url
        statusCheckRollup {
          contexts(first: 100) {
            nodes {
              ... on CheckRun { status conclusion detailsUrl }
              ... on StatusContext { state targetUrl }
            }
          }
        }
      }
    }
  }
}`;

interface GhCommit {
  data?: {
    repository?: {
      object?: {
        url?: string;
        statusCheckRollup?: { contexts?: { nodes?: (GhCheck | null)[] } } | null;
      } | null;
    } | null;
  };
}

/** The newest commit of this branch that the remote is known to have. */
async function pushedCommit(root: string): Promise<string | null> {
  const head = await gitRead(root, ["symbolic-ref", "--quiet", "HEAD"]);
  const branch = /^refs\/heads\/(.+)$/.exec(head.stdout.trim())?.[1];
  if (head.code !== 0 || !branch) return null;
  // Its own copy first: a new branch often still follows the one it was made from.
  for (const ref of [`refs/remotes/origin/${branch}`, `${branch}@{upstream}`]) {
    const found = await gitRead(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (found.code === 0) return found.stdout.trim();
  }
  return null;
}

export async function readChecks(cwd: string): Promise<Checks> {
  const root = await rootOf(cwd);
  const slug = root && (await slugOf(root));
  if (!root || !slug) return NO_REMOTE;
  const sha = await pushedCommit(root);
  if (!sha) return { available: true, ...countChecks([]), url: null };
  return fromGithub(root, `checks ${slug} ${sha}`, async () => {
    const [owner, name] = slug.split("/");
    const args = ["api", "graphql", "--hostname", "github.com", "--input", "-"];
    const body = JSON.stringify({ query: CHECKS_QUERY, variables: { owner, name, sha } });
    const commit = (await askJson<GhCommit>(root, args, body)).data?.repository?.object;
    const checks = (commit?.statusCheckRollup?.contexts?.nodes ?? []).filter(
      (check): check is GhCheck => check !== null,
    );
    // Open what needs looking at: what failed, else what is still going, else the commit.
    const open =
      checks.find((check) => checkResult(check) === "failed") ??
      checks.find((check) => checkResult(check) === "running");
    const link = open?.detailsUrl ?? open?.targetUrl ?? commit?.url ?? "";
    const url = checks.length > 0 && /^https?:\/\//i.test(link) ? link : null;
    return { available: true as const, ...countChecks(checks), url };
  });
}
