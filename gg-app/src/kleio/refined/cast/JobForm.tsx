// Make or edit a specialist: you say the job in plain words, and its name, look,
// timing and when it speaks up are read from them (readJob.ts) until you set
// your own. An existing one's schedules are edited in place (CastSchedules).

import { useEffect, useId, useState } from "react";
import { CheckIcon, ShuffleIcon } from "@phosphor-icons/react";
import { ConfirmModal } from "../../../ConfirmModal";
import { isPhone } from "../../../platform";
import { describeSchedule, formatWhen, nextRun, systemTimezone } from "../../blobFormat";
import {
  JOB_COUNT_FROM,
  JOB_EXAMPLES,
  JOB_MAX,
  NAME_MAX,
  whereItRunsShort,
  type BlobFormProps,
} from "../../BlobForm";
import { FACE_LABEL, SHAPE_LABEL, freshLook, lookOf, type BlobLook } from "../../blobLook";
import { DAY_NAMES, DAY_ORDER, INTERVALS, KINDS, useScheduleDraft } from "../../BlobSchedules";
import { CastSchedules } from "../../CastSchedules";
import { DAY_FULL } from "../../castLayout";
import { connectionState } from "../../connectionState";
import {
  BLOB_COLORS,
  addSchedule,
  createBlob,
  deleteBlob,
  errorText,
  listModels,
  updateBlob,
  type Blob,
  type BlobSaved,
  type BlobThinking,
  type ModelList,
  type ScheduleInput,
} from "../../kleioApi";
import { LookRows } from "../../LookPicker";
import { useConnectedApps } from "../../useConnectedApps";
import { Fold } from "../Fold";
import { God } from "./God";
import { GroupHall } from "./GroupHall";
import { Echo } from "./Echo";
import { firstRun, free, readJob, type HeardWhen, type JobReading } from "./readJob";
import { FormHead } from "./TeamHead";
import "../refined.css";
import "./job-form.css";

/** Hosts from before agent looks accept only the original six colours. */
const ORIGINAL_COLORS = BLOB_COLORS.slice(0, 6);
const PROMPT_MAX = 4000;
const THINKING: Record<BlobThinking, string> = {
  off: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Very high",
  max: "Max",
  ultra: "Ultra",
};
const FROM_WORDS = "from your words";

type WhenFrom = "job" | "own" | "ask";

const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
const listed = (all: readonly string[]): string =>
  all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : (all[0] ?? "");
const planOf = (when: HeardWhen): string =>
  describeSchedule({ ...when, timezone: systemTimezone() });

function Row({
  label,
  value,
  from,
  needsYou = false,
  children,
}: {
  label: string;
  value: React.ReactNode;
  from?: string | false;
  needsYou?: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="rf-job-line">
      <Fold
        className="rf-job-row"
        label={
          <>
            <span className="rf-job-key">{label}</span>
            <span className="rf-job-value">{value}</span>
            {from && <span className={`rf-job-from${needsYou ? " is-you" : ""}`}>{from}</span>}
          </>
        }
      >
        <div className="rf-job-in">{children}</div>
      </Fold>
    </div>
  );
}

