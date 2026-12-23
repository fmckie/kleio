// What Kleio is doing now, at the end of the conversation, and how it got there afterwards.

import { useEffect, useRef, useState } from "react";
import { outcomePhrase } from "../../../activity-copy";
import {
  activityTone,
  formatTokenCount,
  shortActivity,
  type ActivityTone,
} from "../../../activity-words";
import type { LiveToolEntry } from "../../../live-tools";
import { withHostAway, type TaskActivity } from "../../../task-activity";
import { buildToolLineParts, type ToolLinePart } from "../../../tool-format";
import { hostAway } from "../../connectionDiagnosis";
import { useHostReachWords } from "../../hostReach";
import { Fold } from "../Fold";
import { ByLine } from "./ByLine";
import type { Speaker } from "./turns";
import "./thread.css";

export interface Step {
  id: string;
  state: "running" | "done" | "failed";
  parts: readonly ToolLinePart[];
}

export function stepOf(entry: LiveToolEntry): Step {
  const done = entry.status === "done";
  return {
    id: entry.toolCallId,
    state: done ? (entry.isError ? "failed" : "done") : "running",
    // How the line looks says it is still running, so it needs no "…" of its own.
    parts: buildToolLineParts(entry.name, entry.args, {
      done,
      isError: entry.isError,
      result: entry.result,
      details: entry.details,
    }).filter((part) => part.text !== "…"),
  };
}

export function Steps({ steps }: { steps: readonly Step[] }): React.ReactElement {
  return (
    <ol className="rf-steps">
      {steps.map((step) => (
        <li key={step.id} className={`is-${step.state}`}>
          {step.state === "failed" && <span className="rf-step-bad">Didn’t work: </span>}
          {step.parts.map((part, i) =>
            part.bold ? (
              <strong key={i} className={part.warn ? "is-warn" : undefined}>
                {part.text}
              </strong>
            ) : (
              <span key={i} className={part.warn ? "is-warn" : undefined}>
                {part.text}
              </span>
            ),
          )}
        </li>
      ))}
    </ol>
  );
}

const stepsWords = (n: number): string => `${n} step${n === 1 ? "" : "s"}`;

/** A finished turn's steps, folded under what was said. */
export function HowItGotThere({ steps }: { steps: readonly Step[] }): React.ReactElement {
  return (
    <div className="rf-working is-done">
      <Fold
        className="rf-line"
        label={
          <>
            <span className="rf-line-say">How it got there</span>
            <span className="rf-line-note">{stepsWords(steps.length)}</span>
          </>
        }
      >
        <Steps steps={steps} />
      </Fold>
    </div>
  );
}

/** A running clock: 0:42, 12:05, 1:02:09. */
export function clockWords(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

/** The time since `from`, once a second. */
function useSince(from: number | null, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const first = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [on, from]);
  return from === null ? 0 : Math.max(0, now - from);
}

/** Tells the thread each time the block changes height, so it stays in view. */
function useGrowth(onGrow: () => void): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => onGrow());
    watch.observe(el);
    return () => watch.disconnect();
  }, [onGrow]);
  return ref;
}

interface WorkingProps {
  /** Whose name goes above, when nothing they said is there to carry it. */
  who?: Speaker;
  note?: string;
  running: boolean;
  activity: TaskActivity;
  runStartedAt: number | null;
  cancelling: boolean;
  steps: readonly LiveToolEntry[];
  /** The approved plan's steps; 0 when there is no plan to follow. */
  planTotal: number;
  planDone: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGrow: () => void;
  /** Only when the message box's own Stop has become Send. */
  onStop?: () => void;
}

