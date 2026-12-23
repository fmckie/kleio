import { useEffect, useRef, useState } from "react";
import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpenIcon, FolderPlusIcon, NotePencilIcon, XIcon } from "@phosphor-icons/react";
import {
  openSessionPath,
  waitForReady,
  readProjects,
  readSessions,
  setProjectHidden,
  selectProject,
  importTranscript,
  getSettings,
  type DiscoveredProject,
  type HostProjectFolder,
  type RecentSession,
} from "./agent";
import { sourceStyle } from "./source-style";
import { readableSessionTitle } from "./session-title";
import { isPhone } from "./platform";
import { withViewTransition } from "./view-transition";
import { Welcome } from "./kleio/welcome/LazyWelcome";
import { useWelcome } from "./kleio/welcomeSeen";
import { listProjects as listKleioProjects, type ProjectSummary } from "./kleio/kleioApi";
import { CodeTree, pinKey, type TreeProps } from "./kleio/refined/CodeTree";
import { Emblem } from "./kleio/refined/Emblem";
import { codeNews, useNews } from "./kleio/refined/news";
import { useProjectSessions } from "./kleio/refined/projectSessions";
import {
  peekSession,
  renameSession,
  SESSION_NAME_MAX,
  useHostRenames,
} from "./kleio/refined/roomApi";
import { RoomPage, type RoomMake, type RoomNav, type RoomState } from "./kleio/refined/RoomPage";
import type { RoomRow } from "./kleio/refined/rows";
import { useAside } from "./kleio/refined/work/side/aside";
import { SideTree } from "./kleio/refined/work/side/SideTree";
import { Sheet, SheetRow } from "./kleio/refined/Sheet";
import { awaySince } from "./kleio/refined/visits";
import { NewProjectModal } from "./NewProjectModal";
import { folderPlace, HostFoldersModal } from "./HostFoldersModal";
import { useKleioRemote } from "./kleio/useKleioRemote";
import {
  isSessionLost,
  reconnectingWords,
  useHostLabel,
  useSessionRenewals,
} from "./session-renewal";

/**
 * Does this row point at another tool's transcript rather than a GG Coder
 * session? Those need an import before they can be opened.
 */
function isForeignSession(session: RecentSession): boolean {
  return session.source === "claude-code" || session.source === "codex";
}

/** "from Kleio and Claude Code", or that nothing has been done in it yet. */
function sourceWords(sources: readonly string[]): string {
  const names = sources.filter((one) => one !== "folder").map((one) => sourceStyle(one).label);
  if (names.length === 0) return "not opened yet";
  const last = names[names.length - 1]!;
  return `from ${names.length === 1 ? last : `${names.slice(0, -1).join(", ")} and ${last}`}`;
}

/** Its folder, with the home folder as ~. */
const placeOf = (project: DiscoveredProject): string => folderPlace(`${project.path}/.`);

const titleOf = (session: RecentSession): string =>
  readableSessionTitle(session.preview) || "(no preview)";

/** What was last done in it: its newest session, and that one's last words. */
async function lastIn(path: string): Promise<string | null> {
  const newest = (await readSessions(path)).reduce<RecentSession | null>(
    (best, one) => (!best || (one.lastActiveMs ?? 0) > (best.lastActiveMs ?? 0) ? one : best),
    null,
  );
  if (!newest) return null;
  const said = isForeignSession(newest) ? null : await peekSession(newest.path);
  return said ? `${titleOf(newest)}. ${said}` : titleOf(newest);
}

interface Props {
  /** Called after the agent has been re-pointed at `cwd` (+ optional session). */
  onChosen: (cwd: string, draft?: string) => void;
  nav: RoomNav;
  /**
   * When set, open straight to this project's session list (used by the "back
   * to sessions" affordance from inside a project). Falls back to the full
   * project list if the path isn't among the discovered projects.
   */
  initialProjectPath?: string | null;
  /** A session is open behind the list: its row says so. */
  markCurrent?: boolean;
  /** A request to wait for the project it will run in. */
  asked?: string | undefined;
}

