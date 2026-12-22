import { useEffect, useState } from "react";
import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { XIcon } from "@phosphor-icons/react";
import { theme } from "./theme";
import {
  waitForReady,
  readProjects,
  setProjectHidden,
  listSessions,
  selectProject,
  importTranscript,
  getSettings,
  type DiscoveredProject,
  type HostProjectFolder,
  type RecentSession,
} from "./agent";
import { Badge } from "./Badge";
import { sourceStyle } from "./source-style";
import { Welcome } from "./kleio/welcome/LazyWelcome";
import { useWelcome } from "./kleio/welcomeSeen";
import { listProjects as listKleioProjects, type ProjectSummary } from "./kleio/kleioApi";
import { codeNews, useNews } from "./kleio/refined/news";
import { awaySince } from "./kleio/refined/visits";
import { ListSkeleton } from "./Skeleton";
import { BackButton } from "./BackButton";
import { WindowLayoutButton } from "./WindowLayoutButton";
import { RadioButton } from "./RadioButton";
import { NewProjectModal } from "./NewProjectModal";
import { HostFoldersModal } from "./HostFoldersModal";
import { MetalButton } from "./MetalButton";
import { useWindowFocused } from "./useWindowFocused";
import { useKleioRemote } from "./kleio/useKleioRemote";
import { isSessionLost, reconnectingWords, useSessionRenewals } from "./session-renewal";
import { shortHost } from "./kleio/host-name";

/**
 * Does this row point at another tool's transcript rather than a GG Coder
 * session? Those need an import before they can be opened.
 */
function isForeignSession(session: RecentSession): boolean {
  return session.source === "claude-code" || session.source === "codex";
}

// Where a row comes from: a dot in the source's colour and a quiet label
// (kleio-theme.css, "The Projects list").
function SourceTag({
  source,
  className,
}: {
  source: string;
  className?: string;
}): React.ReactElement {
  const { label, color } = sourceStyle(source);
  return (
    <span className={className ? `source-tag ${className}` : "source-tag"}>
      <i className="source-tag-dot" style={{ background: color }} aria-hidden="true" />
      {label}
    </span>
  );
}

interface Props {
  /** Called after the agent has been re-pointed at `cwd` (+ optional session). */
  onChosen: (cwd: string, draft?: string) => void;
  /**
   * When set, open straight to this project's session list (used by the "back
   * to sessions" affordance from inside a project). Falls back to the full
   * project list if the path isn't among the discovered projects.
   */
  initialProjectPath?: string | null;
  /** Shown when the picker is reachable from an open project (enables "back"). */
  onClose?: () => void;
}

/**
 * Full-window project chooser shown when a window has no project yet. Lists
 * every known project (ggcoder/Claude Code/Codex). Selecting one reveals its
 * latest sessions; picking "New session" or an existing session re-points this
 * window's agent at that project cwd.
 */
