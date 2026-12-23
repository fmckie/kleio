import {
  describeSchedule,
  parseScheduleCommand,
  scheduleSlotAtCaret,
  type ScheduleSlot,
} from "./scheduleCommand";
import "./kleio/refined/work/popups.css";

/**
 * Argument hint for `/schedule`, rendered in place of the command palette once
 * the user has typed past the command token.
 *
 * One quiet line under the words in the message box (popups.css puts it there):
 *  1. The signature, with the slot the caret is in highlighted. This answers
 *     "what do I type next" without the user having to remember the grammar.
 *  2. Either a resolved summary ("Every 15 min · until stopped") or the parser's
 *     error with the offending text underlined. The resolved summary is the real
 *     validation: reading back "every 90 min" after typing `1h30m` is what
 *     catches a mistyped interval before it is ever scheduled.
 */

const SLOTS: { slot: ScheduleSlot; label: string; hint: string }[] = [
  { slot: "prompt", label: "<prompt>", hint: "what to run" },
  { slot: "every", label: "<every>", hint: "15m, 2h or 1h30m" },
  { slot: "times", label: "[times]", hint: "omit to run until stopped" },
];

/** Interval presets, offered as one-click fills for the slot users mistype most. */
export const INTERVAL_PRESETS = ["15m", "1h", "6h", "24h"] as const;

interface Props {
  /** Raw composer text, including the leading `/schedule`. */
  input: string;
  /** Caret offset into `input`, used to highlight the active slot. */
  caret: number;
  /** Fills the interval slot with a preset. */
  onPickInterval: (preset: string) => void;
}

export function ScheduleHint({ input, caret, onPickInterval }: Props): React.ReactElement {
  const result = parseScheduleCommand(input);
  const activeSlot = scheduleSlotAtCaret(input, caret);

  // Split the raw text around the error range so the offending segment can carry
  // the underline. Sliced from the same offsets the parser reported, so the
  // highlight can never drift from what was actually rejected.
  const marked = result.ok
    ? null
    : {
        before: input.slice(0, result.error.start),
        bad: input.slice(result.error.start, result.error.end),
        after: input.slice(result.error.end),
      };

  return (
    <div className="rf-schedule">
      <div className="rf-sr">schedule</div>

      <div className="rf-schedule-sig">
        <span>/schedule</span>
        {SLOTS.map(({ slot, label, hint }, i) => {
          const active = slot === activeSlot;
          return (
            <span key={slot}>
              {i > 0 && <span className="rf-schedule-bar">|</span>}
              <span
                className={`rf-schedule-slot${active ? " is-on" : ""}`}
                data-slot={slot}
                data-active={active ? "true" : "false"}
                title={hint}
              >
                {label}
              </span>
            </span>
          );
        })}
      </div>

      {!result.ok ? (
        <div className="rf-schedule-status is-wrong">
          {/* The rejected text, underlined in place, so the message and the
              offending characters are read together rather than the user
              having to map an abstract complaint back onto their input. */}
          {marked && marked.bad.trim().length > 0 && (
            <div className="rf-schedule-echo" aria-hidden="true">
              <span>{marked.before}</span>
              <span className="rf-schedule-bad">{marked.bad}</span>
              <span>{marked.after}</span>
            </div>
          )}
          <div className="rf-schedule-msg" role="status">
            {result.error.message}
          </div>
        </div>
      ) : (
        <div className="rf-schedule-status">
          <div className="rf-schedule-msg" role="status">
            {describeSchedule(result.value)}
          </div>
        </div>
      )}

      {/* Presets fill the segment that gets mistyped most. The prompt is
          freeform text so it can't be offered this way, but the interval is a
          closed set of sensible values — and it is exactly where `15s` and
          `15 minutes` come from. */}
      <div className="rf-schedule-picks">
        <span>every</span>
        {INTERVAL_PRESETS.map((preset) => (
          <button key={preset} className="rf-schedule-pick" onClick={() => onPickInterval(preset)}>
            {preset}
          </button>
        ))}
      </div>
    </div>
  );
}
