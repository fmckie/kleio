// One schedule being written: what it holds and sends (useScheduleDraft), the words
// and choices its fields share, and the form that adds or edits one in a dialog.

import { useState } from "react";
import { Dropdown } from "../Dropdown";
import { theme } from "../theme";
import { systemTimezone } from "./blobFormat";
import { errorText, type Schedule, type ScheduleInput, type ScheduleKind } from "./kleioApi";

export const FLASH_MS = 2500;

function ErrorLine({ error }: { error: string | null }): React.ReactElement | null {
  return error ? (
    <p className="kleio-error" role="alert">
      {error}
    </p>
  ) : null;
}

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// Monday first, like the phone.
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const INTERVALS: { minutes: number; label: string }[] = [
  { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "hour" },
  { minutes: 120, label: "2 hours" },
  { minutes: 240, label: "4 hours" },
  { minutes: 360, label: "6 hours" },
  { minutes: 720, label: "12 hours" },
];
export const KINDS: readonly (readonly [ScheduleKind, string])[] = [
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["interval", "Repeat"],
  ["once", "Once"],
];

/** One schedule being written: its fields, whether they can be saved, and what to send. */
export interface ScheduleDraft {
  label: string;
  setLabel: (v: string) => void;
  prompt: string;
  setPrompt: (v: string) => void;
  kind: ScheduleKind;
  setKind: (v: ScheduleKind) => void;
  every: number;
  setEvery: (v: number) => void;
  time: string;
  setTime: (v: string) => void;
  days: number[];
  toggleDay: (day: number) => void;
  /** Once: "YYYY-MM-DDTHH:MM" in the viewer's zone, as a date-and-time field holds it. */
  at: string;
  setAt: (v: string) => void;
  notify: boolean;
  setNotify: (v: boolean) => void;
  /** Named, with something to do, and a weekly one has a day. */
  valid: boolean;
  /** Differs from the schedule it started as. */
  dirty: boolean;
  input: () => ScheduleInput;
}

/** A draft of `schedule`, or of a new one: daily at 08:00, notifying. */
export function useScheduleDraft(schedule?: Schedule): ScheduleDraft {
  const [label, setLabel] = useState(schedule?.label ?? "");
  const [prompt, setPrompt] = useState(schedule?.prompt ?? "");
  const [kind, setKind] = useState<ScheduleKind>(schedule?.kind ?? "daily");
  const [every, setEvery] = useState(schedule?.everyMinutes ?? 60);
  const [time, setTime] = useState(schedule?.time ?? "08:00");
  const [days, setDays] = useState<number[]>(schedule?.days ?? [1, 2, 3, 4, 5]);
  const [at, setAt] = useState(() => {
    const d = schedule?.at ? new Date(schedule.at) : new Date(Date.now() + 3600_000);
    const p = (n: number): string => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  });
  const [notify, setNotify] = useState(schedule?.notify ?? true);
  const timing =
    kind === "interval"
      ? { everyMinutes: every }
      : kind === "daily"
        ? { time }
        : kind === "weekly"
          ? { time, days: [...days].sort() }
          : { at };
  const now = JSON.stringify([label.trim(), prompt.trim(), kind, notify, timing]);
  const [start] = useState(now);
  return {
    ...{ label, setLabel, prompt, setPrompt, kind, setKind, every, setEvery, time, setTime },
    ...{ days, at, setAt, notify, setNotify },
    toggleDay: (day) =>
      setDays((cur) => (cur.includes(day) ? cur.filter((x) => x !== day) : [...cur, day])),
    valid: Boolean(label.trim()) && Boolean(prompt.trim()) && !(kind === "weekly" && !days.length),
    dirty: now !== start,
    input: () =>
      ({
        label: label.trim(),
        prompt: prompt.trim(),
        kind,
        timezone: schedule?.timezone ?? systemTimezone(),
        notify,
        ...(kind === "once" ? { at: new Date(at).toISOString() } : timing),
      }) as ScheduleInput,
  };
}

export function ScheduleForm({
  schedule,
  onSave,
  onCancel,
}: {
  schedule?: Schedule;
  onSave: (input: ScheduleInput) => Promise<void>;
  onCancel: () => void;
}): React.ReactElement {
  const draft = useScheduleDraft(schedule);
  const { label, setLabel, prompt, setPrompt, kind, setKind, every, setEvery } = draft;
  const { time, setTime, days, at, setAt, notify, setNotify } = draft;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputStyle = { color: theme.text, background: theme.inputBackground };

  async function save(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave(draft.input());
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <form className="kleio-sched-form" onSubmit={(e) => void save(e)}>
      <label className="modal-label" htmlFor="kleio-s-label">
        Name
      </label>
      <input
        id="kleio-s-label"
        className="modal-input"
        style={inputStyle}
        value={label}
        maxLength={60}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Morning check-in"
      />
      <label className="modal-label" htmlFor="kleio-s-prompt">
        What to do
      </label>
      <textarea
        id="kleio-s-prompt"
        className="modal-input kleio-job"
        style={inputStyle}
        rows={3}
        value={prompt}
        maxLength={4000}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Check today's London weather and tell me what to wear."
      />
      <span className="modal-label" id="kleio-s-when">
        When
      </span>
      <div className="kleio-seg" role="radiogroup" aria-labelledby="kleio-s-when">
        {KINDS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="kleio-when">
        {kind === "interval" && (
          <Dropdown
            label="Every"
            options={INTERVALS.map((i) => ({
              value: String(i.minutes),
              label: `Every ${i.label}`,
            }))}
            value={String(every)}
            onChange={(v) => setEvery(Number(v))}
          />
        )}
        {kind === "weekly" && (
          <div className="kleio-days" role="group" aria-label="Days">
            {DAY_ORDER.map((i) => (
              <button
                key={i}
                type="button"
                className="kleio-day"
                aria-pressed={days.includes(i)}
                onClick={() => draft.toggleDay(i)}
              >
                {DAY_NAMES[i]}
              </button>
            ))}
          </div>
        )}
        {(kind === "daily" || kind === "weekly") && (
          <input
            type="time"
            className="modal-input kleio-time"
            style={inputStyle}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            aria-label="Time"
          />
        )}
        {kind === "once" && (
          <input
            type="datetime-local"
            className="modal-input"
            style={inputStyle}
            value={at}
            onChange={(e) => setAt(e.target.value)}
            aria-label="Date and time"
          />
        )}
      </div>
      <label className="kleio-setting">
        <span className="kleio-setting-text">
          <span className="kleio-setting-name">Notify me</span>
          <span className="kleio-setting-desc">Send a notification with the result.</span>
        </span>
        <span className="cl-switch kleio-switch">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          <span />
        </span>
      </label>
      <ErrorLine error={error} />
      <div className="modal-actions">
        <button type="button" className="modal-btn" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="modal-btn primary" disabled={saving || !draft.valid}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
