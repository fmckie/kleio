import { useEffect, useState } from "react";
import { XIcon } from "@phosphor-icons/react";
import { deleteGoal, listGoals, selectProject, waitForReady, type GoalSummary } from "../agent";
import { BackButton } from "../BackButton";
import { RadioButton } from "../RadioButton";
import { WindowLayoutButton } from "../WindowLayoutButton";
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

/** "2 folders · 1 file" style summary of a goal's attached context. */
export function contextSummary(goal: GoalSummary): string | null {
  const folders = goal.context.filter((c) => c.kind === "folder").length;
  const files = goal.context.length - folders;
  const parts: string[] = [];
  if (folders > 0) parts.push(`${folders} ${folders === 1 ? "folder" : "folders"}`);
  if (files > 0) parts.push(`${files} ${files === 1 ? "file" : "files"}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * The fork's take on upstream's GoalPicker, the Goals counterpart of the
 * project picker. A goal is one ongoing conversation, so choosing a row
 * reopens its latest session directly. It is the Goals browser, in the Chats
 * browser's look (kleio-theme.css).
 */
export function GoalList({
  onChosen,
  onClose,
}: {
  /** Called after this window has been pointed at the goal's coordinator. */
  onChosen: (cwd: string) => void;
  /** Back to Home. */
  onClose?: () => void;
}): React.ReactElement {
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
  const [showNew, setShowNew] = useState(false);
  const [start, setStart] = useState<{ name: string; goal: string }>();
  const [welcome, closeWelcome] = useWelcome(
    "goals",
    loading || loadError || reconnecting ? null : goals.length > 0,
  );
  const [news, closeNews] = useNews(
    "goals",
    loading || loadError || reconnecting || welcome
      ? null
      : (since) =>
          goalNews(goals, since, (goal) => {
            choose(goal);
          }),
  );
  const [query, setQuery] = useState("");
  const [pendingDelete, setPendingDelete] = useState<GoalSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const q = query.trim().toLowerCase();
  const filteredGoals = q
    ? goals.filter((g) => g.name.toLowerCase().includes(q) || g.goal.toLowerCase().includes(q))
    : goals;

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
      .then(() => onChosen(goal.path))
      .catch((reason: unknown) => {
        setOpenError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      });
  }

  function confirmDelete(): void {
    const goal = pendingDelete;
    if (!goal || deleting) return;
    setDeleting(true);
    setOpenError(null);
    void deleteGoal(goal.id)
      .then(() => setGoals((prev) => prev.filter((g) => g.id !== goal.id)))
      .catch((reason: unknown) =>
        setOpenError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => {
        setDeleting(false);
        setPendingDelete(null);
      });
  }

  const deleteMessage = pendingDelete
    ? `Delete “${pendingDelete.name}” and its conversation? Your attached folders and files are not touched. This can’t be undone.`
    : "";

  return (
    <section className="picker chat-browser goal-browser" aria-label="Goals">
      <div className="picker-head" data-tauri-drag-region>
        {onClose ? <BackButton label="Back" onClick={onClose} /> : null}
        <span className="picker-head-actions">
          <RadioButton />
          <WindowLayoutButton />
        </span>
      </div>
      <div className="chat-browser-heading">
        <h1 className="chat-browser-title">
          Goals{" "}
          {!loading && !loadError && !reconnecting && (
            <span className="chat-browser-count">{goals.length}</span>
          )}
        </h1>
        <div className="chat-browser-controls">
          {!loading && goals.length > 0 && (
            <label className="chat-browser-search">
              Search goals
              <input
                type="search"
                placeholder="Search by name or goal"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  // The row a confirm sits on may be filtered away.
                  if (!deleting) setPendingDelete(null);
                }}
              />
            </label>
          )}
          <button
            type="button"
            className="chat-browser-new"
            disabled={busy}
            onClick={() => setShowNew(true)}
          >
            + New goal
          </button>
        </div>
      </div>

      <div className="picker-list" tabIndex={0} role="region" aria-label="Goals, scrollable">
        {openError && (
          <div className="picker-error" role="alert">
            {openError}
          </div>
        )}
        {loading && (
          <p className="chat-browser-none" role="status">
            Loading goals{"…"}
          </p>
        )}
        {!loading && reconnecting && (
          <p className="chat-browser-none" role="status">
            {reconnectingWords(hostLabel)}
          </p>
        )}
        {!loading && loadError && (
          <div className="goal-browser-empty" role="alert">
            <span>Couldn't load your goals.</span>
            <button
              type="button"
              className="chat-browser-new"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Try again
            </button>
          </div>
        )}
        {!loading && !loadError && !reconnecting && goals.length === 0 && (
          <div className="goal-browser-empty">
            <span>No goals yet. Give Kleio something bigger than one session.</span>
            <button
              type="button"
              className="chat-browser-new"
              disabled={busy}
              onClick={() => setShowNew(true)}
            >
              + New goal
            </button>
          </div>
        )}
        {!loading && goals.length > 0 && filteredGoals.length === 0 && (
          <p className="chat-browser-none" role="status">
            {`No goals match “${query.trim()}”`}
          </p>
        )}
        {!loading && filteredGoals.length > 0 && (
          <ul className="chat-browser-list">
            {filteredGoals.map((g) => {
              const context = contextSummary(g);
              const status = g.status ? STATUS_LABEL[g.status] : undefined;
              return (
                <li
                  key={g.path}
                  className="picker-item-wrap picker-item-deletable goal-browser-row"
                >
                  <button
                    type="button"
                    className="chat-browser-item"
                    disabled={busy}
                    onClick={() => choose(g)}
                  >
                    <span className="chat-browser-item-title goal-browser-item-name">{g.name}</span>
                    <span className="chat-browser-item-date">{g.lastActiveDisplay}</span>
                    <span className="goal-browser-item-goal">{g.goal}</span>
                    {(context || status) && (
                      <span className="chat-browser-item-meta">
                        {context && <span>{context}</span>}
                        {status && g.status && (
                          <span
                            className="goal-browser-status"
                            data-status={g.status}
                            title={STATUS_TITLE[g.status]}
                          >
                            {status}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                  {pendingDelete?.id === g.id ? (
                    <div
                      role="alertdialog"
                      aria-label="Delete goal"
                      className="goal-browser-confirm"
                      onKeyDown={(event) => {
                        if (event.key !== "Escape" || deleting) return;
                        event.stopPropagation();
                        setPendingDelete(null);
                      }}
                    >
                      <p>{deleteMessage}</p>
                      <span className="goal-browser-confirm-actions">
                        <button
                          type="button"
                          className="chat-browser-new"
                          autoFocus
                          disabled={deleting}
                          onClick={() => setPendingDelete(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="chat-browser-new goal-browser-danger"
                          disabled={deleting}
                          onClick={confirmDelete}
                        >
                          Delete goal
                        </button>
                      </span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="picker-hide picker-delete"
                      aria-label={`Delete ${g.name}`}
                      title="Delete goal"
                      disabled={busy || deleting}
                      onClick={() => setPendingDelete(g)}
                    >
                      <XIcon size={12} weight="bold" aria-hidden="true" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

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
    </section>
  );
}
