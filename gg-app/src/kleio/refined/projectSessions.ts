// Every project's own sessions, read when a project is opened. One that is slow to answer
// can't put its sessions under another.

import { useCallback, useRef, useState } from "react";
import { readSessions, type RecentSession } from "../../agent";
import { isSessionLost } from "../../session-renewal";

export interface ProjectSessions {
  readonly state: "reading" | "read" | "failed" | "lost";
  /** The last ones known, also while they are read again. */
  readonly rows: readonly RecentSession[];
}

/** Each is a scan of files on the host: a few at a time. */
const AT_ONCE = 3;

function makeLine(): <T>(job: () => Promise<T>) => Promise<T> {
  const waiting: (() => void)[] = [];
  let running = 0;
  return async (job) => {
    if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
    running += 1;
    try {
      return await job();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
}

export function useProjectSessions(): {
  readonly of: (path: string) => ProjectSessions | undefined;
  /** Reads them now, even if they have been read before. */
  readonly read: (path: string) => void;
  /** Reads the ones that haven't been asked for yet. */
  readonly want: (paths: readonly string[]) => void;
  /** The host restarted: nothing known here is current. */
  readonly forget: () => void;
  readonly change: (path: string, session: RecentSession) => void;
} {
  const [all, setAll] = useState<ReadonlyMap<string, ProjectSessions>>(new Map());
  const [line] = useState(makeLine);
  const asked = useRef(new Map<string, symbol>());
  const set = useCallback((path: string, next: (was?: ProjectSessions) => ProjectSessions) => {
    setAll((was) => new Map(was).set(path, next(was.get(path))));
  }, []);
  const read = useCallback(
    (path: string): void => {
      const request = Symbol();
      asked.current.set(path, request);
      set(path, (was) => ({ state: "reading", rows: was?.rows ?? [] }));
      void line(() => readSessions(path))
        .then(
          (rows): ProjectSessions => ({ state: "read", rows }),
          (reason: unknown): ProjectSessions => ({
            state: isSessionLost(reason) ? "lost" : "failed",
            rows: [],
          }),
        )
        .then((found) => {
          if (asked.current.get(path) === request) set(path, () => found);
        });
    },
    [line, set],
  );
  const want = useCallback(
    (paths: readonly string[]): void => {
      for (const path of paths) if (!asked.current.has(path)) read(path);
    },
    [read],
  );
  const forget = useCallback((): void => {
    asked.current.clear();
    setAll(new Map());
  }, []);
  const change = useCallback(
    (path: string, session: RecentSession): void =>
      set(path, (was) => ({
        state: was?.state ?? "read",
        rows: (was?.rows ?? []).map((one) => (one.path === session.path ? session : one)),
      })),
    [set],
  );
  return { of: (path) => all.get(path), read, want, forget, change };
}
