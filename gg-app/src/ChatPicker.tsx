import { useEffect, useRef, useState } from "react";
import { PlayIcon } from "@phosphor-icons/react";
import {
  deleteChat,
  openSessionPath,
  readSessions,
  readSettings,
  selectWorkspace,
  waitForReady,
  type ChatAgentId,
  type RecentSession,
} from "./agent";
import { resolveMotionWorkspace } from "./motion-workspace";
import { readableSessionTitle } from "./session-title";
import { hostWasSilent } from "./transcript-status";
import { Welcome } from "./kleio/welcome/LazyWelcome";
import { useWelcome } from "./kleio/welcomeSeen";
import { sessionNews, useNews } from "./kleio/refined/news";
import {
  peekSession,
  renameSession,
  SESSION_NAME_MAX,
  useHostRenames,
} from "./kleio/refined/roomApi";
import { RoomPage, type RoomNav, type RoomState } from "./kleio/refined/RoomPage";
import type { RoomRow } from "./kleio/refined/rows";
import { useAside } from "./kleio/refined/work/side/aside";
import {
  isSessionLost,
  reconnectingWords,
  useHostLabel,
  useSessionRenewals,
} from "./session-renewal";

interface Props {
  /** `draft` goes in the new session's composer, unsent. */
  onChosen: (cwd: string, draft?: string) => void;
  nav: RoomNav;
  initialAgent?: ChatAgentId;
  /** Which non-coding workspace this picker opens. Defaults to chat. */
  mode?: "chat" | "motion";
  /** A session is open behind the browser: the desktop marks its row. */
  markCurrent?: boolean;
  /** Open a new session at once, with this in its composer. */
  asked?: string | undefined;
}

const COPY = {
  chat: {
    title: "Chat",
    newLabel: "New chat",
    empty: "No previous chats yet.",
    noRoot: "Choose a projects folder in Settings before starting a chat.",
    loadError: "Chats could not be loaded.",
    searchLabel: "Search chats",
    noMatch: "No chats match that search.",
  },
  motion: {
    title: "Motion",
    newLabel: "New video",
    empty: "No videos yet.",
    noRoot: "Choose a projects folder in Settings before starting a video.",
    loadError: "Videos could not be loaded.",
    searchLabel: "Search videos",
    noMatch: "No videos match that search.",
  },
} as const;