/**
 * Every known project (Kleio's, Claude Code's and Codex's) and its latest
 * sessions. On the Mac a project opens its own page; on the iPhone its sessions
 * unfold under it. A new session or an existing one re-points this window's
 * agent at that project.
 */
export function ProjectPicker({
  onChosen,
  nav,
  initialProjectPath,
  markCurrent = false,
  asked,
}: Props): React.ReactElement {
  // Beside the work, sessions unfold under their project as they do on the iPhone.
  const aside = useAside();
  const beside = aside !== null;
  const phone = isPhone() || beside;
  const stamp = aside?.stamp ?? 0;
  const [projects, setProjects] = useState<DiscoveredProject[]>([]);
  const [loading, setLoading] = useState(true);
  // The Mac's open project, and the one the iPhone unfolds and brings into view.
  const [selected, setSelected] = useState<DiscoveredProject | null>(null);
  const [here, setHere] = useState<{ path: string; at: number } | null>(null);
  const sessions = useProjectSessions();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [projectsRoot, setProjectsRoot] = useState("");
  const [showMake, setShowMake] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showHostFolders, setShowHostFolders] = useState(false);
  const [query, setQuery] = useState("");
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  // Paired with a Kleio host: projects live on ITS disk, which this Mac's
  // Finder can't see, so "Open a folder" lists the host's folders instead.
  const remoteHost = useKleioRemote().status?.active?.host ?? null;
  const hostLabel = useHostLabel();
  // Why the list couldn't be read (never shown as "No projects yet.").
  const [loadError, setLoadError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  // Read again once the host's restarted engine has this window's session back.
  const renewals = useSessionRenewals();
  const [reconnecting, setReconnecting] = useState(false);
  const canRename = useHostRenames(renewals);

  // Projects from other coding tools are listed too, and don't mean Kleio's Code is known.
  const known = projects.some((p) => p.sources.includes("ggcoder"));
  const listed = !loading && !loadError && !reconnecting;
  const [welcome, closeWelcome, showWelcome] = useWelcome(
    "code",
    listed && !selected && !beside && !asked ? known : null,
  );
  // What Kleio has been doing in its projects, asked only after some time away.
  const [working, setWorking] = useState<readonly ProjectSummary[] | null>(null);
  useEffect(() => {
    if (beside || awaySince("code") === null) return;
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
  }, [beside]);
  const [news, closeNews] = useNews(
    "code",
    !listed || selected || welcome || beside || asked || !working
      ? null
      : (since) => codeNews(projects, working, since, (project) => openProject(project)),
  );
  // A request or a welcome's example, waiting for the project it will run in.
  const [waiting, setWaiting] = useState<string | null>(asked ?? null);
  const chosen = (cwd: string): void => {
    if (waiting) onChosen(cwd, waiting);
    else onChosen(cwd);
    setBusy(false);
  };

  // The window shortcuts (cycle, arrange) work here through App's listener;
  // handling them here as well made one press act twice.

  useEffect(() => {
    if (!markCurrent) return;
    let cancelled = false;
    void openSessionPath().then((path) => {
      if (!cancelled) setCurrentPath(path);
    });
    return () => {
      cancelled = true;
    };
  }, [markCurrent, stamp]);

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

  const { forget, want } = sessions;
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setReconnecting(false);
    forget();
    // The window's sidecar serves project discovery; wait for it before asking.
    void waitForReady()
      .then(() => readProjects())
      .then((p) => {
        if (cancelled) return;
        setProjects(p);
        setLoading(false);
        // Deep-link straight to the current project's sessions when asked
        // (once: a read after a host restart leaves the person where they are).
        if (initialProjectPath && renewals === 0 && again === 0) {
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
  }, [renewals, again]);

  // The project being worked in may have a new session, or a new name for one.
  const seen = useRef({ stamp, path: initialProjectPath });
  const { read } = sessions;
  useEffect(() => {
    const was = seen.current;
    if (was.stamp === stamp && was.path === initialProjectPath) return;
    seen.current = { stamp, path: initialProjectPath };
    if (!initialProjectPath || !listed) return;
    if (projects.some((one) => one.path === initialProjectPath)) {
      read(initialProjectPath);
      return;
    }
    let cancelled = false;
    void readProjects()
      .then((found) => {
        if (!cancelled) setProjects(found);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialProjectPath, listed, projects, read, stamp]);

  // The open project's sessions are read again after the host comes back.
  useEffect(() => {
    if (selected && listed) want([selected.path]);
  });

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
    setProblem(null);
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
      setProblem(`${project.name} could not be hidden.`);
    });
  }

  function openProject(project: DiscoveredProject): void {
    setProblem(null);
    sessions.read(project.path);
    if (phone) setHere({ path: project.path, at: Date.now() });
    else withViewTransition(() => setSelected(project));
  }

  function choose(cwd: string, sessionPath?: string): void {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    // Rust now resolves this command only after the daemon session is ready.
    // A failed resume therefore stays in the picker and shows its real cause.
    void selectProject(cwd, sessionPath)
      .then(() => chosen(cwd))
      .catch((reason: unknown) => {
        const message = reason instanceof Error ? reason.message : String(reason);
        setProblem(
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
    setProblem(null);
    void importTranscript(session.path, cwd)
      .then((result) => {
        if (!result.ok) {
          setProblem(`Could not import that conversation: ${result.error}`);
          setBusy(false);
          return;
        }
        // Re-enter the normal resume path with the freshly written session.
        setBusy(false);
        choose(cwd, result.sessionPath);
      })
      .catch((reason: unknown) => {
        setProblem(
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

  async function rename(
    project: DiscoveredProject,
    session: RecentSession,
    name: string,
  ): Promise<string | null> {
    const refused = await renameSession(session.path, name);
    if (refused !== null) return refused;
    // Its own title comes back from the host; a new one is known here.
    if (name) sessions.change(project.path, { ...session, preview: name, named: true });
    else sessions.read(project.path);
    return null;
  }

  const projectRow = (project: DiscoveredProject): RoomRow => ({
    key: project.path,
    title: project.name,
    ...(project.lastActiveMs ? { at: project.lastActiveMs } : {}),
    ago: project.lastActiveDisplay,
    words: project.path,
    tip: project.path,
    facts: `${placeOf(project)}, ${sourceWords(project.sources)}`,
    ...(phone ? {} : { last: () => lastIn(project.path) }),
    open: () => openProject(project),
    remove: { act: "Hide", name: `Hide ${project.name}`, run: () => hideProject(project) },
  });

  const sessionRow = (project: DiscoveredProject, session: RecentSession): RoomRow => {
    const title = titleOf(session);
    const from = isForeignSession(session) ? sourceStyle(session.source ?? "").label : null;
    const count = `${session.messageCount} ${session.messageCount === 1 ? "message" : "messages"}`;
    return {
      key: pinKey(project.path, session.conversationId ?? session.id),
      title,
      ...(session.lastActiveMs ? { at: session.lastActiveMs } : {}),
      ago: session.lastActiveDisplay,
      current: currentPath !== null && session.path === currentPath,
      facts: from ? `${count}. Opens as a Kleio session` : count,
      ...(from ? { note: { text: from }, tip: `From ${from}, opens as a Kleio session` } : {}),
      open: () => chooseSession(project.path, session),
      ...(canRename && !from
        ? {
            last: () => peekSession(session.path),
            rename: {
              value: title,
              max: SESSION_NAME_MAX,
              own: session.named ? "Its own title" : title,
              save: (name) => rename(project, session, name),
            },
          }
        : {}),
    };
  };

  const inside = selected ? sessions.of(selected.path) : undefined;
  const lost = reconnecting || inside?.state === "lost";
  const state: RoomState = lost
    ? { kind: "words", words: reconnectingWords(hostLabel), tone: "status" }
    : loading
      ? { kind: "loading" }
      : loadError
        ? {
            kind: "words",
            words: loadError,
            tone: "status",
            retry: () => setAgain((n) => n + 1),
          }
        : selected
          ? inside?.state === "failed"
            ? {
                kind: "words",
                words: "Its sessions could not be loaded.",
                tone: "alert",
                retry: () => sessions.read(selected.path),
              }
            : inside?.rows.length
              ? { kind: "rows" }
              : inside?.state === "read"
                ? { kind: "empty", words: "No previous sessions yet." }
                : { kind: "loading", words: "Loading sessions…" }
          : projects.length === 0
            ? { kind: "empty", words: "No projects yet." }
            : { kind: "rows" };

  const newProject: RoomMake = {
    label: "New project",
    run: () => setShowNew(true),
    disabled: busy,
  };
  const folder: RoomMake = { label: "Open a folder", run: openExisting, disabled: busy };
  const make: RoomMake = selected
    ? { label: "New session", run: () => choose(selected.path), disabled: busy }
    : beside
      ? {
          label: "New session",
          run: () => {
            const inIt = initialProjectPath ?? projects[0]?.path;
            if (inIt) choose(inIt);
            else setShowNew(true);
          },
          disabled: busy,
        }
      : phone && state.kind !== "empty"
        ? { label: "New session or project", run: () => setShowMake(true), disabled: busy }
        : newProject;
  const latest = projects[0];

  const tree: TreeProps = {
    projects: projects.map((project) => {
      const mine = sessions.of(project.path);
      return {
        project,
        row: projectRow(project),
        sessions: mine,
        rows: (mine?.rows ?? []).map((session) => sessionRow(project, session)),
        onNew: () => choose(project.path),
        onRetry: () => sessions.read(project.path),
      };
    }),
    query,
    here,
    want,
    busy,
    onAdd: openExisting,
  };

  return (
    <>
      <RoomPage
        section="code"
        name="Code"
        nav={nav}
        covered={welcome || news !== null}
        onAbout={showWelcome}
        find={phone ? "Find a session" : "Search projects"}
        query={query}
        onQuery={setQuery}
        make={make}
        {...(selected ? {} : { also: folder })}
        problem={problem}
        banner={
          waiting && (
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
          )
        }
        state={state}
        rows={
          selected
            ? (inside?.rows ?? []).map((session) => sessionRow(selected, session))
            : projects.map(projectRow)
        }
        busy={busy}
        none={`No projects match “${query.trim()}”`}
        {...(selected
          ? {
              inside: {
                key: selected.path,
                back: "Code",
                leave: () => {
                  setProblem(null);
                  withViewTransition(() => setSelected(null));
                },
                head: (
                  <div className="rf-project">
                    <Emblem path={selected.path} size={30} />
                    <div>
                      <h2>{selected.name}</h2>
                      <p title={selected.path}>{placeOf(selected)}</p>
                    </div>
                  </div>
                ),
              },
            }
          : {})}
        {...(phone
          ? {
              pocket: beside ? (
                <SideTree {...tree} current={initialProjectPath ?? null} />
              ) : (
                <CodeTree {...tree} />
              ),
            }
          : {})}
      />
      {showMake && (
        <Sheet label="New" onClose={() => setShowMake(false)}>
          {(close) => (
            <ul className="rf-sheet-rows">
              {latest && (
                <SheetRow
                  name="New session"
                  why={`In ${latest.name}`}
                  art={<NotePencilIcon size={19} aria-hidden />}
                  onClick={() => {
                    close();
                    choose(latest.path);
                  }}
                />
              )}
              <SheetRow
                name="New project"
                art={<FolderPlusIcon size={19} aria-hidden />}
                onClick={() => {
                  setShowMake(false);
                  setShowNew(true);
                }}
              />
              <SheetRow
                name="Open a folder"
                art={<FolderOpenIcon size={19} aria-hidden />}
                onClick={() => {
                  setShowMake(false);
                  openExisting();
                }}
              />
            </ul>
          )}
        </Sheet>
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
    </>
  );
}
