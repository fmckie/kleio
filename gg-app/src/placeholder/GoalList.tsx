import { useEffect, useState } from "react";
import { CircleNotchIcon, PauseIcon, TargetIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { deleteGoal, listGoals, selectProject, waitForReady, type GoalSummary } from "../agent";
import { GoalForm } from "./GoalForm";
import {
  isSessionLost,
  reconnectingWords,
  useHostLabel,
  useSessionRenewals,
} from "../session-renewal";
import { Welcome } from "../kleio/welcome/LazyWelcome";
import { useWelcome } from "../kleio/welcomeSeen";
import { goalNews, useNews } from "../kleio/refined/news";
import { renameGoal, useHostRenames } from "../kleio/refined/roomApi";
import { RoomPage, type RoomNav, type RoomState } from "../kleio/refined/RoomPage";
import type { RoomRow } from "../kleio/refined/rows";
import { useAside } from "../kleio/refined/work/side/aside";
import "./placeholder.css";

/** How often the open goal list refreshes each goal's status. */
const GOAL_STATUS_REFRESH_MS = 4000;

/**
 * A goal's state on its row, only when it's worth a glance: running, paused
 * by the user, or cut off mid-work. Briefing and finished goals carry none.
 */
const STATUS_LABEL: Partial<Record<NonNullable<GoalSummary["status"]>, string>> = {
  running: "Running now",
  paused: "Paused",
  interrupted: "Interrupted",
};
const STATUS_TITLE: Partial<Record<NonNullable<GoalSummary["status"]>, string>> = {
  running: "The coordinator is working on this now",
  paused: "Paused. Open it and resume to carry on",
  interrupted: "Stopped mid-work. Opening it carries it on",
};

/** As the host allows (goals-store.ts). */
const NAME_MAX = 15;

const ART: Partial<Record<NonNullable<GoalSummary["status"]>, React.ReactNode>> = {
  running: <CircleNotchIcon size={22} className="rf-turning" />,
  paused: <PauseIcon size={20} />,
  interrupted: <WarningCircleIcon size={22} />,
};

/** "2 folders, 1 file" style summary of a goal's attached context. */
export function contextSummary(goal: GoalSummary): string | null {
  const folders = goal.context.filter((c) => c.kind === "folder").length;
  const files = goal.context.length - folders;
  const parts: string[] = [];
  if (folders > 0) parts.push(`${folders} ${folders === 1 ? "folder" : "folders"}`);
  if (files > 0) parts.push(`${files} ${files === 1 ? "file" : "files"}`);
  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * The fork's take on upstream's GoalPicker, the Goals counterpart of the
 * project picker. A goal is one ongoing conversation, so choosing a row
 * reopens its latest session directly.
 */
export function GoalList({
  onChosen,
  nav,
  current,
  asked,
}: {
  /** A request to start a new goal's form with. */
  asked?: string | undefined;
  /** The goal being worked on beside the list. */
  current?: string;
  /** Called after this window has been pointed at the goal's coordinator. */
  onChosen: (cwd: string) => void;
  nav: RoomNav;
}): React.ReactElement {
  const aside = useAside();
  const [goals, setGoals] = useState<GoalSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // The host restarted and this window's session is being started again.
  const [reconnecting, setReconnecting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const renewals = useSessionRenewals();
  const hostLabel = useHostLabel();
  const [busy, setBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(Boolean(asked));
  const [start, setStart] = useState<{ name: string; goal: string } | undefined>(
    asked ? { name: "", goal: asked } : undefined,
  );
  const [welcome, closeWelcome, showWelcome] = useWelcome(
    "goals",
    loading || loadError || reconnecting || aside || asked ? null : goals.length > 0,
  );
  const [news, closeNews] = useNews(
    "goals",
    loading || loadError || reconnecting || welcome || aside || asked
      ? null
      : (since) =>
          goalNews(goals, since, (goal) => {
            choose(goal);
          }),
  );
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const canRename = useHostRenames(renewals);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    setReconnecting(false);
    void waitForReady()
      .then(() => listGoals())
      .then((g) => {
        if (cancelled) return;
        setGoals(g);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        // Read again by itself once the session is back; Try again can't help.
        if (isSessionLost(reason)) setReconnecting(true);
        else setLoadError(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadNonce, renewals]);

  // Goals keep working while the list is open: refresh their status quietly
  // (no loading state), so "Running now" and "Paused" stay true.
  useEffect(() => {
    let cancelled = false;
    const id = window.setInterval(() => {
      void listGoals()
        .then((g) => {
          if (!cancelled) setGoals(g);
        })
        .catch(() => undefined);
    }, GOAL_STATUS_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  function choose(goal: GoalSummary): void {
    if (busy) return;
    setBusy(true);
    setOpenError(null);
    void selectProject(goal.path, goal.latestSessionPath ?? undefined)
      .then(() => {
        onChosen(goal.path);
        setBusy(false);
      })
      .catch((reason: unknown) => {
        setOpenError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      });
  }

  function remove(goal: GoalSummary): void {
    if (deleting) return;
    setDeleting(goal.id);
    setOpenError(null);
    void deleteGoal(goal.id)
      .then(() => setGoals((prev) => prev.filter((g) => g.id !== goal.id)))
      .catch((reason: unknown) =>
        setOpenError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => setDeleting(null));
  }

  async function rename(goal: GoalSummary, name: string): Promise<string | null> {
    const refused = await renameGoal(goal.id, name);
    if (refused === null)
      setGoals((prev) => prev.map((g) => (g.id === goal.id ? { ...g, name } : g)));
    return refused;
  }

  const rows = goals.map((g): RoomRow => {
    const label = g.status ? STATUS_LABEL[g.status] : undefined;
    const tip = g.status ? STATUS_TITLE[g.status] : undefined;
    return {
      key: g.id,
      title: g.name,
      at: g.lastActiveMs,
      ago: g.lastActiveDisplay,
      current: current === g.id,
      ...(label
        ? {
            note: {
              text: label,
              ...(tip ? { tip } : {}),
              ...(g.status === "interrupted"
                ? { tone: "you" as const }
                : g.status === "running"
                  ? { tone: "live" as const }
                  : {}),
            },
          }
        : {}),
      leaving: deleting === g.id,
      facts: contextSummary(g) ?? "Nothing attached",
      last: g.goal,
      sub: g.goal,
      art: (g.status && ART[g.status]) ?? <TargetIcon size={22} />,
      open: () => choose(g),
      ...(canRename
        ? { rename: { value: g.name, max: NAME_MAX, save: (name) => rename(g, name) } }
        : {}),
      remove: {
        act: "Delete",
        name: `Delete ${g.name}`,
        ask: {
          words: `Delete “${g.name}” and its conversation? Your attached folders and files are not touched. This can’t be undone.`,
          yes: "Delete it",
          no: "Keep it",
        },
        run: () => remove(g),
      },
    };
  });

  const state: RoomState = reconnecting
    ? { kind: "words", words: reconnectingWords(hostLabel), tone: "status" }
    : loading
      ? { kind: "loading", words: "Loading goals…" }
      : loadError
        ? {
            kind: "words",
            words: "Couldn't load your goals.",
            tone: "alert",
            retry: () => setReloadNonce((n) => n + 1),
          }
        : goals.length === 0
          ? { kind: "empty", words: "No goals yet. Give Kleio something bigger than one session." }
          : { kind: "rows" };

  return (
    <>
      <RoomPage
        section="goals"
        name="Goals"
        nav={nav}
        covered={welcome || news !== null}
        onAbout={showWelcome}
        find="Search goals"
        query={query}
        onQuery={setQuery}
        make={{ label: "New goal", run: () => setShowNew(true), disabled: busy }}
        problem={openError}
        state={state}
        rows={rows}
        busy={busy}
        none={`No goals match “${query.trim()}”`}
      />

      {welcome && (
        <Welcome
          section="goals"
          onStart={() => {
            closeWelcome();
            setShowNew(true);
          }}
          onPick={(goal, { name = "" }) => {
            closeWelcome();
            setStart({ name, goal });
            setShowNew(true);
          }}
          onClose={closeWelcome}
        />
      )}
      {news && (
        <Welcome
          section="goals"
          news={news}
          onStart={() => news.items[0]?.open()}
          onClose={closeNews}
        />
      )}
      {showNew && (
        <GoalForm
          {...(start ? { start } : {})}
          onCancel={() => {
            setShowNew(false);
            setStart(undefined);
          }}
          onCreated={(goal) => {
            setShowNew(false);
            onChosen(goal.path);
          }}
        />
      )}
    </>
  );
}