export function ProjectPicker({
  onChosen,
  initialProjectPath,
  onClose,
}: Props): React.ReactElement {
  const windowFocused = useWindowFocused();
  const [projects, setProjects] = useState<DiscoveredProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<DiscoveredProject | null>(null);
  const [sessions, setSessions] = useState<RecentSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [projectsRoot, setProjectsRoot] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showHostFolders, setShowHostFolders] = useState(false);
  const [query, setQuery] = useState("");
  // Paired with a Kleio host: projects live on ITS disk, which this Mac's
  // Finder can't see, so "Open existing" lists the host's folders instead.
  const remoteHost = useKleioRemote().status?.active?.host ?? null;
  // Why the list couldn't be read (never shown as "No projects yet.").
  const [loadError, setLoadError] = useState<string | null>(null);
  // Read again once the host's restarted engine has this window's session back.
  const renewals = useSessionRenewals();
  const [reconnecting, setReconnecting] = useState(false);

  // Projects from other coding tools are listed too, and don't mean Kleio's Code is known.
  const known = projects.some((p) => p.sources.includes("ggcoder"));
  const [welcome, closeWelcome] = useWelcome(
    "code",
    loading || loadError || reconnecting || selected ? null : known,
  );
  // What Kleio has been doing in its projects, asked only after some time away.
  const [working, setWorking] = useState<readonly ProjectSummary[] | null>(null);
  useEffect(() => {
    if (awaySince("code") === null) return;
    let gone = false;
    void listKleioProjects()
      .then((read) => read.projects ?? [])
      .catch(() => [])
      .then((read) => {
        if (!gone) setWorking(read);
      });
    return () => {
      gone = true;
    };
  }, []);
  const [news, closeNews] = useNews(
    "code",
    loading || loadError || reconnecting || selected || welcome || !working
      ? null
      : (since) =>
          codeNews(projects, working, since, (project) => {
            openProject(project);
          }),
  );
  // An example picked in the welcome, waiting for the project it will run in.
  const [waiting, setWaiting] = useState<string | null>(null);
  const chosen = (cwd: string): void => (waiting ? onChosen(cwd, waiting) : onChosen(cwd));

  const q = query.trim().toLowerCase();
  const filteredProjects = q
    ? projects.filter((p) => p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q))
    : projects;

  // The window shortcuts (cycle, arrange) work here through App's listener;
  // handling them here as well made one press act twice.

  useEffect(() => {
    let cancelled = false;
    // Settings are read natively (Rust) — no sidecar wait needed.
    void getSettings()
      .then((s) => {
        if (!cancelled && s) setProjectsRoot(s.projectsRoot);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [renewals]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setReconnecting(false);
    // The window's sidecar serves project discovery; wait for it before asking.
    void waitForReady()
      .then(() => readProjects())
      .then((p) => {
        if (cancelled) return;
        setProjects(p);
        setLoading(false);
        // Deep-link straight to the current project's sessions when asked
        // (once: a read after a host restart leaves the person where they are).
        if (initialProjectPath && renewals === 0) {
          const match = p.find((proj) => proj.path === initialProjectPath);
          if (match) openProject(match);
        }
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        if (isSessionLost(reason)) setReconnecting(true);
        else setLoadError("Projects could not be loaded.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renewals]);

  /**
   * Drop a project from the list and persist the decision. Removed optimistically
   * because discovery is a multi-store filesystem scan — re-listing to confirm
   * would leave the row sitting there for a visible beat.
   */
  function hideProject(project: DiscoveredProject): void {
    let index = -1;
    setProjects((prev) => {
      index = prev.findIndex((p) => p.path === project.path);
      return prev.filter((p) => p.path !== project.path);
    });
    void setProjectHidden(project.path, true).catch(() => {
      // Persisting failed, so the row is still real: put it back at its old
      // position rather than leaving the list disagreeing with what the next
      // launch will show. Rows are sorted by recency server-side, so restoring
      // by index preserves that order without duplicating the sort here.
      setProjects((prev) => {
        if (prev.some((p) => p.path === project.path)) return prev;
        const next = [...prev];
        next.splice(index < 0 ? next.length : index, 0, project);
        return next;
      });
    });
  }

  function openProject(project: DiscoveredProject): void {
    setSelected(project);
    setSessions([]);
    setResumeError(null);
    setSessionsLoading(true);
    void listSessions(project.path).then((s) => {
      setSessions(s);
      setSessionsLoading(false);
    });
  }

  function choose(cwd: string, sessionPath?: string): void {
    if (busy) return;
    setBusy(true);
    setResumeError(null);
    // Rust now resolves this command only after the daemon session is ready.
    // A failed resume therefore stays in the picker and shows its real cause.
    void selectProject(cwd, sessionPath)
      .then(() => chosen(cwd))
      .catch((reason: unknown) => {
        const message = reason instanceof Error ? reason.message : String(reason);
        setResumeError(
          message
            .replace(
              /Run ["'`]?(?:kleio-coder|ggcoder) login["'`]?/gi,
              "Use AI Providers to sign in",
            )
            .replace(/(?:kleio-coder|ggcoder) login/gi, "AI Providers"),
        );
        setBusy(false);
      });
  }

  /**
   * Open a session row. A native row resumes directly; a Claude Code / Codex row
   * is imported into a real GG Coder session first, then opened by its new path.
   * The import is silent — from the user's side this is just "open that
   * conversation", which is why there is no separate import affordance.
   */
  function chooseSession(cwd: string, session: RecentSession): void {
    if (busy) return;
    if (!isForeignSession(session)) {
      choose(cwd, session.path);
      return;
    }
    setBusy(true);
    setResumeError(null);
    void importTranscript(session.path, cwd)
      .then((result) => {
        if (!result.ok) {
          setResumeError(`Could not import that conversation: ${result.error}`);
          setBusy(false);
          return;
        }
        // Re-enter the normal resume path with the freshly written session.
        setBusy(false);
        choose(cwd, result.sessionPath);
      })
      .catch((reason: unknown) => {
        setResumeError(
          `Could not import that conversation: ${
            reason instanceof Error ? reason.message : String(reason)
          }`,
        );
        setBusy(false);
      });
  }

  // Open an existing folder from disk as a project. The native folder picker is
  // directories-only (that's where projects live); a chosen path re-points this
  // window's agent exactly like selecting a discovered project.
  function openExisting(): void {
    if (busy) return;
    if (remoteHost) {
      setShowHostFolders(true);
      return;
    }
    void openFolderDialog({
      directory: true,
      multiple: false,
      title: "Open existing project",
    })
      .then((picked) => {
        if (typeof picked === "string") choose(picked);
      })
      .catch(() => {});
  }

  // A folder picked from the host's list. A hidden one comes back on the list
  // first: it's in use again, and leaving it must not lose it.
  function openHostFolder(folder: HostProjectFolder): void {
    setShowHostFolders(false);
    if (!folder.hidden) {
      choose(folder.path);
      return;
    }
    void setProjectHidden(folder.path, false)
      .catch(() => {})
      .then(() => choose(folder.path));
  }

  return (
    <div className="picker project-picker">
      <div className="picker-head" data-tauri-drag-region>
        {selected ? (
          <BackButton label="All projects" onClick={() => setSelected(null)} />
        ) : onClose ? (
          <BackButton label="Back" onClick={onClose} />
        ) : null}
        <span className="picker-title">{selected ? selected.name : "Choose a project"}</span>
        {!selected && !loading && <Badge>{projects.length}</Badge>}
        {!selected && !loading && projects.length > 0 && (
          <input
            className="picker-search"
            type="text"
            placeholder={"Search projects\u2026"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search projects"
          />
        )}
        <span className="picker-head-actions">
          {selected ? (
            <MetalButton
              windowFocused={windowFocused}
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => choose(selected.path)}
            >
              {"+ New session"}
            </MetalButton>
          ) : (
            <>
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={openExisting}
              >
                {"Open existing"}
              </button>
              <MetalButton
                windowFocused={windowFocused}
                className="btn btn-primary btn-sm"
                onClick={() => setShowNew(true)}
              >
                {"+ New project"}
              </MetalButton>
            </>
          )}
          <RadioButton />
          <WindowLayoutButton />
        </span>
      </div>

      {waiting && (
        <p className="welcome-waiting" role="status">
          <span>
            Pick a project and this will be waiting: <q>{waiting}</q>
          </span>
          <button
            type="button"
            className="welcome-forget"
            aria-label="Forget the example"
            title="Forget the example"
            onClick={() => setWaiting(null)}
          >
            <XIcon size={12} weight="bold" aria-hidden="true" />
          </button>
        </p>
      )}
      {!selected ? (
        <div className="picker-list">
          {loading && <ListSkeleton rows={6} />}
          {!loading && (loadError || reconnecting) && (
            <div className="picker-empty" role="status" style={{ color: theme.textMuted }}>
              {reconnecting
                ? reconnectingWords(remoteHost ? shortHost(remoteHost) : "your host")
                : loadError}
            </div>
          )}
          {!loading && !loadError && !reconnecting && projects.length === 0 && (
            <div className="picker-empty">
              <span style={{ color: theme.textMuted }}>No projects yet.</span>
              <span style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={openExisting}
                >
                  {"Open existing"}
                </button>
                <MetalButton
                  windowFocused={windowFocused}
                  className="btn btn-primary btn-sm"
                  onClick={() => setShowNew(true)}
                >
                  {"+ New project"}
                </MetalButton>
              </span>
            </div>
          )}
          {!loading && projects.length > 0 && filteredProjects.length === 0 && (
            <div className="picker-empty" style={{ color: theme.textMuted }}>
              {`No projects match \u201c${query.trim()}\u201d`}
            </div>
          )}
          {!loading && filteredProjects.length > 0 && (
            <div className="picker-reveal">
              {filteredProjects.map((p) => (
                <div key={p.path} className="picker-item-wrap">
                  <button className="picker-item" onClick={() => openProject(p)} title={p.path}>
                    <span className="picker-row">
                      <span className="picker-name">{p.name}</span>
                      <Badge>{p.lastActiveDisplay}</Badge>
                    </span>
                    <span className="picker-sources">
                      {p.sources.map((s) => (
                        <SourceTag key={s} source={s} />
                      ))}
                    </span>
                  </button>
                  <button
                    className="picker-hide"
                    aria-label={`Hide ${p.name}`}
                    title="Hide from this list"
                    onClick={() => hideProject(p)}
                  >
                    {/* The same drawn X as the modal close buttons: a text ×
                        sits low and off-centre in a round button. */}
                    <XIcon size={12} weight="bold" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="picker-list">
          {resumeError && (
            <div className="picker-error" role="alert">
              {resumeError}
            </div>
          )}
          {sessionsLoading && <ListSkeleton rows={4} />}
          {!sessionsLoading && sessions.length === 0 && (
            <div className="picker-empty">
              <span style={{ color: theme.textMuted }}>No previous sessions yet.</span>
              <MetalButton
                windowFocused={windowFocused}
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => choose(selected.path)}
              >
                {"+ New session"}
              </MetalButton>
            </div>
          )}
          {!sessionsLoading && sessions.length > 0 && (
            <div className="picker-reveal">
              {sessions.map((s) => (
                // The wrap carries the desktop's hairline between rows.
                <div key={s.id} className="picker-item-wrap">
                  <button
                    className="picker-item"
                    disabled={busy}
                    onClick={() => chooseSession(selected.path, s)}
                    title={
                      isForeignSession(s)
                        ? `From ${sourceStyle(s.source ?? "").label} — opens as a Kleio session`
                        : undefined
                    }
                  >
                    <span className="picker-row">
                      <span className="picker-name picker-preview">
                        {s.preview || "(no preview)"}
                      </span>
                      <Badge>{s.lastActiveDisplay}</Badge>
                    </span>
                    <span className="picker-meta" style={{ color: theme.textMuted }}>
                      {isForeignSession(s) && (
                        <SourceTag className="picker-source-tag" source={s.source ?? ""} />
                      )}
                      <Badge>{`${s.messageCount} msgs`}</Badge>
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showNew && (
        <NewProjectModal
          projectsRoot={projectsRoot}
          onClose={() => setShowNew(false)}
          onCreated={(cwd) => {
            setShowNew(false);
            chosen(cwd);
          }}
        />
      )}
      {welcome && (
        <Welcome
          section="code"
          // The projects are right behind it.
          onStart={closeWelcome}
          onPick={(words) => {
            closeWelcome();
            setWaiting(words);
          }}
          onClose={closeWelcome}
        />
      )}
      {news && (
        <Welcome
          section="code"
          news={news}
          onStart={() => news.items[0]?.open()}
          onClose={closeNews}
        />
      )}
      {showHostFolders && remoteHost && (
        <HostFoldersModal
          host={remoteHost}
          onClose={() => setShowHostFolders(false)}
          onPick={openHostFolder}
        />
      )}
    </div>
  );
}
