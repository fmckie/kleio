// The project's Git, as the host tells it (app-sidecar/git-routes.ts). An older host
// doesn't have these calls: then everything here is `missing`, and the app hides it.

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface ChangedFile {
  readonly path: string;
  readonly from?: string;
  readonly status: "added" | "changed" | "deleted" | "renamed" | "untracked" | "conflict";
  /** Null when lines can't be counted. */
  readonly added: number | null;
  readonly removed: number | null;
  readonly binary: boolean;
}
export interface Changes {
  readonly repo: true;
  readonly branch: string | null;
  readonly detached: boolean;
  readonly head: string | null;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly state: "clean" | "merging" | "rebasing" | "cherry-picking" | "reverting";
  readonly files: readonly ChangedFile[];
  readonly added: number;
  readonly removed: number;
  readonly more: number;
  readonly commits: readonly {
    readonly hash: string;
    readonly subject: string;
    readonly at: number;
  }[];
  readonly github: string | null;
}
export interface NoRepo {
  readonly repo: false;
}
export interface FileDiff {
  readonly path: string;
  readonly binary: boolean;
  readonly cut: boolean;
  readonly lines: readonly {
    readonly kind: "same" | "added" | "removed" | "hunk";
    readonly text: string;
    readonly n: number | null;
  }[];
}
export interface Branch {
  readonly name: string;
  readonly current: boolean;
  readonly at: number | null;
  readonly subject: string;
  readonly merged: boolean;
  readonly upstream: string | null;
  readonly gone: boolean;
  readonly ahead: number;
  readonly behind: number;
  readonly worktree: boolean;
}
export interface Branches {
  readonly repo: true;
  readonly branches: readonly Branch[];
  readonly more: number;
}
export interface Unavailable {
  readonly available: false;
  readonly reason: "no-remote" | "no-gh" | "signed-out" | "offline" | "failed";
}
export interface Issue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
  readonly at: number;
  readonly url: string;
}
export interface CheckCounts {
  readonly passed: number;
  readonly failed: number;
  readonly running: number;
  readonly total: number;
}
export interface Pull {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly author: string;
  readonly at: number;
  readonly url: string;
  readonly branch: string;
  readonly base: string;
  readonly head: string;
  readonly draft: boolean;
  readonly added: number;
  readonly removed: number;
  readonly review: "wanted" | "approved" | "changes" | "none";
  readonly checks: CheckCounts | null;
  readonly mergeable: "yes" | "no" | "unknown";
  readonly state: "open" | "merged";
  readonly mergedAt?: number;
}
export type Issues = Unavailable | { readonly available: true; readonly items: readonly Issue[] };
export type Pulls = Unavailable | { readonly available: true; readonly items: readonly Pull[] };
export type Checks =
  Unavailable | ({ readonly available: true; readonly url: string | null } & CheckCounts);

interface Reply {
  status: number;
  body: unknown;
}

const UNREACHABLE = "Can't reach your host. Check that it is on.";

const errorIn = (body: unknown): string | null => {
  const error =
    typeof body === "object" && body !== null ? (body as Record<string, unknown>).error : null;
  return typeof error === "string" && error ? error : null;
};

type Read<T> =
  | { readonly kind: "ready"; readonly data: T }
  | { readonly kind: "missing" }
  | { readonly kind: "error"; readonly error: string };

export async function readGit<T>(path: string): Promise<Read<T>> {
  try {
    const reply = await invoke<Reply>("agent_request", { method: "GET", path, body: null });
    if (reply.status === 200) return { kind: "ready", data: reply.body as T };
    const error = errorIn(reply.body);
    // An older host has no such page; a newer one always says what is wrong.
    if (reply.status === 404 && (!error || /not found/i.test(error))) return { kind: "missing" };
    return { kind: "error", error: error ?? "Kleio couldn't read this project's Git." };
  } catch {
    return { kind: "error", error: UNREACHABLE };
  }
}

export type Changed<T> = { readonly ok: true; readonly data: T } | { ok: false; error: string };

export async function changeGit<T>(path: string, body: unknown): Promise<Changed<T>> {
  try {
    const reply = await invoke<Reply>("agent_request", { method: "POST", path, body });
    if (reply.status === 200) return { ok: true, data: reply.body as T };
    return { ok: false, error: errorIn(reply.body) ?? "That didn't work. Nothing was changed." };
  } catch {
    // The answer was lost, not necessarily the change.
    return {
      ok: false,
      error: "Kleio lost touch with your host. Check the list before trying again.",
    };
  }
}

