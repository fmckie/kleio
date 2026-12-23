// What the open session is called: the name it was given, else its first words. Asked
// again when it is saved for the first time and when a run ends.

import { useCallback, useEffect, useState } from "react";
import { openSessionPath, readSessions, type WorkspaceMode } from "../../../agent";
import { chatTitle, readableSessionTitle } from "../../../session-title";
import { renameGoal, renameSession, SESSION_NAME_MAX, useHostRenames } from "../roomApi";
import type { RowRename } from "../rows";

/** As the host allows (goals-store.ts). */
const GOAL_NAME_MAX = 15;

interface Saved {
  readonly path: string;
  readonly title: string;
  readonly named: boolean;
}

export function useWorkTitle({
  mode,
  cwd,
  goal,
  first,
  unread,
  stamp,
  renewals,
  onGoalName,
}: {
  mode: WorkspaceMode;
  cwd: string | null;
  goal: { readonly id: string; readonly name: string } | null;
  /** The first thing asked in it. */
  first: string | undefined;
  /** What to call it while it can't be read, so nobody knows yet if it is a new one. */
  unread: string | null;
  stamp: number;
  renewals: number;
  onGoalName: (name: string) => void;
}): {
  readonly title: string;
  /** Missing on an older host, and until the session is saved. */
  readonly rename?: RowRename;
  /** Goes up when it was renamed here, so the list beside it can follow. */
  readonly renamed: number;
} {
  const canRename = useHostRenames(renewals);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [renamed, setRenamed] = useState(0);
  const goalId = goal?.id;
  // Emptied, it is another session now: the last one's name and path went with it.
  const begun = first !== undefined;
  const [had, setHad] = useState(begun);
  if (had !== begun) {
    setHad(begun);
    if (!begun) setSaved(null);
  }
  useEffect(() => {
    if (!cwd || goalId || !canRename) return;
    let gone = false;
    void openSessionPath()
      .then(async (path) => {
        if (!path) return null;
        const scope = mode === "chat" ? "all" : mode === "motion" ? "motion" : undefined;
        const mine = (await readSessions(cwd, scope)).find((one) => one.path === path);
        return mine
          ? {
              path,
              title: readableSessionTitle(mine.preview),
              named: mine.named === true,
            }
          : null;
      })
      .catch(() => null)
      .then((found) => {
        if (!gone) setSaved(found);
      });
    return () => {
      gone = true;
    };
  }, [canRename, cwd, goalId, mode, stamp, renamed]);

  // Another session's name never shows, not even while this one's is asked for.
  const mine = first === undefined ? null : saved;
  const path = mine?.path;
  const save = useCallback(
    async (name: string): Promise<string | null> => {
      const refused = goalId ? await renameGoal(goalId, name) : await renameSession(path!, name);
      if (refused !== null) return refused;
      if (goalId) onGoalName(name);
      else setSaved((was) => (was ? { ...was, title: name, named: name !== "" } : was));
      setRenamed((n) => n + 1);
      return null;
    },
    [goalId, onGoalName, path],
  );
  if (goal)
    return {
      title: goal.name,
      renamed,
      ...(canRename ? { rename: { value: goal.name, max: GOAL_NAME_MAX, save } } : {}),
    };
  const fresh = unread ?? { code: "New session", chat: "New chat", motion: "New video" }[mode];
  const title = mine?.title || (first ? chatTitle(first) : fresh);
  return {
    title,
    renamed,
    ...(canRename && path
      ? {
          rename: {
            value: title,
            max: SESSION_NAME_MAX,
            own: mine?.named ? "Its own title" : title,
            save,
          },
        }
      : {}),
  };
}
