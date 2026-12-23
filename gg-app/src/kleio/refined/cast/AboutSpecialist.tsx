// The right side of a specialist's chat: what it ran, the files it made, and how it is set up.

import { useCallback, useEffect, useRef, useState } from "react";
import { GlobeIcon, PlayIcon } from "@phosphor-icons/react";
import { Modal } from "../../../Modal";
import { useAssetOpen, type Asset } from "../../AssetsPanel";
import { FLASH_MS, ScheduleForm } from "../../BlobSchedules";
import { describeSchedule, formatWhen, plainSummary, ranLate } from "../../blobFormat";
import { castOffer } from "../../castLayout";
import { ClampText } from "../../ClampText";
import { KindIcon } from "../../FileCard";
import { shortHost } from "../../host-name";
import {
  addSchedule,
  deleteSchedule,
  errorText,
  listModels,
  listRuns,
  runScheduleNow,
  updateSchedule,
  type Blob,
  type ModelList,
  type Run,
  type Schedule,
} from "../../kleioApi";
import { ownerKey } from "../../kleioFiles";
import { useKleioRemote } from "../../useKleioRemote";
import { Ring } from "../work/bits";
import { AddLine, Ask, OpenRow, Trouble, Two } from "../work/project/view";
import { modelWords } from "./TalkModel";
import { useTabError } from "./useTabError";
import { TalkRan } from "./TalkRan";
import "./about.css";

const RUNS_REFRESH_MS = 10_000;
/** About what fits on one line here. Anything longer opens to be read in full. */
const ONE_LINE = 40;

type Refresh = () => Promise<void>;

/** Makes a change, then reads everything again even if it was refused: half of it may have been
 *  made. Answers why it was refused, or null. */
async function attempt(work: () => Promise<unknown>, refresh: Refresh): Promise<string | null> {
  let why: string | null = null;
  try {
    await work();
  } catch (e) {
    why = errorText(e);
  }
  try {
    await refresh();
  } catch (e) {
    why ??= errorText(e);
  }
  return why;
}

function useAttempt(refresh: Refresh): {
  busy: boolean;
  refused: string | null;
  run: (work: () => Promise<unknown>) => Promise<boolean>;
} {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  return {
    busy,
    refused,
    run: async (work) => {
      setBusy(true);
      setRefused(null);
      const why = await attempt(work, refresh);
      setRefused(why);
      setBusy(false);
      return why === null;
    },
  };
}

// ── Runs ──

