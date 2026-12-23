// The specialist standing on its chat's message box, with how it is and what you can press.

import { useCallback, useEffect, useState } from "react";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { formatDuration } from "../../../SubAgentFeed";
import { formatWhen, nextRun } from "../../blobFormat";
import { lookOf } from "../../blobLook";
import { castOffer } from "../../castLayout";
import { ClampText } from "../../ClampText";
import {
  errorText,
  getBlob,
  listRuns,
  runScheduleNow,
  updateSchedule,
  type Blob,
  type Run,
} from "../../kleioApi";
import type { FileOwner } from "../../kleioFiles";
import { useKleioRemote } from "../../useKleioRemote";
import { AppSignIn } from "./AppSignIn";
import { God } from "./God";

const POLL_MS = 10_000;

export interface Specialist {
  /** Null until the host has said, or when the chat isn't a specialist's own. */
  blob: Blob | null;
  /** Its runs as the host lists them; empty until it has said. */
  runs: readonly Run[];
  busy: boolean;
  error: string | null;
  /** Runs its next schedule now, or turns its schedules back on. */
  press: () => void;
}

/** Who the chat is with, read again when a run starts or ends. */
export function useSpecialist(owner: FileOwner | undefined, running: boolean): Specialist {
  const id = owner?.kind === "blob" ? owner.blobId : null;
  const [blob, setBlob] = useState<Blob | null>(null);
  const [runs, setRuns] = useState<readonly Run[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async (): Promise<void> => {
    if (!id) return;
    try {
      setBlob(await getBlob(id));
    } catch {
      /* keep the last one; the next read retries */
    }
  }, [id]);

  useEffect(() => {
    void read();
    const timer = window.setInterval(() => void read(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [read, running]);

  useEffect(() => {
    if (!id) return;
    let live = true;
    listRuns(id).then(
      (all) => live && setRuns(all),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id, running]);

  const current = blob?.id === id ? blob : null;
  const press = (): void => {
    const offer = current && castOffer(current);
    if (!current || !offer || busy) return;
    setBusy(true);
    setError(null);
    const asked: Promise<unknown> =
      offer.kind === "run"
        ? runScheduleNow(current.id, offer.schedule.id)
        : Promise.all(
            offer.schedules.map((s) => updateSchedule(current.id, s.id, { enabled: true })),
          );
    asked
      .then(read)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  return { blob: current, runs, busy, error, press };
}

function Elapsed({ since }: { since: number }): React.ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="rf-talk-time" aria-hidden="true">
      {formatDuration(Math.max(0, now - since))}
    </span>
  );
}

/** How it is, in a few words. */
function stateOf(blob: Blob | null, typing: boolean): { words: string; you?: boolean } {
  if (typing) return { words: "Listening" };
  if (!blob) return { words: "" };
  if (blob.lastRun?.endedAt && blob.lastRun.outcome === "error")
    return {
      words: blob.lastRun.error ? `Last run failed: ${blob.lastRun.error}` : "Last run failed",
      you: true,
    };
  const next = nextRun(blob.schedules);
  if (next) return { words: `Next run ${formatWhen(next)}` };
  return { words: blob.schedules.length > 0 ? "Paused" : "Ready when you are" };
}

function PerchSignIn({ slug, name }: { slug: string; name: string }): React.ReactElement {
  const admin = useKleioRemote().status?.active?.admin ?? false;
  return <AppSignIn slug={slug} name={name} admin={admin} />;
}

export function TalkPerch({
  label,
  specialist: { blob, busy, error, press },
  running,
  asking,
  typing,
  since,
  hello,
  stuck = false,
}: {
  label: string;
  specialist: Specialist;
  running: boolean;
  /** It has a question open. */
  asking: boolean;
  typing: boolean;
  /** When the run in progress began, once known. */
  since: number | null;
  /** It stands in the middle of the page instead. */
  hello: boolean;
  /** Its chat wouldn't open: why is said beside it. */
  stuck?: boolean;
}): React.ReactElement {
  // The host says this only once Composio has confirmed that nobody is signed in to it.
  const app = !running && !asking && blob?.waiting?.kind === "app" ? blob.waiting : null;
  const offer = blob && !running && !typing && !app ? castOffer(blob) : null;
  const paused = offer?.kind === "resume";
  const state = asking
    ? { words: "Waiting for your answer", you: true }
    : running
      ? { words: "Working" }
      : stuck
        ? { words: "Can’t answer yet" }
        : stateOf(blob, typing);
  return (
    <div className={`rf-talk-perch${hello ? " is-hello" : ""}`}>
      {blob && !hello && (
        <God
          look={lookOf(blob)}
          size={68}
          working={running && !asking}
          waiting={state.you || app !== null}
          resting={paused || stuck}
        />
      )}
      {app ? (
        <PerchSignIn key={app.toolkit} slug={app.toolkit} name={app.name} />
      ) : (
        <p
          className={`rf-talk-state${state.you ? " is-you" : ""}`}
          role="status"
          title={state.words}
        >
          {running && !asking ? (
            <span className="rf-talk-working" aria-label={`${label} is replying`}>
              {state.words}
            </span>
          ) : (
            <span>{state.words}</span>
          )}
          {running && !asking && since !== null && <Elapsed since={since} />}
        </p>
      )}
      {error && (
        <p className="rf-talk-error" role="alert">
          {error}
        </p>
      )}
      {offer && (
        <button
          type="button"
          className="rf-quiet"
          disabled={busy}
          title={offer.kind === "run" ? `Run “${offer.schedule.label}” now` : undefined}
          onClick={press}
        >
          {offer.kind === "run"
            ? busy
              ? "Starting…"
              : "Run now"
            : busy
              ? "Turning on…"
              : "Resume"}
        </button>
      )}
    </div>
  );
}

const TRIES = ["What can you do for me?", "What have you done so far?"];

/** Nothing said yet: it stands in the middle and says who it is. */
export function TalkHello({
  blob,
  busy,
  onRun,
  onSay,
}: {
  blob: Blob;
  busy: boolean;
  onRun: () => void;
  onSay: (words: string) => void;
}): React.ReactElement {
  const canRun = castOffer(blob)?.kind === "run";
  const row = (words: string, press: () => void): React.ReactElement => (
    <li key={words}>
      <button type="button" className="rf-talk-try" disabled={busy} onClick={press}>
        <span>{words}</span>
        <ArrowRightIcon size={16} aria-hidden="true" />
      </button>
    </li>
  );
  return (
    <div className="rf-talk-hello">
      <God look={lookOf(blob)} size={136} />
      <h2>I’m {blob.name}.</h2>
      <ClampText key={blob.id} className="rf-talk-job">
        {blob.job}
      </ClampText>
      <ul>
        {canRun && row("Do a run now", onRun)}
        {TRIES.map((words) => row(words, () => onSay(words)))}
      </ul>
      <p className="rf-talk-hint">This chat is shared with your phone.</p>
    </div>
  );
}
