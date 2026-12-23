// Runs git and gh for the app's Git views: never through a shell, always with a time and an
// output limit, never waiting on a question. Failures come back as one plain sentence.
import { spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { environmentSecrets, redactText } from "@kleio/ai";
import { GIT_HARDENING_CONFIG_ARGS, hardenedGitArgs, resolveGitBinary } from "../utils/git.js";
import { killProcessTree } from "../utils/process.js";

const READ_TIMEOUT_MS = 15_000;
const CHANGE_TIMEOUT_MS = 120_000;
/** How long a stopped program gets to clean up (git removes its lock files). */
const STOP_GRACE_MS = 3_000;

/** A refusal or failure the app shows as it is. */
export class GitWorkError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GitWorkError";
  }
}

/** Refused, with nothing changed. */
export const refuse = (sentence: string): GitWorkError => new GitWorkError(409, sentence);

export interface RunResult {
  /** The exit code; null when it was stopped or never started. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Output passed the limit: only its start is here. */
  cut: boolean;
  /** The program isn't installed. */
  missing: boolean;
}

export interface RunOptions {
  cwd: string;
  input?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
  env?: Readonly<Record<string, string | undefined>>;
  /** Send stdout to this open file instead of returning it. */
  stdoutFd?: number;
  /** A change must not be killed for talking too much: drop the rest instead. */
  keepGoing?: boolean;
}

export function run(file: string, args: readonly string[], options: RunOptions) {
  const max = options.maxBytes ?? 8 * 1024 * 1024;
  const ownGroup = process.platform !== "win32";
  return new Promise<RunResult>((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;
    let cut = false;
    let settled = false;
    const child = spawn(file, [...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      windowsHide: true,
      // Its own group: a stop reaches the hooks git started, and nothing can ask at the terminal.
      detached: ownGroup,
      stdio: ["pipe", options.stdoutFd ?? "pipe", "pipe"],
    });
    const stop = (): void => {
      if (child.pid === undefined) return;
      if (!ownGroup) {
        killProcessTree(child.pid);
        return;
      }
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        return;
      }
      const pid = child.pid;
      setTimeout(() => {
        if (!settled) killProcessTree(pid);
      }, STOP_GRACE_MS).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeoutMs ?? READ_TIMEOUT_MS);
    const finish = (code: number | null, missing = false): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve({
        code: timedOut ? null : code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        timedOut,
        cut,
        missing,
      });
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      const room = max - outBytes;
      if (room > 0) out.push(chunk.subarray(0, room));
      outBytes += chunk.length;
      if (outBytes > max && !cut) {
        cut = true;
        if (!options.keepGoing) stop();
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (errBytes < 256 * 1024) err.push(chunk);
      errBytes += chunk.length;
    });
    child.on("error", (error: NodeJS.ErrnoException) => finish(null, error.code === "ENOENT"));
    child.on("close", (code) => finish(code));
    // A hook can leave a program behind that holds the pipes open; git itself is done.
    child.on("exit", (code) => setTimeout(() => finish(code), 1_000).unref());
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input ?? "");
  });
}

/** Set when this process was itself started by git; they would point every call at that repo. */
const NOT_INHERITED: Readonly<Record<string, undefined>> = {
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_COMMON_DIR: undefined,
  GIT_OBJECT_DIRECTORY: undefined,
  GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
  GIT_NAMESPACE: undefined,
  GIT_PREFIX: undefined,
};

const GIT_ENV = {
  ...NOT_INHERITED,
  LC_ALL: "C",
  GIT_TERMINAL_PROMPT: "0",
  GIT_PAGER: "cat",
  GIT_EDITOR: ":",
  GCM_INTERACTIVE: "never",
  SSH_ASKPASS_REQUIRE: "never",
};

/** Commands that never read a working file, so no repo-configured filter can run. */
const NO_WORKING_FILES = new Set([
  "cat-file",
  "check-ref-format",
  "commit-tree",
  "config",
  "diff-tree",
  "for-each-ref",
  "log",
  "merge-base",
  "read-tree",
  "rev-parse",
  "symbolic-ref",
  "write-tree",
]);

export type GitOptions = Omit<RunOptions, "cwd">;

/**
 * Git for looking: runs nothing the repo's own config names (see utils/git.ts), takes no
 * optional locks, and reads every path literally.
 */
export async function gitRead(
  root: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<RunResult> {
  const hardened = NO_WORKING_FILES.has(args[0] ?? "")
    ? [...GIT_HARDENING_CONFIG_ARGS, ...args]
    : await hardenedGitArgs(args, { cwd: root });
  return run(resolveGitBinary(), ["-c", "core.quotepath=off", ...hardened], {
    ...options,
    cwd: root,
    env: {
      ...GIT_ENV,
      GIT_OPTIONAL_LOCKS: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_LITERAL_PATHSPECS: "1",
      ...options.env,
    },
  });
}

/** Like {@link gitRead}, for an answer that must be complete. */
export async function gitText(
  root: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<string> {
  const result = await gitRead(root, args, options);
  if (result.code === 0 && !result.cut) return result.stdout;
  throw failure("Git couldn't read this project", result);
}

/**
 * Git for a change the user confirmed: their own config, hooks, filters and sign-in apply,
 * exactly as if they had typed it.
 */
export function gitChange(
  root: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<RunResult> {
  return run(resolveGitBinary(), ["-c", "core.quotepath=off", ...args], {
    timeoutMs: CHANGE_TIMEOUT_MS,
    maxBytes: 1024 * 1024,
    keepGoing: true,
    ...options,
    cwd: root,
    env: { ...GIT_ENV, ...options.env },
  });
}

/** A program's words made safe to show: no credentials, no control characters, 300 at most. */
export function cleanText(raw: string): string {
  const text = stripVTControlCharacters(raw)
    // The whole address goes, not only the password: it may hold an "@" or a "/" itself.
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>]*@[^\s'"<>]*/gi, "the remote")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  const safe = redactText(text, { secrets: environmentSecrets(process.env) });
  return safe.length > 300 ? `${safe.slice(0, 299)}…` : safe;
}

/** The line of a failed program's output that says why. */
export function reasonLine(result: RunResult): string {
  const lines = `${result.stderr}\n${result.stdout}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(hint|warning):/i.test(line));
  const line =
    lines.find((l) => /^(fatal|error|remote: error):/i.test(l)) ??
    lines.find((l) => /error|fail|refus|denied|invalid/i.test(l)) ??
    lines[lines.length - 1] ??
    "";
  return line.replace(/^(?:remote:\s*)?(?:fatal|error):\s*/i, "");
}

export function failure(what: string, result: RunResult, status = 500): GitWorkError {
  if (result.missing) return new GitWorkError(500, "Git isn't installed on this computer.");
  if (result.timedOut) return new GitWorkError(503, `${what} in time. Try again.`);
  if (/index\.lock|\.lock': File exists/.test(result.stderr))
    return refuse("Another git program is busy in this project. Try again in a moment.");
  const why = result.cut ? "there is too much to read" : reasonLine(result);
  return new GitWorkError(status, cleanText(why ? `${what}: ${why}` : `${what}.`));
}