function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}): React.ReactElement {
  return (
    <div className="rf-job-opts" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** The host's models by name, each with where it runs. */
function ModelRows({
  list,
  value,
  onChange,
}: {
  list: ModelList;
  value: string;
  onChange: (value: string) => void;
}): React.ReactElement {
  const standard = list.models.find((m) => m.id === list.defaultBlobModel);
  const row = (id: string, label: string, where: string): React.ReactElement => (
    <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>
      <span>{label}</span>
      <span>{where}</span>
      <CheckIcon size={14} aria-hidden="true" />
    </button>
  );
  return (
    <div className="rf-job-models" role="group" aria-label="Model">
      {(standard || list.models.length === 0) &&
        row("", "Kleio picks", standard ? `now ${standard.label}` : "the host’s default")}
      {list.models.map((m) => row(m.id, m.label, whereItRunsShort(m)))}
    </div>
  );
}

/** Which apps every specialist can use, and a sign-in for one this job needs. */
function AppsRow({
  heard,
  waiting,
}: {
  heard: JobReading["apps"];
  waiting: Blob["waiting"];
}): React.ReactElement {
  const apps = useConnectedApps();
  const stateOf = (slug: string): ReturnType<typeof connectionState> | null => {
    const states = apps.connections
      .filter((c) => c.toolkit.toLowerCase() === slug)
      .map((c) => connectionState(c.status));
    return states.includes("connected") ? "connected" : (states[0] ?? null);
  };
  const connected = [
    ...new Set(
      apps.connections.filter((c) => connectionState(c.status) === "connected").map((c) => c.name),
    ),
  ];
  const wanted = new Map(heard.map((a) => [a.slug, a.name]));
  if (waiting?.kind === "app") wanted.set(waiting.toolkit.toLowerCase(), waiting.name);
  for (const c of apps.connections)
    if (["expired", "failed"].includes(connectionState(c.status)))
      wanted.set(c.toolkit.toLowerCase(), c.name);
  const missing = apps.configured
    ? [...wanted].filter(([slug]) => stateOf(slug) !== "connected" && !apps.noSignIn.has(slug))
    : [];
  return (
    <Row
      label="Can use"
      value={connected.length ? listed(connected) : "The web and your files"}
      from={missing.length > 0 && `${missing[0]?.[1]} needs signing in`}
      needsYou
    >
      {missing.map(([slug, name]) => (
        <div key={slug} className="rf-job-app">
          <span>{name}</span>
          <span className="rf-job-from">
            {stateOf(slug) === "pending" ? "Finish signing in in your browser" : "Not signed in"}
          </span>
          <button
            type="button"
            className="rf-text"
            disabled={apps.pending !== null}
            aria-label={`Sign in to ${name}`}
            onClick={() => void apps.connect(slug)}
          >
            {apps.pending === slug ? "Opening…" : "Sign in"}
          </button>
          {apps.connectError?.target === slug && (
            <p className="rf-job-error" role="alert">
              {apps.connectError.text}
            </p>
          )}
        </div>
      ))}
      <p className="rf-job-note">
        {apps.listFailed
          ? "Couldn't check which apps are connected."
          : apps.configured === null
            ? "Checking which apps are connected…"
            : apps.configured
              ? connected.length
                ? `Connected: ${listed(connected)}.`
                : "No apps are connected yet."
              : "Apps aren't set up yet. You can do that on the Apps page."}{" "}
        Connections are shared by every specialist.
      </p>
    </Row>
  );
}

export function JobForm({
  blob,
  others = [],
  onSaved,
  onCancel,
  onChanged,
  onDeleted,
  startJob = "",
  now,
}: BlobFormProps & {
  /** A schedule changed on the host: read the specialists again. */
  onChanged: () => Promise<void>;
  /** Where to go once it is deleted; `onCancel` when absent. */
  onDeleted?: () => void;
  /** A new specialist's job to start from (an example picked on the first run). */
  startJob?: string;
  /** Hold the clock still (tests). */
  now?: Date;
}): React.ReactElement {
  const clock = now ?? new Date();
  // A host that knows looks sends `shape` on every agent; with none to go by, assume it does.
  const looksKnown = others.length === 0 || others.some((b) => b.shape !== undefined);
  const colors = looksKnown ? BLOB_COLORS : ORIGINAL_COLORS;

  const [job, setJob] = useState(blob?.job ?? startJob);
  // Null = read from the job (new) or as the host has it (edit).
  const [ownName, setOwnName] = useState<string | null>(null);
  const [ownLook, setOwnLook] = useState<BlobLook | null>(null);
  const [ownMatters, setOwnMatters] = useState<boolean | null>(null);
  const [plainLook] = useState(() => (blob ? lookOf(blob) : freshLook(others.map(lookOf), colors)));
  const [pickedModel, setModel] = useState(blob?.model ?? null);
  const [thinking, setThinking] = useState<BlobThinking | null>(blob?.thinking ?? null);
  const [readTiming, setReadTiming] = useState(true);
  const [whenFrom, setWhenFrom] = useState<WhenFrom>("job");
  const draft = useScheduleDraft();
  const [models, setModels] = useState<ModelList | null>(null);
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [asking, setAsking] = useState<(() => void) | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Made on the host, but its schedule wasn't: saving again must not make another.
  const [made, setMade] = useState<BlobSaved | null>(null);
  const formId = useId();
  const ids = { form: `${formId}-form`, name: `${formId}-name`, job: `${formId}-job` };

  useEffect(() => {
    let live = true;
    listModels()
      .then((m) => live && setModels(m))
      .catch(() => live && setModels({ models: [], defaultBlobModel: "" }));
    return () => {
      live = false;
    };
  }, []);

  const taken = others.map((b) => b.name);
  const heard = readJob(job, { now: clock, taken });
  const name = ownName ?? blob?.name ?? heard.name ?? (job.trim() ? free("Helper", taken) : "");
  const heardLook = heard.look && colors.includes(heard.look.color) ? heard.look : null;
  // Who each example would be: picking one keeps it.
  const [ideas] = useState(() =>
    JOB_EXAMPLES.reduce<BlobLook[]>(
      (all) => [...all, freshLook([...others.map(lookOf), plainLook, ...all], colors)],
      [],
    ),
  );
  const look = ownLook ?? (blob ? plainLook : (heardLook ?? plainLook));
  const jobChanged = !blob || job.trim() !== blob.job;

  // A host can lack its own default: a new specialist then starts with one that is there.
  const noDefault =
    models !== null &&
    models.models.length > 0 &&
    !models.models.some((m) => m.id === models.defaultBlobModel);
  const model = pickedModel ?? (!blob && noDefault ? (models.models[0]?.id ?? "") : "");
  const chosen = models?.models.find((m) => m.id === (model || models.defaultBlobModel));
  const noModel = models !== null && models.models.length > 0 && !chosen;
  const levels = chosen?.thinking ?? [];
  const canThink = models?.models.some((m) => m.thinking !== undefined) ?? false;
  const level = thinking && levels.includes(thinking) ? thinking : null;
  const canBeQuiet = models?.onlyWhenItMatters === true;
  const matters =
    ownMatters ?? (blob ? (blob.onlyWhenItMatters ?? false) : heard.onlyWhenItMatters);

  const own: HeardWhen = {
    kind: draft.kind,
    everyMinutes: draft.every,
    time: draft.time,
    days: draft.days,
    at: draft.at,
  };
  const when = whenFrom === "own" ? own : whenFrom === "job" ? heard.when : null;
  const whenFault =
    whenFrom !== "own" || blob
      ? null
      : draft.kind === "weekly" && draft.days.length === 0
        ? "Pick at least one day."
        : (draft.kind === "daily" || draft.kind === "weekly") && !draft.time
          ? "Pick a time."
          : draft.kind === "once" && !(new Date(draft.at) > clock)
            ? "Pick a time that hasn't passed."
            : null;

  const formDirty = blob
    ? name.trim() !== blob.name ||
      jobChanged ||
      model !== (blob.model ?? "") ||
      (["shape", "face", "color"] as const).some((k) => look[k] !== plainLook[k]) ||
      (canBeQuiet && matters !== (blob.onlyWhenItMatters ?? false)) ||
      (models !== null && canThink && level !== (blob.thinking ?? null))
    : job.trim() !== startJob.trim() || ownName !== null || ownLook !== null || model !== "";
  const canSave =
    !saving && Boolean(name.trim()) && Boolean(job.trim()) && !whenFault && (!blob || formDirty);

  const leave = (go: () => void): void => {
    if (formDirty || scheduleDirty) setAsking(() => go);
    else go();
  };
  const cancel = (): void => {
    if (made) onSaved(made);
    else onCancel();
  };

  const basis = (): Pick<ScheduleInput, "prompt" | "timezone"> => ({
    prompt:
      draft.prompt.trim() ||
      (job.trim().length <= PROMPT_MAX ? job.trim() : "Do your job as it is written."),
    timezone: systemTimezone(),
  });
  const heardSchedule = (at: HeardWhen): ScheduleInput => ({
    ...at,
    ...basis(),
    label: planOf(at).slice(0, 60),
    notify: true,
  });

  /** The schedule this form adds itself. Timing in the words is the host's to read,
   *  except where the words alone wouldn't give what the form shows. */
  function ownSchedule(): ScheduleInput | null {
    if (whenFrom === "own") {
      const label = draft.label.trim() || planOf({ ...own, at: new Date(draft.at).toISOString() });
      return { ...draft.input(), ...basis(), label: label.slice(0, 60) };
    }
    if (whenFrom === "job" && heard.when && (heard.guessed || heard.limit))
      return heardSchedule(heard.when);
    return null;
  }

  async function save(): Promise<void> {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const common = {
      name: name.trim(),
      color: look.color,
      job: job.trim(),
      // Older hosts would reject these; they also send no `shape` to keep.
      ...(looksKnown ? { shape: look.shape, face: look.face } : {}),
    };
    const changed = {
      ...common,
      model: model || null,
      ...(canThink ? { thinking: level } : {}),
      ...(canBeQuiet ? { onlyWhenItMatters: matters } : {}),
    };
    try {
      if (blob) {
        onSaved(
          await updateBlob(blob.id, {
            ...changed,
            ...(jobChanged ? { timezone: systemTimezone(), autoSchedule: readTiming } : {}),
          }),
        );
        return;
      }
      let schedule = ownSchedule();
      const saved = made
        ? await updateBlob(made.blob.id, { ...changed, autoSchedule: false })
        : await createBlob({
            ...common,
            ...(model ? { model } : {}),
            ...(canThink && level ? { thinking: level } : {}),
            ...(canBeQuiet && matters ? { onlyWhenItMatters: true } : {}),
            timezone: systemTimezone(),
            autoSchedule: whenFrom === "job" && !schedule && heard.limit === null,
          });
      // The form said when it would run, so it does, even if the host couldn't read it.
      if (
        !schedule &&
        whenFrom === "job" &&
        heard.when &&
        saved.autoSchedules &&
        saved.autoSchedules.status !== "ok"
      )
        schedule = heardSchedule(heard.when);
      if (!schedule) {
        onSaved(saved);
        return;
      }
      setMade({ blob: saved.blob });
      try {
        const added = await addSchedule(saved.blob.id, schedule);
        onSaved({ blob: { ...saved.blob, schedules: [...saved.blob.schedules, added] } });
      } catch (e) {
        setError(`${name.trim()} is made, but its schedule wasn't saved: ${errorText(e)}`);
        setSaving(false);
      }
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }

  async function remove(): Promise<void> {
    if (!blob) return;
    setDeleting(false);
    setSaving(true);
    setError(null);
    try {
      await deleteBlob(blob.id);
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
      return;
    }
    // It is gone either way: a list that can't be read again now is read later.
    await onChanged().catch(() => undefined);
    (onDeleted ?? onCancel)();
  }

  const pickWhen = (from: WhenFrom): void => {
    if (from === "own" && whenFrom !== "own" && heard.when) {
      const w = heard.when;
      draft.setKind(w.kind);
      if (w.everyMinutes) draft.setEvery(w.everyMinutes);
      if (w.time) draft.setTime(w.time);
      if (w.days)
        for (const d of DAY_ORDER)
          if (w.days.includes(d) !== draft.days.includes(d)) draft.toggleDay(d);
      if (w.at) draft.setAt(localInput(new Date(w.at)));
    }
    setWhenFrom(from);
  };

  const schedules = blob?.schedules ?? [];
  const plan = blob
    ? schedules.length === 0
      ? "Only when you ask"
      : schedules.length === 1 && schedules[0]
        ? `${describeSchedule(schedules[0])}${schedules[0].enabled ? "" : ", off"}`
        : `${schedules.length} schedules`
    : whenFault
      ? "Not set yet"
      : when
        ? `${planOf(when)}${whenFrom === "job" && heard.unsure ? ", and more" : ""}`
        : whenFrom === "job" && heard.unsure
          ? "Read from the job when you save"
          : "Only when you ask";
  const planFrom = blob
    ? schedules.length > 0 && schedules.every((s) => s.source === "auto") && FROM_WORDS
    : whenFrom === "job" && heard.when !== null && (heard.guessed ? "suggested" : FROM_WORDS);
  const first = !blob && when && !whenFault ? firstRun(when, clock) : null;
  const next = nextRun(schedules);
  const footNote = blob
    ? next && `Next run ${formatWhen(next, clock)}`
    : first && `First run ${formatWhen(first.toISOString(), clock)}`;
  const title = blob ? `Edit ${blob.name}` : "New specialist";
  const saveLabel = saving
    ? "Saving…"
    : blob
      ? "Save"
      : made
        ? "Try again"
        : name.trim()
          ? `Bring ${name.trim()} to life`
          : "Bring it to life";
  const started = Boolean(blob) || Boolean(job.trim());

  return (
    <div className="rf-job">
      <FormHead to={blob?.name ?? "Specialists"} onBack={() => leave(cancel)} title={title} />
      <div className="rf-job-main">
        <div className={`rf-job-hall${started ? "" : " is-stone"}`}>
          <GroupHall
            groups={[
              {
                id: "this",
                name: name.trim() || "Name me",
                crew: [{ id: "this", look, resting: !started }],
                line: started ? plan : "Stone, until it has something to do",
              },
            ]}
            chosen={started ? "this" : null}
            places={1}
            still={now !== undefined}
          />
          <button
            type="button"
            className="rf-icon rf-job-shuffle"
            aria-label="Shuffle the look"
            title="Shuffle the look"
            onClick={() => setOwnLook(freshLook([look], colors))}
          >
            <ShuffleIcon size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="rf-job-side">
          <div className="rf-job-scroll">
            {/* Only the job and the name are in the form: Enter in a schedule must not save it all. */}
            <form
              id={ids.form}
              aria-label={title}
              onSubmit={(e) => {
                e.preventDefault();
                if (scheduleDirty) setAsking(() => () => void save());
                else void save();
              }}
            >
              <label className="rf-job-ask" htmlFor={ids.job}>
                {blob ? `What does ${blob.name} do?` : "What should it do for you?"}
              </label>
              <div className="rf-job-box">
                {/* An unchanged job is what it already does: its words set nothing now. */}
                <Echo text={job} said={jobChanged ? heard.said : []} />
                <textarea
                  id={ids.job}
                  value={job}
                  maxLength={JOB_MAX}
                  required
                  autoFocus={!isPhone()}
                  placeholder="Say the job, when to do it and what to send back."
                  onChange={(e) => setJob(e.target.value)}
                />
              </div>
              {job.length >= JOB_COUNT_FROM && (
                <p className="rf-job-note">
                  {job.length.toLocaleString()} / {JOB_MAX.toLocaleString()}
                </p>
              )}
              {started && (
                <div className="rf-job-line is-name">
                  <label className="rf-job-row" htmlFor={ids.name}>
                    <span className="rf-job-key">Name</span>
                    <input
                      id={ids.name}
                      value={name}
                      maxLength={NAME_MAX}
                      required
                      autoComplete="off"
                      onChange={(e) => setOwnName(e.target.value)}
                      onBlur={() => {
                        if (!blob && ownName !== null && !ownName.trim()) setOwnName(null);
                      }}
                    />
                    {!blob && ownName === null && <span className="rf-job-from">suggested</span>}
                  </label>
                </div>
              )}
            </form>
            {!started && (
              <div className="rf-job-ideas" role="group" aria-label="Example jobs">
                <span className="rf-job-from">Or start from one of these</span>
                {JOB_EXAMPLES.map((x, i) => (
                  <button
                    key={x.label}
                    type="button"
                    onClick={() => {
                      setJob(x.job);
                      if (ideas[i]) setOwnLook(ideas[i]);
                    }}
                  >
                    {ideas[i] && <God look={ideas[i]} size={24} still />}
                    <span>{x.job}</span>
                  </button>
                ))}
              </div>
            )}
            {started && (
              <>
                <Row label="When" value={plan} from={planFrom}>
                  {blob ? (
                    <>
                      <CastSchedules
                        blob={blob}
                        onChanged={onChanged}
                        onDirty={setScheduleDirty}
                        {...(now ? { now } : {})}
                      />
                      <label className="rf-job-check">
                        <input
                          type="checkbox"
                          checked={readTiming}
                          onChange={(e) => setReadTiming(e.target.checked)}
                        />
                        Read timing from the job
                      </label>
                      <p className="rf-job-note">
                        When you change the job, its new timing replaces what was read before. The
                        schedules you added stay.
                      </p>
                    </>
                  ) : (
                    <>
                      <Choices
                        label="When it runs"
                        options={[
                          ["job", "From your words"],
                          ["own", "At a time you pick"],
                          ["ask", "Only when you ask"],
                        ]}
                        value={whenFrom}
                        onChange={pickWhen}
                      />
                      {whenFrom === "own" && <OwnTiming draft={draft} fault={whenFault} />}
                      {whenFrom === "job" && !heard.when && !heard.unsure && !heard.limit && (
                        <p className="rf-job-note">
                          Say when in the job, like “every weekday at 7:30”, and it runs by itself.
                        </p>
                      )}
                      {whenFrom === "job" && heard.limit === "monthly" && (
                        <p className="rf-job-note">
                          It can't run monthly. Pick a day of the week, or ask when you need it.
                        </p>
                      )}
                      {whenFrom === "job" && heard.limit === "too-often" && (
                        <p className="rf-job-note">
                          Every 15 minutes is the most often it can run.
                        </p>
                      )}
                      <p className="rf-job-note">
                        Times are in {systemTimezone()}. You can add more schedules once it's made.
                      </p>
                    </>
                  )}
                </Row>
                {canBeQuiet && (
                  <Row
                    label="Tells you"
                    value={matters ? "Only when it matters" : "Every time"}
                    from={!blob && ownMatters === null && matters && FROM_WORDS}
                  >
                    <Choices
                      label="When it tells you"
                      options={[
                        ["always", "Every time"],
                        ["matters", "Only when it matters"],
                      ]}
                      value={matters ? "matters" : "always"}
                      onChange={(v) => setOwnMatters(v === "matters")}
                    />
                    <p className="rf-job-note">
                      {matters
                        ? "Quiet runs are kept, but you won't hear about them."
                        : "You hear from it after each run."}
                    </p>
                  </Row>
                )}
                <AppsRow heard={heard.apps} waiting={blob?.waiting} />
                <Row
                  label="Thinks with"
                  value={
                    <>
                      {chosen?.label ??
                        (noModel
                          ? "Not available: choose one"
                          : models
                            ? // The list couldn't be read: its own model is still known.
                              model.slice(model.lastIndexOf("/") + 1) || "The host's default"
                            : "Loading models…")}
                      {level && <span className="rf-job-from">{THINKING[level]}</span>}
                    </>
                  }
                >
                  {models && <ModelRows list={models} value={model} onChange={setModel} />}
                  {noModel && (
                    <p className="rf-job-note">
                      Your host doesn’t have this model now, so it can’t answer until you choose
                      another.
                    </p>
                  )}
                  {levels.length > 0 && (
                    <>
                      <h3>How hard it thinks</h3>
                      <Choices
                        label="How hard it thinks"
                        options={[
                          ["", "Standard"],
                          ...levels.map((l) => [l, THINKING[l]] as const),
                        ]}
                        value={level ?? ""}
                        onChange={(v) => setThinking(v === "" ? null : v)}
                      />
                    </>
                  )}
                </Row>
                <Row
                  label="Looks"
                  value={`${SHAPE_LABEL[look.shape]}, ${lower(FACE_LABEL[look.face])}, ${look.color}`}
                  from={!blob && !ownLook && "suggested"}
                >
                  <LookRows look={look} colors={colors} onChange={setOwnLook} />
                </Row>
              </>
            )}
          </div>
          {error && (
            <p className="rf-job-error" role="alert">
              {error}
            </p>
          )}
          <div className="rf-job-foot">
            {blob && (
              <button
                type="button"
                className="rf-text"
                disabled={saving}
                onClick={() => setDeleting(true)}
              >
                Delete
              </button>
            )}
            <button type="button" className="rf-text" onClick={() => leave(cancel)}>
              Cancel
            </button>
            <span className="rf-job-from">{footNote}</span>
            <button type="submit" form={ids.form} className="rf-job-go" disabled={!canSave}>
              {saveLabel}
            </button>
          </div>
        </div>
      </div>
      {asking && (
        <ConfirmModal
          title={scheduleDirty ? "Discard schedule changes?" : "Leave without saving?"}
          message={
            scheduleDirty
              ? "The schedule you were editing has changes that aren't saved. It saves with its own Save schedule button."
              : "What you changed here isn't saved."
          }
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          onConfirm={() => {
            setAsking(null);
            asking();
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {deleting && blob && (
        <ConfirmModal
          title={`Delete ${blob.name}?`}
          message="Its schedules stop and it leaves your specialists. This can't be undone."
          confirmLabel="Delete"
          onConfirm={() => void remove()}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}

/** A moment as a datetime-local input holds it. */
function localInput(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A new specialist's first schedule, set by hand. */
function OwnTiming({
  draft,
  fault,
}: {
  draft: ReturnType<typeof useScheduleDraft>;
  fault: string | null;
}): React.ReactElement {
  return (
    <>
      <Choices label="How often" options={KINDS} value={draft.kind} onChange={draft.setKind} />
      {draft.kind === "weekly" && (
        <div className="rf-job-opts" role="group" aria-label="Days">
          {DAY_ORDER.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={draft.days.includes(d)}
              aria-label={DAY_FULL[d]}
              onClick={() => draft.toggleDay(d)}
            >
              {DAY_NAMES[d]}
            </button>
          ))}
        </div>
      )}
      <div className="rf-job-pick">
        {(draft.kind === "daily" || draft.kind === "weekly") && (
          <input
            type="time"
            aria-label="Time"
            value={draft.time}
            onChange={(e) => draft.setTime(e.target.value)}
          />
        )}
        {draft.kind === "interval" && (
          <select
            aria-label="Every"
            value={draft.every}
            onChange={(e) => draft.setEvery(Number(e.target.value))}
          >
            {[
              ...INTERVALS,
              ...(INTERVALS.some((i) => i.minutes === draft.every)
                ? []
                : [{ minutes: draft.every, label: `${draft.every} minutes` }]),
            ].map((i) => (
              <option key={i.minutes} value={i.minutes}>
                Every {i.label}
              </option>
            ))}
          </select>
        )}
        {draft.kind === "once" && (
          <input
            type="datetime-local"
            aria-label="Date and time"
            value={draft.at}
            onChange={(e) => draft.setAt(e.target.value)}
          />
        )}
      </div>
      {fault && (
        <p className="rf-job-error" role="alert">
          {fault}
        </p>
      )}
      <textarea
        className="rf-job-prompt"
        rows={2}
        maxLength={PROMPT_MAX}
        value={draft.prompt}
        aria-label="What to do then"
        placeholder="What to do then. Leave it empty to do the whole job."
        onChange={(e) => draft.setPrompt(e.target.value)}
      />
    </>
  );
}
