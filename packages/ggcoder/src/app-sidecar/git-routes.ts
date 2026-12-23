// The working screen's Changes, Branches, Issues and Pull requests. Everything happens in the
// folder whose git state this window shows, never in one named by the request.
import type http from "node:http";
import path from "node:path";
import {
  commit,
  looksSecret,
  makeBranch,
  push,
  ready,
  restore,
  type Seen,
  switchBranch,
  uncommit,
  undo,
} from "../core/git-change.js";
import { createPull, mergePull, pullTarget } from "../core/git-github.js";
import { cleanText, gitRead, GitWorkError, refuse } from "../core/git-run.js";
import {
  type ChangedFile,
  forgetGithub,
  readBranches,
  readChanges,
  readChecks,
  readDiff,
  readIssues,
  readPulls,
  realFolder,
  rootOf,
} from "../core/git-work.js";
import { log } from "../core/logger.js";
import type { RunClaim } from "../core/run-claim.js";
import { json, readBody } from "./http.js";
import type { SessionRouteContext } from "./route-context.js";

/** How much of the changes the commit message helper is shown, in all and of one file. */
const MESSAGE_CHARS = 12_000;
const MESSAGE_FILE_CHARS = 3_000;

const WORKING = "Kleio is working in this project. Wait for it to finish, or stop it first.";
const CHANGING = "Another Git change is still going here. Wait for it to finish.";

type Body = Record<string, unknown>;
type Work = (cwd: string) => Promise<object>;

function fail(res: http.ServerResponse, url: string, error: unknown): void {
  if (res.headersSent) return;
  if (error instanceof GitWorkError) {
    json(res, error.status, { error: error.message });
    return;
  }
  logProblem(`${url.split("?")[0]} failed`, error);
  json(res, 500, { error: "Something went wrong with Git here. Try again." });
}

function logProblem(what: string, error: unknown): void {
  log("ERROR", "app-sidecar", `git: ${what}`, { message: cleanText(String(error)) });
}

// ── What a request may hold ─────────────────────────────────────────────────

const bad = (sentence: string): GitWorkError => new GitWorkError(400, sentence);

function parseBody(raw: string): Body {
  try {
    const body: unknown = JSON.parse(raw);
    if (typeof body === "object" && body !== null && !Array.isArray(body)) return body as Body;
  } catch {
    // Said below.
  }
  throw bad("Kleio didn't understand that request.");
}

function textOf(body: Body, name: string, missing: string): string {
  const value = body[name];
  if (typeof value !== "string" || !value.trim()) throw bad(missing);
  return value;
}

function flagOf(body: Body, name: string): boolean {
  const value = body[name];
  if (value !== undefined && typeof value !== "boolean")
    throw bad(`"${name}" must be true or false.`);
  return value === true;
}

function seenOf(body: Body): Seen | undefined {
  if (body.seen === undefined) return undefined;
  const seen = (body.seen ?? {}) as Partial<Record<keyof Seen, unknown>>;
  const known = (value: unknown): value is string | null =>
    value === null || typeof value === "string";
  if (!known(seen.branch) || !known(seen.head))
    throw bad('"seen" must hold the branch and head that were on screen.');
  return { branch: seen.branch, head: seen.head };
}

// Checked in full before anything starts: a bad list must never read as "all of them".
function pathsOf(body: Body): string[] | undefined {
  const { paths } = body;
  if (paths === undefined) return undefined;
  if (!Array.isArray(paths) || !paths.length || paths.some((file) => typeof file !== "string"))
    throw bad('"paths" must be a list of files.');
  return paths as string[];
}

// ── Changes ─────────────────────────────────────────────────────────────────

/** What went wrong after the commit was already made. */
function afterCommit(what: string, error: unknown): string {
  if (error instanceof GitWorkError) return `${what} ${error.message}`;
  logProblem("a step after the commit failed", error);
  return `${what} Try that part again.`;
}

async function commitAndShare(
  cwd: string,
  options: { message: string; push: boolean; pull: boolean; seen?: Seen },
): Promise<object> {
  const { message, seen } = options;
  // Find out before committing whether a pull request can be opened at all.
  const target = options.pull ? await pullTarget(cwd, seen) : null;
  const { hash } = await commit(cwd, { message, seen });
  if (!options.push && !target) return { ok: true, hash, pushed: false };
  let remote: string;
  try {
    ({ remote } = await push(cwd));
  } catch (error) {
    const warning = afterCommit("Your commit is saved, but it wasn't pushed.", error);
    return { ok: true, hash, pushed: false, warning };
  }
  if (!target) return { ok: true, hash, pushed: true };
  const [title = "", ...body] = message.trim().split(/\r?\n/);
  try {
    const pull = await createPull(target, remote, { title, body: body.join("\n").trim() });
    return { ok: true, hash, pushed: true, pull };
  } catch (error) {
    const warning = afterCommit("Your commit is pushed, but has no pull request yet.", error);
    return { ok: true, hash, pushed: true, warning };
  }
}