/** Session chooser for Chat or Motion, rooted at the configured projects folder. */
export function ChatPicker({
  onChosen,
  nav,
  initialAgent = "general",
  mode = "chat",
  markCurrent = false,
  asked,
}: Props): React.ReactElement {
  const copy = COPY[mode];
  // Beside the work: read again, quietly, when something there has changed.
  const aside = useAside();
  const stamp = aside?.stamp ?? 0;
  const [projectsRoot, setProjectsRoot] = useState("");
  const [sessions, setSessions] = useState<RecentSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  // Why a chat couldn't be deleted or opened.
  const [problem, setProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  // Re-read once the host's restarted engine has this window's session again.
  const renewals = useSessionRenewals();
  const hostLabel = useHostLabel();
  const canRename = useHostRenames(renewals);
  const [again, setAgain] = useState(0);
  // The host restarted: the folder isn't known until the session is back.
  const [reconnecting, setReconnecting] = useState(false);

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
          const said = reason instanceof Error ? reason.message : "";
          setError(said && !hostWasSilent(said) ? said : copy.loadError);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [copy, mode, renewals, again]);

  const seen = useRef(stamp);
  useEffect(() => {
    if (seen.current === stamp || !projectsRoot) return;
    seen.current = stamp;
    let cancelled = false;
    void readSessions(projectsRoot, mode === "motion" ? "motion" : "all")
      .then((recent) => {
        if (!cancelled) setSessions(recent);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mode, projectsRoot, stamp]);

  // Setup opens a first chat itself, so one chat doesn't mean Chats is known.
  const known = sessions.length > (mode === "chat" ? 1 : 0);
  const listed = !loading && !error && !reconnecting;
  const [welcome, closeWelcome, showWelcome] = useWelcome(
    mode,
    listed && !aside && !asked ? known : null,
  );
  const [news, closeNews] = useNews(
    mode,
    listed && !welcome && !aside && !asked
      ? (since) => sessionNews(mode, sessions, since, choose)
      : null,
  );

  function choose(session?: RecentSession, draft?: string): void {
    if (busy || !projectsRoot) return;
    setBusy(true);
    setProblem(null);
    void selectWorkspace(mode, projectsRoot, session?.path, session?.chatAgent ?? initialAgent)
      .then(() => {
        if (draft) onChosen(projectsRoot, draft);
        else onChosen(projectsRoot);
        setBusy(false);
      })
      .catch((reason: unknown) => {
        setBusy(false);
        const why = reason instanceof Error ? reason.message : String(reason);
        setProblem(why || "That could not be opened.");
      });
  }

  const startedAsked = useRef(false);
  useEffect(() => {
    if (!asked || !listed || !projectsRoot || startedAsked.current) return;
    startedAsked.current = true;
    choose(undefined, asked);
  });

  function removeChat(session: RecentSession): void {
    if (deletingPath) return;
    setDeletingPath(session.path);
    setProblem(null);
    void deleteChat(session.path).then((result) => {
      setDeletingPath(null);
      if (result.ok) {
        setSessions((current) => current.filter((item) => item.path !== session.path));
      } else {
        setProblem(result.error);
      }
    });
  }

  async function rename(session: RecentSession, name: string): Promise<string | null> {
    const refused = await renameSession(session.path, name);
    if (refused !== null) return refused;
    // Its own title comes back from the host; a new one is known here.
    if (!name) setAgain((n) => n + 1);
    else
      setSessions((all) =>
        all.map((one) =>
          one.path === session.path ? { ...one, preview: name, named: true } : one,
        ),
      );
    return null;
  }

  const rows = sessions.map((session): RoomRow => {
    const title = readableSessionTitle(session.preview) || "(no preview)";
    const facts = `${session.messageCount} ${session.messageCount === 1 ? "message" : "messages"}`;
    return {
      key: session.conversationId ?? session.id,
      title,
      ...(session.lastActiveMs ? { at: session.lastActiveMs } : {}),
      ago: session.lastActiveDisplay,
      current: currentPath !== null && session.path === currentPath,
      leaving: deletingPath === session.path,
      facts,
      open: () => choose(session),
      ...(mode === "motion" ? { sub: facts, art: <PlayIcon size={17} /> } : {}),
      ...(canRename
        ? {
            last: () => peekSession(session.path),
            rename: {
              value: title,
              max: SESSION_NAME_MAX,
              own: session.named ? "Its own title" : title,
              save: (name) => rename(session, name),
            },
          }
        : {}),
      ...(mode === "chat"
        ? {
            remove: {
              act: "Delete",
              name: `Delete chat: ${title}`,
              ask: { words: "Delete this chat for good?", yes: "Delete it", no: "Keep it" },
              run: () => removeChat(session),
            },
          }
        : {}),
    };
  });

  const state: RoomState = reconnecting
    ? { kind: "words", words: reconnectingWords(hostLabel), tone: "status" }
    : loading
      ? { kind: "loading" }
      : error
        ? {
            kind: "words",
            words: error,
            tone: "alert",
            // Trying again can't choose a folder.
            ...(error === copy.noRoot ? {} : { retry: () => setAgain((n) => n + 1) }),
          }
        : sessions.length === 0
          ? { kind: "empty", words: copy.empty }
          : { kind: "rows" };

  return (
    <>
      <RoomPage
        section={mode}
        name={copy.title}
        nav={nav}
        covered={welcome || news !== null}
        onAbout={showWelcome}
        find={copy.searchLabel}
        query={query}
        onQuery={setQuery}
        make={{
          label: copy.newLabel,
          run: () => choose(undefined, asked),
          disabled: busy || loading || !projectsRoot,
        }}
        problem={problem}
        state={state}
        rows={rows}
        busy={busy}
        {...(mode === "chat" ? { pins: "chat" as const } : {})}
        none={copy.noMatch}
      />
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
    </>
  );
}