export function useRuns(blobId: string): {
  runs: readonly Run[] | null;
  error: string | null;
  reload: () => Promise<void>;
} {
  const [read, setRead] = useState<{ blobId: string; runs: Run[] | null; error: string | null }>({
    blobId,
    runs: null,
    error: null,
  });
  // A slow answer must not replace a newer one, or land on another specialist.
  const asked = useRef({ blobId, turn: 0, shown: 0 });
  const reload = useCallback(async () => {
    const turn = ++asked.current.turn;
    const put = (next: { runs: Run[] } | { error: string }): void => {
      if (asked.current.blobId !== blobId || turn < asked.current.shown) return;
      asked.current.shown = turn;
      setRead((was) => ({
        blobId,
        runs: was.blobId === blobId ? was.runs : null,
        error: null,
        ...next,
      }));
    };
    try {
      put({ runs: await listRuns(blobId) });
    } catch (e) {
      put({ error: errorText(e) });
    }
  }, [blobId]);
  useEffect(() => {
    asked.current.blobId = blobId;
    void reload();
    const id = window.setInterval(() => void reload(), RUNS_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [blobId, reload]);
  const mine = read.blobId === blobId;
  return { runs: mine ? read.runs : null, error: mine ? read.error : null, reload };
}

const ENDED: Record<Run["outcome"], string> = { ok: "", error: "Failed", skipped: "Skipped" };

function RunLine({ run }: { run: Run }): React.ReactElement {
  const running = !run.endedAt;
  const said = running ? "" : plainSummary(run.summary ?? "");
  const why = running ? "" : (run.error ?? "").trim();
  const nothing = run.quiet
    ? "Nothing to report"
    : run.outcome === "ok"
      ? "Done"
      : "No reason given";
  const name = running ? "Running" : said || why || nothing;
  const tone = !running && run.outcome === "error" ? "is-you" : "";
  const more = [run.label, running ? "" : ENDED[run.outcome]].filter(Boolean);
  const front = (
    <>
      {running && <Ring />}
      <Two
        name={name}
        under={
          <>
            <TalkRan at={run.startedAt} />
            {more.map((words) => ` · ${words}`)}
          </>
        }
      />
    </>
  );
  if (name.length <= ONE_LINE && !(said && why))
    return <li className={`rf-item${tone && ` ${tone}`}`}>{front}</li>;
  const full = [...(said ? (run.summary ?? "").split(/\n+/).map(plainSummary) : []), why];
  return (
    <OpenRow className={tone} front={front}>
      <div className="rf-about-more">
        {full.filter(Boolean).map((words, i) => (
          <p key={i}>{words}</p>
        ))}
      </div>
    </OpenRow>
  );
}

function RunNow({ blob, refresh }: { blob: Blob; refresh: Refresh }): React.ReactElement {
  const { busy, refused, run } = useAttempt(refresh);
  const offer = castOffer(blob);
  return (
    <>
      {refused && <Trouble words={refused} />}
      {offer?.kind === "run" && (
        <button
          type="button"
          className="rf-text rf-add"
          title={offer.schedule.label}
          disabled={busy}
          onClick={() => void run(() => runScheduleNow(blob.id, offer.schedule.id))}
        >
          <PlayIcon size={14} aria-hidden="true" />
          Run it now
        </button>
      )}
    </>
  );
}

export function RunsView({
  blob,
  runs,
  error,
  reload,
  onChanged,
}: {
  blob: Blob;
  runs: readonly Run[] | null;
  error: string | null;
  reload: () => Promise<void>;
  onChanged: () => Promise<void>;
}): React.ReactElement {
  const newest = [...(runs ?? [])].sort(
    (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
  );
  return (
    <>
      {error && <Trouble words={error} again={() => void reload()} />}
      {newest.length > 0 ? (
        <ul className="rf-items" aria-label="Runs, newest first">
          {newest.map((run) => (
            <RunLine key={run.id} run={run} />
          ))}
        </ul>
      ) : runs ? (
        <p className="rf-none">
          {blob.schedules.length > 0
            ? "Nothing yet. Each run is kept here."
            : "Nothing yet. What you ask for is kept in the chat."}
        </p>
      ) : (
        !error && <p className="rf-none">Loading</p>
      )}
      <RunNow
        key={blob.id}
        blob={blob}
        refresh={async () => {
          await onChanged();
          await reload();
        }}
      />
    </>
  );
}

// ── Files ──

function FileLine({
  asset,
  onTry,
  onError,
}: {
  asset: Asset;
  onTry: () => void;
  onError: (words: string) => void;
}): React.ReactElement {
  const { opening, open, site, name, kind } = useAssetOpen(asset, onError);
  return (
    <li>
      <button
        type="button"
        className="rf-item"
        title={asset.path}
        aria-label={`Open ${asset.label}`}
        disabled={opening}
        onClick={() => {
          onTry();
          void open();
        }}
      >
        {site ? <GlobeIcon size={18} aria-hidden="true" /> : <KindIcon name={name} size={18} />}
        <Two name={asset.label} under={opening ? "Opening…" : kind} />
      </button>
    </li>
  );
}

export function SpecialistFiles({
  assets,
  name,
  onError,
}: {
  assets: readonly Asset[];
  name: string;
  onError: (words: string) => void;
}): React.ReactElement {
  const { failed, clear, say } = useTabError(onError);
  if (!assets.length)
    return <p className="rf-none">{`Nothing yet. Anything ${name} makes is kept here.`}</p>;
  return (
    <>
      {failed && (
        <p className="kleio-error" role="alert">
          {failed}
        </p>
      )}
      <ul className="rf-items" aria-label="Files, newest first">
        {assets.map((a) => (
          <FileLine
            key={`${ownerKey(a.owner)}\u0000${a.path}`}
            asset={a}
            onTry={clear}
            onError={say}
          />
        ))}
      </ul>
    </>
  );
}

// ── Setup ──

function ScheduleLine({
  blob,
  schedule: s,
  hostLabel,
  refresh,
  onEdit,
}: {
  blob: Blob;
  schedule: Schedule;
  hostLabel: string;
  refresh: Refresh;
  onEdit: () => void;
}): React.ReactElement {
  const { busy, refused, run } = useAttempt(refresh);
  const [asking, setAsking] = useState(false);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (!started) return;
    const id = window.setTimeout(() => setStarted(false), FLASH_MS);
    return () => window.clearTimeout(id);
  }, [started]);
  const late = ranLate(s.lastRun, s.timezone, hostLabel);
  const next = s.enabled ? (s.nextRunAt ? ` · next ${formatWhen(s.nextRunAt)}` : "") : " · off";
  return (
    <OpenRow
      front={
        <span className="rf-item-two">
          <span className="rf-item-name">{s.label}</span>
          <span className="rf-item-under">{`${describeSchedule(s)}${next}`}</span>
          {s.source === "auto" && <span className="rf-item-under">Read from the job</span>}
          {late && <span className="rf-item-under">{late}</span>}
        </span>
      }
    >
      <p className="rf-about-words">{s.prompt}</p>
      <button
        type="button"
        role="switch"
        className="rf-text rf-about-switch"
        aria-checked={s.enabled}
        aria-label={`${s.label} turned on`}
        disabled={busy}
        onClick={() => void run(() => updateSchedule(blob.id, s.id, { enabled: !s.enabled }))}
      >
        <span className="rf-mini" aria-hidden="true" />
        Turned on
      </button>
      {refused && <Trouble words={refused} />}
      {started && <p role="status">Started. The result will show in Runs.</p>}
      {asking ? (
        <Ask
          question={{
            words: `Delete ${s.label}? ${blob.name} stops running at this time. You can add it again later.`,
            yes: "Delete",
            run: () => attempt(() => deleteSchedule(blob.id, s.id), refresh),
          }}
          no="Keep"
          onDone={() => setAsking(false)}
        />
      ) : (
        <div className="rf-acts">
          <button
            type="button"
            className="rf-text"
            disabled={busy}
            onClick={() => void run(() => runScheduleNow(blob.id, s.id)).then(setStarted)}
          >
            Run now
          </button>
          <button type="button" className="rf-text" onClick={onEdit}>
            Edit
          </button>
          <button
            type="button"
            className="rf-text"
            aria-label={`Delete ${s.label}`}
            onClick={() => setAsking(true)}
          >
            Delete
          </button>
        </div>
      )}
    </OpenRow>
  );
}

function Times({
  blob,
  refresh,
  onChanged,
}: {
  blob: Blob;
  refresh: Refresh;
  onChanged: () => Promise<void>;
}): React.ReactElement {
  const [editing, setEditing] = useState<Schedule | "new" | null>(null);
  const host = useKleioRemote().status?.active?.host;
  const hostLabel = host ? shortHost(host) : "your host";
  return (
    <>
      {blob.schedules.length > 0 ? (
        <ul className="rf-items">
          {blob.schedules.map((s) => (
            <ScheduleLine
              key={s.id}
              blob={blob}
              schedule={s}
              hostLabel={hostLabel}
              refresh={refresh}
              onEdit={() => setEditing(s)}
            />
          ))}
        </ul>
      ) : (
        "Only when you ask"
      )}
      <div>
        <AddLine onClick={() => setEditing("new")}>Add a time</AddLine>
      </div>
      {editing && (
        <Modal
          title={editing === "new" ? "Add a time" : "Edit this time"}
          onClose={() => setEditing(null)}
        >
          <ScheduleForm
            {...(editing === "new" ? {} : { schedule: editing })}
            onCancel={() => setEditing(null)}
            onSave={async (input) => {
              await (editing === "new"
                ? addSchedule(blob.id, input)
                : updateSchedule(blob.id, editing.id, input));
              setEditing(null);
              await onChanged();
            }}
          />
        </Modal>
      )}
    </>
  );
}

function useModels(): ModelList | null {
  const [list, setList] = useState<ModelList | null>(null);
  useEffect(() => {
    let live = true;
    listModels().then(
      (l) => live && setList(l),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return list;
}

export function SpecialistSetup({
  blob,
  onChanged,
  reload,
  onEdit,
  onDelete,
  asking,
  onAsking,
}: {
  blob: Blob;
  onChanged: () => Promise<void>;
  reload: () => Promise<void>;
  onEdit: () => void;
  /** Its answer, if any, is why it was refused. */
  onDelete: () => Promise<string | null>;
  asking: boolean;
  onAsking: (asking: boolean) => void;
}): React.ReactElement {
  const refresh = async (): Promise<void> => {
    await onChanged();
    await reload();
  };
  const { busy, refused, run } = useAttempt(refresh);
  const model = modelWords(blob, useModels());
  const on = blob.schedules.some((s) => s.enabled);
  async function turnAll(enabled: boolean): Promise<void> {
    for (const s of blob.schedules)
      if (s.enabled !== enabled) await updateSchedule(blob.id, s.id, { enabled });
  }
  return (
    <>
      <dl className="rf-facts">
        <div>
          <dt>Job</dt>
          <dd>
            <ClampText className="rf-about-words">{blob.job}</ClampText>
          </dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>
            <Times key={blob.id} blob={blob} refresh={refresh} onChanged={onChanged} />
          </dd>
        </div>
        {blob.onlyWhenItMatters !== undefined && (
          <div>
            <dt>Tells you</dt>
            <dd>{blob.onlyWhenItMatters ? "Only when it matters" : "After every run"}</dd>
          </div>
        )}
        {model && (
          <div>
            <dt>Thinks with</dt>
            <dd>{model}</dd>
          </div>
        )}
      </dl>
      {refused && <Trouble words={refused} />}
      {asking ? (
        <Ask
          question={{
            words: `Delete ${blob.name}? Its schedules and run history go too. This can't be undone.`,
            yes: "Delete",
            run: onDelete,
          }}
          no="Keep"
          onDone={() => onAsking(false)}
        />
      ) : (
        <div className="rf-acts">
          <button type="button" className="rf-quiet" onClick={onEdit}>
            Edit
          </button>
          {blob.schedules.length > 0 && (
            <button
              type="button"
              className="rf-quiet"
              disabled={busy}
              onClick={() => void run(() => turnAll(!on))}
            >
              {on ? "Pause" : "Resume"}
            </button>
          )}
          <button type="button" className="rf-text" onClick={() => onAsking(true)}>
            Delete
          </button>
        </div>
      )}
    </>
  );
}
