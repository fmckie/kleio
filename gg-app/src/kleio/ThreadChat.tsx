// Chat onto a host-pinned conversation (an agent's chat). Deliberately NOT a
// GG Chat window: a window owns its sidecar session and disposes it on
// close/switch, which would kill the pinned thread every paired device shares.
// So this view only reads and prompts it — history from `/history`, liveness
// from `/state` (polled; fast while a run is going, so replies started from the
// phone or a schedule show up too), sends via `/prompt` — all through the
// allow-listed, session-scoped `kleio_api` routes. The specialist stands on the
// message box (refined/cast/TalkPerch.tsx). Files the agent links to show as
// cards under its message; a fresh conversation is started from the page
// header (the page remounts this view).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HistoryEntry } from "../agent";
import { isAskUserPrompt, type AskAnswers, type AskUserPrompt } from "../ask-user";
import { oversizedAttachmentsMessage, toWire } from "../attachments";
import { autosizeComposer } from "../composer-autosize";
import { appendDictation } from "../DictateButton";
import { LinkHandlerProvider, Markdown } from "../Markdown";
import { isPhone } from "../platform";
import { toast } from "../toast";
import { useAttachments } from "../useAttachments";
import { useDictation } from "../useDictation";
import { scheduledPrompt } from "./blobFormat";
import { ChatAsk, typedAnswer } from "./ChatAsk";
import { useKeptDraft } from "./draft";
import { FileCards } from "./FileCard";
import { isSitePath } from "./filePaths";
import { useOpenFile } from "./viewerContext";
import {
  fileErrorText,
  fileLinks,
  ownerFilePath,
  siteErrorText,
  type FileOwner,
} from "./kleioFiles";
import { startLiveActivity } from "./liveActivity";
import {
  call,
  KleioApiError,
  errorText,
  threadAnswerAsk,
  threadCancel,
  threadHistory,
  threadPrompt,
  threadState,
  type ThreadSession,
  type ToolActivityEntry,
} from "./kleioApi";
import { TalkBox } from "./refined/cast/TalkBox";
import { TalkModel } from "./refined/cast/TalkModel";
import { TalkHello, TalkPerch, useSpecialist } from "./refined/cast/TalkPerch";
import { runsOf } from "./refined/cast/TalkRan";
import { blocksOf, QuietChecks, RunLine } from "./refined/cast/TalkRuns";
import { TalkNow, TalkSteps } from "./refined/cast/TalkSteps";
import { useFollowLatest } from "./useFollowLatest";
import "./refined/cast/talk.css";

const POLL_RUNNING_MS = 1500;
const POLL_IDLE_MS = 5000;

/** The first question the agent is waiting on, from `/state`'s `pendingAsks`. */
function firstAsk(pending: readonly unknown[] | undefined): AskUserPrompt | null {
  return pending?.find(isAskUserPrompt) ?? null;
}

function UserMessage({ text, images }: { text: string; images?: string[] }): React.ReactElement {
  if (!images?.length) return <div className="user-msg">{text}</div>;
  return (
    <div className="user-msg">
      <div className="rf-talk-pictures">
        {images.map((src, i) => (
          <img key={i} src={src} alt="Attached picture" />
        ))}
      </div>
      <span>{text}</span>
    </div>
  );
}

function AssistantMessage({
  text,
  owner,
}: {
  text: string;
  owner: FileOwner | undefined;
}): React.ReactElement {
  const links = useMemo(() => (owner ? fileLinks(text, owner) : []), [text, owner]);
  return (
    <div className="assistant-text">
      <Markdown>{text}</Markdown>
      {owner && <FileCards owner={owner} links={links} />}
    </div>
  );
}

