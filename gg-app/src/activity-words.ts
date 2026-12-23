import type { TaskActivity } from "./task-activity";

export function formatElapsed(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r > 0 ? `${m}m ${r}s` : `${m}m`;
}

export function formatTokenCount(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return k % 1 === 0 ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(n);
}

// Keep the visible line short without discarding the event model's richer context.
const SHORT_LABELS: Record<string, string> = {
  "Working on your request…": "Working…",
  "Working through your request…": "On it…",
  "Continuing with your request…": "Continuing…",
  "Reasoning through the next step…": "Reasoning…",
  "Writing a response…": "Writing…",
  "Putting the response into words…": "Composing…",
  "Composing the response…": "Drafting…",
  "Reading the relevant code…": "Reading code…",
  "Looking through the code…": "Browsing code…",
  "Examining the code…": "Examining code…",
  "Making the changes…": "Editing…",
  "Editing the code…": "Updating code…",
  "Applying the changes…": "Applying changes…",
  "Consulting reference material…": "Reading references…",
  "Coordinating agent work…": "Agents working…",
  "Checking background work…": "Checking progress…",
  "Working through a command…": "Executing…",
  "Checking the changes…": "Checking…",
  "Running verification…": "Verifying…",
  "Reviewing the work…": "Reviewing…",
  "Applying Helper’s corrections…": "Fixing review notes…",
  "Preparing Helper’s review…": "Review starting…",
  "Keeping the task context…": "Saving context…",
  "Continuing the task…": "Continuing…",
  "Continuing with your decision…": "Continuing…",
  "Question closed · checking next step…": "Resuming…",
  "Your decision needed": "Needs you",
  "Plan needs your decision": "Approve plan",
  "Plan ready for review…": "Plan ready",
  "Plan approved · preparing implementation…": "Starting plan…",
  "Changed · verification incomplete": "Not verified",
  "Verification incomplete": "Not verified",
  "Done · checks passed": "Checks passed",
  "Stopped · unfinished": "Stopped",
  "Paused · review limit reached": "Review limit reached",
  "Reconnected · review latest result": "Check latest result",
  "Stopping the task…": "Stopping…",
  "Cancellation failed · task still running": "Stop failed",
};

export function shortActivity(label: string): string {
  return SHORT_LABELS[label] ?? label;
}

export type ActivityTone = "plain" | "good" | "warn" | "bad";

export function activityTone(activity: TaskActivity): ActivityTone {
  if (activity.phase === "failed" || activity.label === "Cancellation failed · task still running")
    return "bad";
  if (
    activity.connectionLost ||
    activity.label === "Retrying…" ||
    ["attention", "unverified", "stopped"].includes(activity.phase)
  )
    return "warn";
  return activity.phase === "done" ? "good" : "plain";
}