/** Each checks its request first, and only then says what to do. */
const CHANGES: Readonly<Record<string, (body: Body) => Work>> = {
  "/git/commit": (body) => {
    const options = {
      message: textOf(body, "message", "Write a message for this commit first."),
      push: flagOf(body, "push"),
      pull: flagOf(body, "pull"),
      seen: seenOf(body),
    };
    return (cwd) => commitAndShare(cwd, options);
  },
  "/git/uncommit": (body) => {
    const hash = textOf(body, "hash", "Say which commit to take back.");
    return async (cwd) => ({ ok: true, ...(await uncommit(cwd, hash)) });
  },
  "/git/push": (body) => {
    const seen = seenOf(body);
    return async (cwd) => ({ ok: true, ...(await push(cwd, seen)) });
  },
  "/git/pull-request": (body) => {
    const title = textOf(body, "title", "Give the pull request a title first.")
      .replace(/\s+/g, " ")
      .trim();
    const text = body.body ?? "";
    if (typeof text !== "string") throw bad('"body" must be text.');
    const seen = seenOf(body);
    return async (cwd) => {
      const target = await pullTarget(cwd, seen);
      const { remote } = await push(cwd, seen);
      return { ok: true, pull: await createPull(target, remote, { title, body: text }) };
    };
  },
  "/git/undo": (body) => {
    const options = { paths: pathsOf(body), seen: seenOf(body) };
    return async (cwd) => ({ ok: true, ...(await undo(cwd, options)) });
  },
  "/git/undo/restore": (body) => {
    const saved = textOf(body, "saved", "Say which undo to bring back.");
    return async (cwd) => ({ ok: true, ...(await restore(cwd, saved)) });
  },
  "/git/switch": (body) => {
    const branch = textOf(body, "branch", "Choose a branch to switch to.");
    const seen = seenOf(body);
    return async (cwd) => ({ ok: true, ...(await switchBranch(cwd, branch, seen)) });
  },
  "/git/branch": (body) => {
    const name = textOf(body, "name", "Give the new branch a name first.");
    const seen = seenOf(body);
    return async (cwd) => ({ ok: true, ...(await makeBranch(cwd, name, seen)) });
  },
  "/git/merge-pull": (body) => {
    const { number } = body;
    const head = textOf(body, "head", "Say which version of the pull request to merge.");
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1)
      throw bad("Say which pull request to merge.");
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head))
      throw bad("Say which version of the pull request to merge.");
    return async (cwd) => ({ ok: true, ...(await mergePull(cwd, { number, head })) });
  },
};

/** Run claims held for a Git change rather than for a run. */
const held = new WeakSet<RunClaim>();
/** Whether a claim is held for a Git change: `changing` guards those, so it isn't a run. */
export const heldForGit = (claim: RunClaim): boolean => held.has(claim);
/** Projects with a change going on, across every window. */
const changing = new Set<string>();

function refuseWhileWorking(ctx: SessionRouteContext): void {
  if (held.has(ctx.runClaim)) throw refuse(CHANGING);
  if (ctx.running || ctx.runClaim.active || ctx.autopilotActive || ctx.busyAt(ctx.cwd))
    throw refuse(WORKING);
}

/** Whether another window is working in this project, from whichever of its folders. */
async function busyElsewhere(ctx: SessionRouteContext, project: string): Promise<boolean> {
  const found = await Promise.all(
    [...new Set(ctx.busyFolders())].map(async (folder) => {
      const result = await gitRead(folder, ["rev-parse", "--show-toplevel"]);
      // No answer in time: better to refuse than to change files under a run.
      if (result.timedOut) return true;
      const root = result.stdout.replace(/\r?\n$/, "");
      return result.code === 0 && realFolder(path.resolve(root)) === project;
    }),
  );
  return found.includes(true);
}

async function changeAlone(ctx: SessionRouteContext, work: Work): Promise<object> {
  const cwd = ctx.gitCwd;
  // When git can't say, `ready` has the sentence for why.
  const project = realFolder((await rootOf(cwd)) ?? (await ready(cwd)).root);
  if (changing.has(project)) throw refuse(CHANGING);
  changing.add(project);
  try {
    if (await busyElsewhere(ctx, project))
      throw refuse("Kleio is working in this project in another window. Wait for it to finish.");
    try {
      return await work(cwd);
    } finally {
      // Also after a failure: it may have got part of the way.
      forgetGithub(cwd);
      ctx
        .retargetGit({ reread: true })
        .catch((error: unknown) => logProblem("reading the project again failed", error));
    }
  } finally {
    changing.delete(project);
  }
}