export function ThreadChat({
  label,
  resolve,
  owner,
  intro,
  onHistory,
  activity,
  onEdit,
}: {
  /** Who you're talking to, e.g. an agent's name. */
  label: string;
  /** GET the pinned session (idempotent on the host). */
  resolve: () => Promise<ThreadSession>;
  /** Whose folder the agent's file links point into. */
  owner?: FileOwner;
  /** Shown while the conversation is empty. */
  intro?: React.ReactNode;
  /** Told each time the conversation changes (e.g. to list the files it links). */
  onHistory?: (history: readonly HistoryEntry[]) => void;
  /**
   * The tool calls of the run in progress, polled while it runs: the newest show
   * under the conversation, and fold into one line once it has replied.
   */
  activity?: () => Promise<ToolActivityEntry[]>;
  /** Opens the specialist's form, where its model is set. */
  onEdit?: () => void;
}): React.ReactElement {
  const [session, setSession] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [running, setRunning] = useState(false);
  /** The run's tool calls so far, and when they were polled (their clock). */
  const [tools, setTools] = useState<{ entries: ToolActivityEntry[]; at: number }>({
    entries: [],
    at: 0,
  });
  /** The question the agent is waiting on you to answer, if any. */
  const [ask, setAsk] = useState<AskUserPrompt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  useKeptDraft(owner?.kind === "blob" ? `specialist ${owner.blobId}` : null, draft, setDraft);
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const alive = useRef(true);
  const files = useAttachments();
  const specialist = useSpecialist(owner, running);
  /** When you sent what it is working on; null for a run started elsewhere. */
  const [sentAt, setSentAt] = useState<number | null>(null);
  const { following, catchUp, follow, handlers: followHandlers } = useFollowLatest(logRef);
  // Dictation (iPhone and Mac): the transcript joins the draft for review before sending.
  const dictation = useDictation({
    onText: (text) => setDraft((prev) => appendDictation(prev, text)),
    onError: (message) => toast(message, "error"),
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const open = useCallback(async (fn: () => Promise<ThreadSession>): Promise<void> => {
    setError(null);
    try {
      const s = await fn();
      if (!alive.current) return;
      setSession(s.sessionId);
      const [h, st] = await Promise.all([threadHistory(s.sessionId), threadState(s.sessionId)]);
      if (!alive.current) return;
      setHistory(h);
      setRunning(Boolean(st.running));
      setAsk(firstAsk(st.pendingAsks));
    } catch (e) {
      if (alive.current) setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    setSession(null);
    setHistory(null);
    follow();
    void open(resolve);
  }, [open, resolve, follow]);

  // Poll: /state every tick; /history while a run is going and once when it ends.
  useEffect(() => {
    if (!session) return;
    let wasRunning = running;
    const tick = async (): Promise<void> => {
      try {
        const st = await threadState(session);
        const now = Boolean(st.running);
        if (now || wasRunning) {
          const h = await threadHistory(session);
          if (alive.current) setHistory(h);
        }
        wasRunning = now;
        if (alive.current) {
          setRunning(now);
          if (!now) setSentAt(null);
          // Same question: keep the object, so its band keeps what you picked.
          const next = firstAsk(st.pendingAsks);
          setAsk((cur) => (cur?.id === next?.id ? cur : next));
        }
      } catch (e) {
        // The host restarted or retired the session: re-resolve the pin.
        if (e instanceof KleioApiError && e.status === 404) void open(resolve);
      }
    };
    const id = window.setInterval(() => void tick(), running ? POLL_RUNNING_MS : POLL_IDLE_MS);
    return () => window.clearInterval(id);
  }, [session, running, open, resolve]);

  // While a run is going, its tool calls; they stay under its reply until the
  // next one. An older host without the route just shows none.
  useEffect(() => {
    if (!running || !activity) return;
    setTools((cur) => (cur.entries.length ? { entries: [], at: 0 } : cur));
    let live = true;
    const poll = async (): Promise<void> => {
      try {
        const entries = await activity();
        if (live) setTools({ entries, at: Date.now() });
      } catch {
        /* keep the last rows; the next poll retries */
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), POLL_RUNNING_MS);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [running, activity]);

  // Each poll replaces the history: only a reader at the newest message is
  // carried along, never one scrolled up to read.
  useEffect(() => {
    catchUp();
  }, [history, running, ask, tools, catchUp]);

  useEffect(() => {
    if (history) onHistory?.(history);
  }, [history, onHistory]);

  async function answerAsk(prompt: AskUserPrompt, answers: AskAnswers): Promise<void> {
    if (!session) return;
    await threadAnswerAsk(session, prompt.id, "answer", answers);
    setAsk((cur) => (cur?.id === prompt.id ? null : cur));
  }

  // Grow the composer with its text, exactly as the Code chat's does.
  useLayoutEffect(() => {
    autosizeComposer(inputRef.current, logRef.current, following());
  }, [draft, following]);

  // A click on a link to one of the agent's files opens it: in the file
  // viewer when Kleio draws its kind, as a site for a web page, else in its app.
  const openAt = useOpenFile();
  const handleLink = useCallback(
    (href: string): boolean => {
      const path = owner ? ownerFilePath(href, owner) : null;
      if (!owner || !path) return false;
      openAt(owner, path).catch((e: unknown) => {
        if (alive.current) setError(isSitePath(path) ? siteErrorText(e) : fileErrorText(e));
      });
      return true;
    },
    [owner, openAt],
  );

  async function send(words = draft): Promise<void> {
    const text = words.trim();
    const attached = files.attachments;
    if ((!text && attached.length === 0) || !session || busy || files.attachmentsLoading) return;
    // A question is waiting: what's typed answers it (the agent's turn is
    // blocked on it), rather than going in as a new message.
    const typed = ask && attached.length === 0 ? typedAnswer(ask, text) : null;
    if (ask && typed) {
      setBusy(true);
      setError(null);
      setDraft("");
      try {
        await answerAsk(ask, typed);
      } catch (e) {
        setError(errorText(e));
        setDraft(text);
      } finally {
        setBusy(false);
      }
      return;
    }
    const tooBig = oversizedAttachmentsMessage(attached);
    if (tooBig) {
      setError(tooBig);
      return;
    }
    setBusy(true);
    setError(null);
    setDraft("");
    files.clearAttachments();
    // Sending means following the reply, wherever the reader had scrolled.
    follow();
    const images = attached.flatMap((a) => (a.previewUrl ? [a.previewUrl] : []));
    // The host's own copy replaces this one at the next read.
    const shown = text || attached.map((a) => a.name).join(", ");
    setHistory((h) => [...(h ?? []), { role: "user", text: shown, images }]);
    try {
      if (attached.length === 0) await threadPrompt(session, text);
      else await call("POST", "/prompt", { text, attachments: attached.map(toWire) }, session);
      if (!running) setSentAt(Date.now());
      setRunning(true);
      void startLiveActivity("specialist", label, { sessionId: session });
    } catch (e) {
      setError(errorText(e));
      setDraft(text);
      files.setAttachments(attached);
      setHistory((h) => (h ?? []).slice(0, -1));
    } finally {
      setBusy(false);
    }
  }

  const visible = (history ?? []).filter((m) => m.text.trim() || m.images?.length || m.compacted);
  const { blob } = specialist;
  const runs = runsOf(visible, specialist.runs);
  const lastAsked = visible.reduce((at, m, i) => (m.role === "user" && !m.compacted ? i : at), -1);
  const phone = isPhone();
  const model = blob && <TalkModel blob={blob} {...(onEdit ? { onEdit } : {})} />;
  const empty = history !== null && visible.length === 0 && !running && !ask;
  const typing = Boolean(draft.trim());
  const canSend =
    Boolean(session) &&
    !busy &&
    !files.attachmentsLoading &&
    (typing || files.attachments.length > 0);
  const steps = running ? tools.entries : tools.entries.filter((e) => e.status !== "running");
  // Whose clock: the host's, for a run this view didn't start.
  const began = running ? (sentAt ?? Date.parse(steps[0]?.startedAt ?? "")) : NaN;
  const last = visible[visible.length - 1];

  return (
    <div className="rf-talk">
      <div
        ref={logRef}
        className="kleio-transcript"
        role="log"
        aria-live="polite"
        aria-label={`Conversation with ${label}`}
        tabIndex={0}
        {...followHandlers}
      >
        <LinkHandlerProvider value={owner ? handleLink : null}>
          <div className="rf-talk-column">
            {history === null && !error && <p className="rf-talk-hint">Opening…</p>}
            {empty &&
              (blob ? (
                <TalkHello
                  blob={blob}
                  busy={busy || specialist.busy}
                  onRun={specialist.press}
                  onSay={(words) => void send(words)}
                />
              ) : (
                (intro ?? (
                  <p className="rf-talk-hint">
                    Say hello. This conversation is shared with your phone.
                  </p>
                ))
              ))}
            {blocksOf(visible, runs).map(({ at: i, quiet }) => {
              if (quiet)
                return (
                  <QuietChecks
                    key={`quiet-${i}`}
                    checks={quiet}
                    read={(m) => <AssistantMessage text={m.text} owner={owner} />}
                  />
                );
              const m = visible[i];
              if (!m) return null;
              if (m.compacted)
                return (
                  <p key={i} className="rf-talk-note">
                    Earlier messages were summarised.
                  </p>
                );
              const asked = m.role === "user" ? scheduledPrompt(m.text) : null;
              if (asked) {
                const run = runs.get(i);
                const now = running && i === lastAsked && !run?.endedAt;
                return <RunLine key={i} asked={asked} run={run} now={now} />;
              }
              if (m.role === "user") return <UserMessage key={i} text={m.text} images={m.images} />;
              return (
                <div key={i}>
                  <AssistantMessage text={m.text} owner={owner} />
                  {!running && m === last && (
                    <TalkSteps
                      entries={steps}
                      nowMs={tools.at}
                      live={false}
                      label={`What ${label} did`}
                    />
                  )}
                </div>
              );
            })}
            {running && (
              <TalkNow entries={steps} nowMs={tools.at} label={`What ${label} is doing`} />
            )}
            {ask && (
              <ChatAsk
                key={ask.id}
                prompt={ask}
                onSend={(answers) => answerAsk(ask, answers)}
                onTypeInstead={(seed) => {
                  if (seed) setDraft((d) => d + seed);
                  inputRef.current?.focus();
                }}
              />
            )}
          </div>
        </LinkHandlerProvider>
      </div>

      <form
        className="kleio-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {error && (
          <p className="rf-talk-error" role="alert">
            {error}
          </p>
        )}
        <TalkPerch
          label={label}
          specialist={specialist}
          running={running}
          asking={ask !== null}
          typing={typing}
          since={Number.isFinite(began) ? began : null}
          hello={empty}
          stuck={error !== null && !session}
        />
        <TalkBox
          label={label}
          inputRef={inputRef}
          draft={draft}
          onDraft={setDraft}
          files={files}
          dictation={dictation}
          ready={Boolean(session)}
          running={running}
          canSend={canSend}
          model={phone ? null : model}
          onSend={() => void send()}
          onStop={() => void threadCancel(session ?? "").catch(() => undefined)}
        />
        {phone && model}
      </form>
    </div>
  );
}
