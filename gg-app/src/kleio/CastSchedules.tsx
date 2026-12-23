// A specialist's schedules inside its form, on the desktop: this week as seven
// days with a mark where each schedule falls, and the selected one open for
// editing underneath. Every change goes to the host as it does from the chat's
// sidebar (BlobSchedules.tsx): the switch, Run now and Delete at once, edits
// to the words and the timing when its own Save is pressed.

import { useEffect, useId, useState } from "react";
import { PlayIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { ConfirmModal } from "../ConfirmModal";
import { Dropdown } from "../Dropdown";
import { formatWhen, ranLate, systemTimezone } from "./blobFormat";
import {
  DAY_NAMES,
  DAY_ORDER,
  FLASH_MS,
  INTERVALS,
  KINDS,
  useScheduleDraft,
} from "./BlobSchedules";
import { castWeek, DAY_FULL, markName, soonest, type WeekMark } from "./castLayout";
import { shortHost } from "./host-name";
import {
  addSchedule,
  deleteSchedule,
  errorText,
  runScheduleNow,
  updateSchedule,
  type Blob,
  type Schedule,
} from "./kleioApi";
import { useKleioRemote } from "./useKleioRemote";
import "./refined/cast/week.css";

const NEW = "new";

/** What the host holds for a schedule's editable parts: a change remounts its editor. */
const held = (s: Schedule): string =>
  JSON.stringify([s.label, s.prompt, s.kind, s.everyMinutes, s.time, s.days, s.at, s.notify]);

function Mark({
  mark,
  day,
  selected,
  onPick,
}: {
  mark: WeekMark;
  /** Its weekday; absent under the week. */
  day?: number;
  selected: boolean;
  onPick: () => void;
}): React.ReactElement {
  const s = mark.schedule;
  const auto = s.source === "auto";
  const when = day === undefined ? mark.text : `${DAY_FULL[day]} ${mark.text}`;
  return (
    <button
      type="button"
      className={`rf-week-mark${s.enabled ? "" : " is-off"}`}
      aria-pressed={selected}
      aria-label={`${s.label}, ${when}${auto ? ", read from the job" : ""}${s.enabled ? "" : ", off"}`}
      title={auto ? "Read from the job" : s.label}
      onClick={onPick}
    >
      {mark.text}
      <small>{day === undefined ? s.label : markName(s.label, day)}</small>
    </button>
  );
}

export function CastSchedules({
  blob,
  onChanged,
  onDirty,
  now,
}: {
  /** Absent on a new specialist: nothing to schedule until it is saved. */
  blob?: Blob;
  onChanged: () => Promise<void>;
  /** Told when the open schedule has changes its own Save hasn't sent. */
  onDirty?: (dirty: boolean) => void;
  /** Hold the clock still (tests). */
  now?: Date;
}): React.ReactElement {
  const [picked, setPicked] = useState<string | null>(null);
  // Bumped by Cancel: the editor starts again from what the host holds.
  const [fresh, setFresh] = useState(0);
  const [deleting, setDeleting] = useState<Schedule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const host = useKleioRemote().status?.active?.host;
  const headId = useId();
  const clock = now ?? new Date();
  const schedules = blob?.schedules ?? [];
  const week = castWeek(schedules, clock);
  const adding = picked === NEW;
  const selected = adding ? null : (schedules.find((s) => s.id === picked) ?? soonest(schedules));

  async function act(work: () => Promise<unknown>, done?: string): Promise<void> {
    setError(null);
    try {
      await work();
      await onChanged();
      if (done) {
        setFlash(done);
        window.setTimeout(() => setFlash(null), FLASH_MS);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }

  const mark = (m: WeekMark, day?: number): React.ReactElement => (
    <Mark
      key={`${m.schedule.id}-${day ?? "loose"}`}
      mark={m}
      {...(day === undefined ? {} : { day })}
      selected={m.schedule.id === selected?.id}
      onPick={() => setPicked(m.schedule.id)}
    />
  );

  return (
    <section className="rf-week" aria-labelledby={headId}>
      <div className="rf-week-head">
        <h2 id={headId}>
          {schedules.length > 1 ? `${schedules.length} schedules` : "This week"}, times in{" "}
          {systemTimezone()}
        </h2>
        {blob && (
          <button type="button" className="rf-text" onClick={() => setPicked(NEW)}>
            <PlusIcon size={14} aria-hidden="true" />
            Add a time
          </button>
        )}
      </div>
      {error && (
        <p className="rf-job-error" role="alert">
          {error}
        </p>
      )}
      {flash && <p className="rf-job-note">{flash}</p>}
      <ol className="rf-week-days" aria-label="This week">
        {week.days.map((d) => (
          <li key={d.day}>
            <span>{DAY_NAMES[d.day]}</span>
            {d.marks.map((m) => mark(m, d.day))}
          </li>
        ))}
      </ol>
      {week.loose.length > 0 && (
        <div className="rf-week-loose" role="group" aria-label="Not on a day this week">
          {week.loose.map((m) => mark(m))}
        </div>
      )}
      {blob && schedules.length === 0 && !adding && (
        <p className="rf-job-note">
          It runs only when you ask. Say a time in the job, like “every weekday at 7:30”, or add
          one.
        </p>
      )}
      {blob && (selected || adding) && (
        <Editor
          key={selected ? `${selected.id}:${held(selected)}:${fresh}` : NEW}
          blobId={blob.id}
          {...(selected ? { schedule: selected } : {})}
          hostLabel={host ? shortHost(host) : "your host"}
          now={clock}
          act={act}
          {...(onDirty ? { onDirty } : {})}
          onSaved={async (id) => {
            setPicked(id);
            await onChanged();
          }}
          onCancel={() => (selected ? setFresh((n) => n + 1) : setPicked(null))}
          onDelete={() => setDeleting(selected)}
        />
      )}
      {blob && deleting && (
        <ConfirmModal
          title={`Delete “${deleting.label}”?`}
          message="The specialist stops running on this schedule. You can add it again later."
          confirmLabel="Delete"
          onConfirm={() => {
            const s = deleting;
            setDeleting(null);
            void act(() => deleteSchedule(blob.id, s.id));
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </section>
  );
}

function Editor({
  blobId,
  schedule,
  hostLabel,
  now,
  act,
  onDirty,
  onSaved,
  onCancel,
  onDelete,
}: {
  blobId: string;
  /** Absent = a new one. */
  schedule?: Schedule;
  hostLabel: string;
  now: Date;
  act: (work: () => Promise<unknown>, done?: string) => Promise<void>;
  onDirty?: (dirty: boolean) => void;
  onSaved: (id: string) => Promise<void>;
  onCancel: () => void;
  onDelete: () => void;
}): React.ReactElement {
  const draft = useScheduleDraft(schedule);
  const { kind } = draft;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const late = schedule ? ranLate(schedule.lastRun, schedule.timezone, hostLabel) : null;
  const what = schedule ? "schedule changes" : "new schedule";
  const { dirty } = draft;

  // The form asks before leaving with these unsaved; a closed editor has none.
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);

  async function save(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const saved = await (schedule
        ? updateSchedule(blobId, schedule.id, draft.input())
        : addSchedule(blobId, draft.input()));
      await onSaved(saved.id);
    } catch (e) {
      setError(errorText(e));
    }
    setSaving(false);
  }

  return (
    <div
      className="rf-week-edit"
      role="group"
      aria-label={schedule ? schedule.label : "New schedule"}
    >
      <div className="rf-week-top">
        <input
          type="text"
          value={draft.label}
          maxLength={60}
          onChange={(e) => draft.setLabel(e.target.value)}
          placeholder="Morning check-in"
          aria-label="Schedule name"
        />
        <span className="rf-job-from">
          {!schedule
            ? "New"
            : !schedule.enabled
              ? "Off"
              : schedule.nextRunAt
                ? `Next ${formatWhen(schedule.nextRunAt, now)}`
                : ""}
        </span>
        {schedule && (
          <label className="rf-week-tick">
            <input
              type="checkbox"
              checked={schedule.enabled}
              onChange={(e) =>
                void act(() => updateSchedule(blobId, schedule.id, { enabled: e.target.checked }))
              }
              aria-label={`${schedule.label} on`}
            />
            On
          </label>
        )}
      </div>
      {schedule?.source === "auto" && (
        <p className="rf-job-note">Read from the job, so it follows the job when you change it.</p>
      )}
      {late && <p className="rf-job-note">{late}</p>}
      <textarea
        rows={1}
        value={draft.prompt}
        maxLength={4000}
        onChange={(e) => draft.setPrompt(e.target.value)}
        placeholder="Check today's London weather and tell me what to wear."
        aria-label="What to do"
      />
      <div className="rf-week-when">
        <div className="rf-job-opts" role="radiogroup" aria-label="When">
          {KINDS.map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => draft.setKind(k)}
            >
              {l}
            </button>
          ))}
        </div>
        {kind === "weekly" && (
          <div className="rf-week-days-pick" role="group" aria-label="Days">
            {DAY_ORDER.map((i) => (
              <button
                key={i}
                type="button"
                aria-pressed={draft.days.includes(i)}
                aria-label={DAY_FULL[i]}
                onClick={() => draft.toggleDay(i)}
              >
                {DAY_FULL[i]?.charAt(0)}
              </button>
            ))}
          </div>
        )}
        {(kind === "daily" || kind === "weekly") && (
          <input
            type="time"
            value={draft.time}
            onChange={(e) => draft.setTime(e.target.value)}
            aria-label="Time"
          />
        )}
        {kind === "interval" && (
          <Dropdown
            label="Every"
            options={INTERVALS.map((i) => ({
              value: String(i.minutes),
              label: `Every ${i.label}`,
            }))}
            value={String(draft.every)}
            onChange={(v) => draft.setEvery(Number(v))}
          />
        )}
        {kind === "once" && (
          <input
            type="datetime-local"
            value={draft.at}
            onChange={(e) => draft.setAt(e.target.value)}
            aria-label="Date and time"
          />
        )}
      </div>
      <div className="rf-week-foot">
        <label className="rf-week-tick">
          <input
            type="checkbox"
            checked={draft.notify}
            onChange={(e) => draft.setNotify(e.target.checked)}
          />
          Tell me the result
        </label>
        {/* A changed schedule is saved or put back before it can be run. */}
        {draft.dirty || !schedule ? (
          <>
            <button
              type="button"
              className="rf-text"
              aria-label={`Cancel ${what}`}
              onClick={onCancel}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="rf-go"
              onClick={() => void save()}
              disabled={saving || !draft.valid}
            >
              {saving ? "Saving…" : "Save schedule"}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="rf-text"
            onClick={() =>
              void act(
                () => runScheduleNow(blobId, schedule.id),
                "Started. The result comes in its chat.",
              )
            }
          >
            <PlayIcon size={14} aria-hidden="true" />
            Run now
          </button>
        )}
        {schedule && (
          <button
            type="button"
            className="rf-icon-btn"
            aria-label={`Delete ${schedule.label}`}
            title={`Delete ${schedule.label}`}
            onClick={onDelete}
          >
            <TrashIcon size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {error && (
        <p className="rf-job-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
