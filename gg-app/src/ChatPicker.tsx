import { useEffect, useRef, useState } from "react";
import { XIcon } from "@phosphor-icons/react";
import { theme } from "./theme";
import {
  deleteChat,
  readSessions,
  readSettings,
  restoreTarget,
  selectWorkspace,
  waitForReady,
  type ChatAgentId,
  type RecentSession,
} from "./agent";
import { resolveMotionWorkspace } from "./motion-workspace";
import { readableSessionTitle } from "./session-title";
import { BackButton } from "./BackButton";
import { ListSkeleton } from "./Skeleton";
import { RadioButton } from "./RadioButton";
import { WindowLayoutButton } from "./WindowLayoutButton";
import { MetalButton } from "./MetalButton";
import { useWindowFocused } from "./useWindowFocused";
import { Welcome } from "./kleio/welcome/LazyWelcome";
import { useWelcome } from "./kleio/welcomeSeen";
import { sessionNews, useNews } from "./kleio/refined/news";
import {
  isSessionLost,
  reconnectingWords,
  useHostLabel,
  useSessionRenewals,
} from "./session-renewal";

interface Props {
  /** `draft` goes in the new session's composer, unsent. */
  onChosen: (cwd: string, draft?: string) => void;
  onClose?: () => void;
  initialAgent?: ChatAgentId;
  /** Which non-coding workspace this picker opens. Defaults to chat. */
  mode?: "chat" | "motion";
  /** A session is open behind the browser: the desktop marks its row. */
  markCurrent?: boolean;
}

/** How long the inline "Delete" confirm waits before reverting to the X. */
const CONFIRM_TIMEOUT_MS = 4000;

const COPY = {
  chat: {
    title: "Chats",
    newLabel: "+ New chat",
    empty: "No previous chats yet.",
    noRoot: "Choose a projects folder in Settings before starting a chat.",
    loadError: "Chats could not be loaded.",
    searchLabel: "Search chats",
    noMatch: "No chats match that search.",
  },
  motion: {
    title: "Motion",
    newLabel: "+ New video",
    empty: "No motion sessions yet.",
    noRoot: "Choose a projects folder in Settings before starting a video.",
    loadError: "Motion sessions could not be loaded.",
    searchLabel: "Search sessions",
    noMatch: "No sessions match that search.",
  },
} as const;