export interface Load<T> {
  /** What was last read. It stays while it is read again. */
  readonly data: T | null;
  readonly error: string | null;
  /** The host is too old to have it. */
  readonly missing: boolean;
  readonly again: () => Promise<void>;
}

/** Reads `path` when `on`, and again whenever `stamp` changes. */
export function useGitRead<T>(path: string, on: boolean, stamp: number): Load<T> {
  const [state, setState] = useState<Omit<Load<T>, "again">>({
    data: null,
    error: null,
    missing: false,
  });
  const latest = useRef(0);
  const again = useCallback(async (): Promise<void> => {
    const mine = ++latest.current;
    const read = await readGit<T>(path);
    if (mine !== latest.current) return;
    setState((was) =>
      read.kind === "ready"
        ? { data: read.data, error: null, missing: false }
        : {
            data: was.data,
            error: read.kind === "error" ? read.error : null,
            missing: read.kind === "missing",
          },
    );
  }, [path]);
  useEffect(() => {
    if (!on) return;
    void again();
    const asked = latest;
    return () => {
      asked.current++;
    };
  }, [again, on, stamp]);
  return { ...state, again };
}

/** What every one of the project's views is given. */
export interface GitDesk {
  readonly changes: Load<Changes | NoRepo>;
  /** Kleio is working here, so nothing may be changed by hand. */
  readonly running: boolean;
  /** Goes up whenever the other lists are out of date. */
  readonly stamp: number;
  /** The change being made, by its path; null when none is. */
  readonly changing: string | null;
  /** Makes one change, sending along what was on screen, then reads everything again. */
  readonly change: <T>(path: string, body?: Record<string, unknown>) => Promise<Changed<T>>;
  /** Puts words in the message box, ready to send. */
  readonly fill: (words: string) => void;
  /** Opens a web page. */
  readonly open: (url: string) => void;
  /** The folder the project is in. */
  readonly cwd: string;
}

/** While Kleio works, its changes are read this often. */
const LIVE_MS = 6_000;

export function useGitDesk({
  on,
  running,
  cwd,
  fill,
  open,
}: {
  /** Whether anything shows it. */
  on: boolean;
  running: boolean;
  cwd: string;
  fill: (words: string) => void;
  open: (url: string) => void;
}): GitDesk {
  const [stamp, setStamp] = useState(0);
  const [changing, setChanging] = useState<string | null>(null);
  const changes = useGitRead<Changes | NoRepo>("/git/changes", on, stamp);
  const { again, missing } = changes;

  // A finished run, or coming back to the window: anything may have changed.
  const was = useRef(running);
  useEffect(() => {
    if (was.current && !running) setStamp((n) => n + 1);
    was.current = running;
  }, [running]);
  useEffect(() => {
    if (!on || missing) return;
    const back = (): void => {
      if (document.visibilityState === "visible") setStamp((n) => n + 1);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [on, missing]);
  useEffect(() => {
    if (!on || !running || missing) return;
    const timer = window.setInterval(() => void again(), LIVE_MS);
    return () => window.clearInterval(timer);
  }, [again, missing, on, running]);

  const shown = changes.data;
  const change = useCallback(
    async <T>(path: string, body: Record<string, unknown> = {}): Promise<Changed<T>> => {
      setChanging(path);
      const seen = shown?.repo ? { seen: { branch: shown.branch, head: shown.head } } : {};
      const reply = await changeGit<T>(path, { ...seen, ...body });
      setChanging(null);
      setStamp((n) => n + 1);
      return reply;
    },
    [shown],
  );
  return { changes, running, stamp, changing, change, fill, open, cwd };
}

/** Why GitHub's lists can't be shown, and what to do about it. */
export const NO_GITHUB: Record<Unavailable["reason"], { title: string; words: string }> = {
  "no-remote": {
    title: "Not on GitHub",
    words: "This project isn't linked to GitHub yet.",
  },
  "no-gh": {
    title: "GitHub isn't set up",
    words: "Install GitHub's command line tool on your host, then sign in with it.",
  },
  "signed-out": {
    title: "Signed out of GitHub",
    words: "Run “gh auth login” on your host to sign in.",
  },
  offline: { title: "Can't reach GitHub", words: "Check your host's internet connection." },
  failed: { title: "GitHub didn't answer", words: "Try again in a moment." },
};
