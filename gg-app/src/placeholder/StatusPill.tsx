import { useEffect, useState } from "react";
import { CheckIcon, PauseIcon } from "@phosphor-icons/react";
import { LONG_THINK_MS, type GoalStatus } from "./goal-status";
import "../kleio/refined/refined.css";
import "../kleio/refined/work/thread.css";
import "../kleio/refined/work/goal.css";

export type GoalMarkTone = "active" | "warning" | "paused" | "error" | "done" | "neutral";

/** How it stands, as a small mark: turning at work, crimson when it waits on you. */
export function GoalMark({
  tone,
  label,
}: {
  tone: GoalMarkTone;
  /** Its name for screen readers. Without one, the words beside it say it. */
  label?: string;
}): React.ReactElement {
  return (
    <span
      className="rf-goal-mark"
      data-tone={tone}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {tone === "done" && <CheckIcon size={12} weight="bold" />}
      {tone === "paused" && <PauseIcon size={12} weight="fill" />}
    </span>
  );
}

/** Seconds, then minutes and seconds, then whole minutes from ten on. */
export function formatFor(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m >= 10) return `${m}m`;
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

export const MARK_OF: Readonly<Record<GoalStatus["tone"], GoalMarkTone>> = {
  work: "active",
  ask: "warning",
  paused: "paused",
  error: "error",
  done: "done",
  idle: "neutral",
};

/**
 * The fork's take on upstream's KenStatus pill, as one live line:
 * what the coordinator is doing now, how long that step has taken, and the
 * line the headline doesn't say. A problem shows its line by itself; a long
 * think gets a reassuring note. Polite live region, never takes focus.
 */
export function StatusPill({ status }: { status: GoalStatus }): React.ReactElement {
  // The timer restarts whenever the moment changes (a new key).
  const [moment, setMoment] = useState(() => ({ key: status.key, since: Date.now() }));
  const [now, setNow] = useState(() => Date.now());
  const ticking = status.timed || status.thinking;
  useEffect(() => {
    const started = Date.now();
    setMoment((prev) => (prev.key === status.key ? prev : { key: status.key, since: started }));
    setNow(started);
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking, status.key]);
  const since = moment.key === status.key ? moment.since : now;
  const slow = status.thinking && now - since >= LONG_THINK_MS;
  return (
    <span className="rf-goal-live" role="status" aria-live="polite" data-tone={status.tone}>
      <GoalMark tone={MARK_OF[status.tone]} label={status.headline} />
      <span className="rf-goal-live-say">
        <span className={`rf-goal-live-now${status.tone === "work" ? " rf-shimmer" : ""}`}>
          {status.headline}
        </span>
        {status.detail && (
          <span className={status.opens ? "rf-goal-live-bad" : "rf-goal-live-more"}>
            {" "}
            {status.detail}
          </span>
        )}
        {slow && <span className="rf-goal-live-more"> Long think. Normal for a big step.</span>}
      </span>
      {status.timed && <span className="rf-line-note"> {formatFor(now - since)}</span>}
    </span>
  );
}