/** Session chooser for Chat or Motion, rooted at the configured projects folder. */
export function ChatPicker({
  onChosen,
  onClose,
  initialAgent = "general",
  mode = "chat",
  markCurrent = false,
}: Props): React.ReactElement {
  const copy = COPY[mode];
  const windowFocused = useWindowFocused();
  const [projectsRoot, setProjectsRoot] = useState("");
  const [sessions, setSessions] = useState<RecentSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two-step delete (chat mode only): which row shows "Delete", which is mid-delete.
  const [confirmPath, setConfirmPath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const canDelete = mode === "chat";
  const [query, setQuery] = useState("");
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  // Re-read once the host's restarted engine has this window's session again.
  const renewals = useSessionRenewals();
  const hostLabel = useHostLabel();
  // The host restarted: the folder isn't known until the session is back.
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    if (!markCurrent) return;
    let cancelled = false;
    void restoreTarget().then((target) => {
      if (!cancelled) setCurrentPath(target?.sessionPath ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [markCurrent]);

  useEffect(() => {
    if (!confirmPath) return;
    confirmRef.current?.focus();
    const timer = window.setTimeout(() => setConfirmPath(null), CONFIRM_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [confirmPath]);

  // The window shortcuts (cycle, arrange) work here through App's listener;
  // handling them here as well made one press act twice.

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setReconnecting(false);
    void readSettings()
      .then(async (read) => {
        // A failed read is not "no folder": say why, never "choose a folder".
        if (!read.ok) throw new Error(read.reconnecting ? read.error : copy.loadError);
        const projects = read.settings.projectsRoot.trim();
        if (!projects) throw new Error(copy.noRoot);
        if (mode !== "motion") {
          if (!cancelled) setProjectsRoot(projects);
          await waitForReady();
          return readSessions(projects, "all");
        }
        await waitForReady();
        const motion = await resolveMotionWorkspace(projects, (cwd) => readSessions(cwd, "motion"));
        if (!cancelled) setProjectsRoot(motion.root);
        return motion.sessions;
      })
      .then((recent) => {
        if (!cancelled) setSessions(recent);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        if (isSessionLost(reason)) {
          setProjectsRoot("");
          setReconnecting(true);
        } else {
          setError(reason instanceof Error ? reason.message : copy.loadError);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [copy, mode, renewals]);

  // Setup opens a first chat itself, so one chat doesn't mean Chats is known.
  const known = sessions.length > (mode === "chat" ? 1 : 0);
  const listed = !loading && !error && !reconnecting;
  const [welcome, closeWelcome] = useWelcome(mode, listed ? known : null);
  const [news, closeNews] = useNews(
    mode,
    listed && !welcome ? (since) => sessionNews(mode, sessions, since, choose) : null,
  );

  function choose(session?: RecentSession, draft?: string): void {
    if (busy || !projectsRoot) return;
    setBusy(true);
    void selectWorkspace(mode, projectsRoot, session?.path, session?.chatAgent ?? initialAgent)
      .then(() => (draft ? onChosen(projectsRoot, draft) : onChosen(projectsRoot)))
      .catch(() => setBusy(false));
  }

  function removeChat(session: RecentSession): void {
    if (deletingPath) return;
    setConfirmPath(null);
    setDeletingPath(session.path);
    setDeleteError(null);
    void deleteChat(session.path).then((result) => {
      setDeletingPath(null);
      if (result.ok) {
        setSessions((current) => current.filter((item) => item.path !== session.path));
      } else {
        setDeleteError(result.error);
      }
    });
  }

  const shownError = reconnecting ? reconnectingWords(hostLabel) : error;
  const rows = sessions.map((session) => ({
    session,
    title: readableSessionTitle(session.preview) || "(no preview)",
  }));
  const needle = query.trim().toLowerCase();
  const shown = needle ? rows.filter((row) => row.title.toLowerCase().includes(needle)) : rows;
  const wrapClass = canDelete ? "picker-item-wrap picker-item-deletable" : "picker-item-wrap";

  function deleteControls(session: RecentSession, preview: string): React.ReactNode {
    if (!canDelete) return null;
    if (confirmPath === session.path) {
      return (
        <button
          ref={confirmRef}
          className="picker-hide picker-delete-confirm"
          aria-label={`Delete chat permanently: ${preview}`}
          title="Delete permanently"
          // WebKit (the iPhone and Mac apps) never focuses a pressed
          // button: it clears focus on mousedown, which would blur this
          // one and cancel the delete before the click lands.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => removeChat(session)}
          onBlur={() => setConfirmPath(null)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setConfirmPath(null);
            }
          }}
        >
          Delete
        </button>
      );
    }
    return (
      <button
        className="picker-hide picker-delete"
        aria-label={`Remove chat: ${preview}`}
        title="Remove chat"
        disabled={busy || deletingPath === session.path}
        onClick={() => {
          setDeleteError(null);
          setConfirmPath(session.path);
        }}
      >
        <XIcon size={12} weight="bold" aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="picker chat-picker chat-browser">
      <div className="picker-head" data-tauri-drag-region>
        {onClose ? <BackButton label="Back" onClick={onClose} /> : null}
        <span className="picker-head-actions">
          <RadioButton />
          <WindowLayoutButton />
        </span>
      </div>
      <div className="chat-browser-heading">
        <h1 className="chat-browser-title">
          {copy.title}{" "}
          {!loading && !shownError && <span className="chat-browser-count">{sessions.length}</span>}
        </h1>
        <div className="chat-browser-controls">
          <label className="chat-browser-search">
            {copy.searchLabel}
            <input
              type="search"
              placeholder="Search by title"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="chat-browser-new"
            disabled={busy || loading || !projectsRoot}
            onClick={() => choose()}
          >
            {copy.newLabel}
          </button>
        </div>
      </div>

      <div
        className="picker-list"
        tabIndex={0}
        role="region"
        aria-label={`${copy.title}, scrollable`}
      >
        {deleteError && (
          <div className="picker-error" role="alert">
            {deleteError}
          </div>
        )}
        {loading && <ListSkeleton rows={5} />}
        {!loading && shownError && (
          <div className="picker-empty" style={{ color: theme.textMuted }}>
            {shownError}
          </div>
        )}
        {!loading && !shownError && sessions.length === 0 && (
          <div className="picker-empty">
            <span style={{ color: theme.textMuted }}>{copy.empty}</span>
            <MetalButton
              windowFocused={windowFocused}
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => choose()}
            >
              {copy.newLabel}
            </MetalButton>
          </div>
        )}
        {!loading && !shownError && sessions.length > 0 && shown.length === 0 && (
          <p className="chat-browser-none" role="status">
            {copy.noMatch}
          </p>
        )}
        {!loading && !shownError && shown.length > 0 && (
          <ul className="chat-browser-list">
            {shown.map(({ session, title }) => {
              const current = currentPath !== null && session.path === currentPath;
              return (
                <li
                  key={session.id}
                  className={wrapClass}
                  onMouseLeave={
                    confirmPath === session.path ? () => setConfirmPath(null) : undefined
                  }
                >
                  <button
                    type="button"
                    className="chat-browser-item"
                    aria-current={current ? "true" : undefined}
                    disabled={busy || deletingPath === session.path}
                    onClick={() => choose(session)}
                  >
                    <span className="chat-browser-item-title">{title}</span>
                    <span className="chat-browser-item-date">{session.lastActiveDisplay}</span>
                    <span className="chat-browser-item-meta">
                      {`${session.messageCount} msgs`}
                      {current && <span className="chat-browser-flag">Current session</span>}
                    </span>
                  </button>
                  {deleteControls(session, title)}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {welcome && (
        <Welcome
          section={mode}
          onStart={() => {
            closeWelcome();
            choose();
          }}
          onPick={(words) => {
            closeWelcome();
            choose(undefined, words);
          }}
          onClose={closeWelcome}
        />
      )}
      {news && (
        <Welcome
          section={mode}
          news={news}
          onStart={() => news.items[0]?.open()}
          onClose={closeNews}
        />
      )}
    </div>
  );
}