export function Working({
  who,
  note,
  running,
  activity: told,
  runStartedAt,
  cancelling,
  steps,
  planTotal,
  planDone,
  open,
  onOpenChange,
  onGrow,
  onStop,
}: WorkingProps): React.ReactElement {
  const away = hostAway(useHostReachWords());
  const activity = withHostAway(told, away);
  const known = activity.phase !== "idle";
  // A new run has begun, and its first event hasn't replaced the last one's result.
  const starting = running && activity.endedAt !== null;
  const active =
    starting || (known ? activity.phase === "working" || activity.phase === "reviewing" : running);
  const from = starting ? runStartedAt : (activity.startedAt ?? runStartedAt);
  const since = useSince(from, active || (known && activity.endedAt === null));
  const ref = useGrowth(onGrow);

  const full = cancelling
    ? "Stopping the task…"
    : starting
      ? "Starting…"
      : known
        ? activity.label
        : "Working on your request…";
  const outcome = active ? null : outcomePhrase(full, activity.startedAt ?? 0);
  const words = outcome || shortActivity(full);
  const tone: ActivityTone = starting ? "plain" : activityTone(activity);
  const busy = steps.filter((entry) => entry.status === "running");
  const doing = busy[busy.length - 1];
  const said =
    active && doing && !cancelling && tone === "plain"
      ? stepOf(doing)
          .parts.map((part) => part.text)
          .join("")
      : words;

  // A turn that simply ended well says so by its reply and its time.
  const quiet =
    !active &&
    (!known || (activity.phase === "done" && full !== "Done · checks passed")) &&
    !activity.workspaceWarning;
  // Only a run seen here has a reply to call ready: not an old chat, nor one just opened.
  const [ran, setRan] = useState(false);
  if (active !== ran && (active || !known)) setRan(active);
  const heard = quiet ? (ran && known ? "Reply ready" : "") : words;
  const took = starting || from === null ? since : (activity.endedAt ?? from + since) - from;
  const plan = active && planTotal > 0 && planDone < planTotal ? `${planDone} of ${planTotal}` : "";
  const line = (
    <>
      <span className={`rf-line-say is-${tone}`}>
        <span key={`${active}:${words}`} className={active ? "rf-shimmer" : undefined}>
          {said}
        </span>
      </span>
      {plan && <span className="rf-line-note">Plan, {plan}</span>}
      {active && !starting && (
        <span className="rf-line-note" aria-hidden="true">
          {clockWords(took)}
        </span>
      )}
    </>
  );
  // A run waiting on your answer can still be stopped.
  const stop = onStop && (active || running) && (
    <button type="button" className="rf-text rf-line-stop" onClick={onStop} disabled={cancelling}>
      {cancelling ? "Stopping" : "Stop"}
    </button>
  );
  const foot = [
    activity.detail,
    activity.tokens > 0 ? `${formatTokenCount(activity.tokens)} tokens written` : "",
  ].filter(Boolean);
  const opens = active && (steps.length > 0 || foot.length > 0);

  const block = !quiet && (
    <div
      ref={ref}
      className={`rf-working${active ? " is-live" : ""}${activity === told ? "" : " is-away"}`}
      data-phase={activity.phase}
    >
      {opens ? (
        <Fold
          className="rf-line"
          open={open}
          onOpenChange={onOpenChange}
          label={line}
          row={(button) => (
            <div className="rf-line-row">
              {button}
              {stop}
            </div>
          )}
        >
          {steps.length > 0 && <Steps steps={steps.map(stepOf)} />}
          {foot.length > 0 && <p className="rf-working-foot">{foot.join(". ")}</p>}
        </Fold>
      ) : (
        <div className="rf-line-row">
          <div className="rf-line is-still" title={activity.detail || undefined}>
            {line}
          </div>
          {stop}
        </div>
      )}
      {!active && activity.workspaceWarning && (
        <p className="rf-working-foot is-warn">{activity.workspaceWarning}</p>
      )}
    </div>
  );
  return (
    <>
      {who && active && <ByLine who={who} note={note} />}
      {block}
      {/* Outlives the block: a status that leaves with it is never read out. */}
      <div className="rf-heard">
        <span className="rf-sr" role="status">
          {heard}
        </span>
      </div>
    </>
  );
}

interface HelperWorkingProps {
  named: boolean;
  startedAt: number | null;
  tokens: number;
  isThinking: boolean;
  onStop: () => void;
  onGrow: () => void;
}

/** The Helper answering you, beside whatever Kleio is doing. */
export function HelperWorking({
  named,
  startedAt,
  tokens,
  isThinking,
  onStop,
  onGrow,
}: HelperWorkingProps): React.ReactElement {
  const since = useSince(startedAt, true);
  const ref = useGrowth(onGrow);
  const block = (
    <div ref={ref} className="rf-working is-live is-helper">
      <div className="rf-line-row">
        <div
          className="rf-line is-still"
          title={tokens > 0 ? `${formatTokenCount(tokens)} tokens written` : undefined}
        >
          <span className="rf-line-say">
            <span className="rf-shimmer" role="status">
              {isThinking ? "Thinking it through" : "Writing back"}
            </span>
          </span>
          <span className="rf-line-note" aria-hidden="true">
            {clockWords(since)}
          </span>
        </div>
        <button type="button" className="rf-text rf-line-stop" onClick={onStop}>
          Stop
        </button>
      </div>
    </div>
  );
  return (
    <>
      {!named && <ByLine who="helper" />}
      {block}
    </>
  );
}