async function change(
  ctx: SessionRouteContext,
  res: http.ServerResponse,
  url: string,
  work: Work,
): Promise<void> {
  // In one go with the check, so no run can start in between.
  refuseWhileWorking(ctx);
  if (!ctx.runClaim.claim()) throw refuse(WORKING);
  held.add(ctx.runClaim);
  try {
    json(res, 200, await changeAlone(ctx, work));
  } catch (error) {
    fail(res, url, error);
  } finally {
    held.delete(ctx.runClaim);
    // A message sent meanwhile was queued, with no run to pick it up.
    try {
      await ctx.runStrandedQueue();
    } catch (error) {
      logProblem("running queued messages failed", error);
    } finally {
      ctx.runClaim.release();
      ctx.offerPendingPlan();
    }
  }
}

// ── The commit message ──────────────────────────────────────────────────────

const SIGN = { same: " ", added: "+", removed: "-", hunk: "" } as const;

async function describeFile(cwd: string, file: ChangedFile): Promise<string> {
  // It can go away between the list and now.
  const diff = await readDiff(cwd, file.path).catch(() => null);
  if (!diff || diff.binary || !diff.lines.length) return "";
  const lines = diff.lines.map((line) => SIGN[line.kind] + line.text).join("\n");
  const short = lines.length > MESSAGE_FILE_CHARS;
  return `\n\n=== ${file.path}\n${short ? `${lines.slice(0, MESSAGE_FILE_CHARS)}\n(cut)` : lines}`;
}

async function describeChanges(cwd: string): Promise<string> {
  await ready(cwd);
  const changes = await readChanges(cwd);
  if (!changes.repo || !changes.files.length)
    throw refuse("Nothing has changed, so there is no message to write.");
  const files = changes.files.filter(
    (file) => !looksSecret(file.path) && !(file.from !== undefined && looksSecret(file.from)),
  );
  if (!files.length)
    throw refuse(
      "Only files that may hold passwords or keys have changed. Write this one yourself.",
    );
  const names = files.map(
    (file) => `${file.status} ${file.from === undefined ? "" : `${file.from} -> `}${file.path}`,
  );
  let text = `Changed files:\n${names.join("\n").slice(0, MESSAGE_FILE_CHARS)}`;
  for (let i = 0; i < files.length && text.length < MESSAGE_CHARS; i += 8)
    text += (await Promise.all(files.slice(i, i + 8).map((file) => describeFile(cwd, file)))).join(
      "",
    );
  return text.slice(0, MESSAGE_CHARS);
}

async function writeMessage(ctx: SessionRouteContext): Promise<{ message: string }> {
  refuseWhileWorking(ctx);
  const changes = await describeChanges(ctx.gitCwd);
  try {
    return { message: await ctx.session.writeCommitMessage(changes) };
  } catch (error) {
    logProblem("writing a commit message failed", error);
    throw new GitWorkError(502, "Kleio couldn't write a message. Try again, or write your own.");
  }
}

// ── Routes ──────────────────────────────────────────────────────────────────

const READS: Readonly<Record<string, (cwd: string, query: URLSearchParams) => Promise<object>>> = {
  "/git/changes": readChanges,
  "/git/branches": readBranches,
  "/git/issues": readIssues,
  "/git/pulls": readPulls,
  "/git/checks": readChecks,
  "/git/diff": async (cwd, query) => {
    const file = query.get("path");
    if (!file) throw bad("Choose a file to show.");
    return readDiff(cwd, file);
  },
};

export function handleGitRoutes(
  ctx: SessionRouteContext,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: string,
  method: string,
): boolean {
  if (!url.startsWith("/git/")) return false;
  const failed = (error: unknown): void => fail(res, url, error);

  if (method === "GET") {
    const { pathname, searchParams } = new URL(url, `http://${ctx.host}`);
    const read = Object.hasOwn(READS, pathname) ? READS[pathname] : undefined;
    if (!read) return false;
    read(ctx.gitCwd, searchParams).then((answer) => json(res, 200, answer), failed);
    return true;
  }

  if (method !== "POST") return false;
  const prepare = Object.hasOwn(CHANGES, url) ? CHANGES[url] : undefined;
  if (!prepare && url !== "/git/message") return false;
  readBody(req, res)
    .then(async (raw) => {
      if (raw === null) return;
      const body = parseBody(raw);
      if (prepare) await change(ctx, res, url, prepare(body));
      else json(res, 200, await writeMessage(ctx));
    })
    .catch(failed);
  return true;
}
