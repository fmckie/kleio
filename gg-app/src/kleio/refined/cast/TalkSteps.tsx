// What a specialist did on the way to a reply: one line that opens into every step. While it
// works in its own chat, the newest steps read as plain lines instead (TalkNow).

import { buildSummaryLineParts } from "../../../tool-format";
import type { ToolActivityEntry } from "../../kleioApi";
import { ToolCallRow } from "../../LiveToolFeed";
import { Fold } from "../Fold";

function wordsOf(entry: ToolActivityEntry): string {
  return buildSummaryLineParts(entry.name, entry.summary, entry.status !== "running")
    .map((part) => part.text)
    .join("");
}

export function TalkSteps({
  entries,
  nowMs,
  live,
  label,
}: {
  entries: readonly ToolActivityEntry[];
  /** When they were read, on the host's clock. */
  nowMs: number;
  live: boolean;
  /** Names the list for screen readers. */
  label: string;
}): React.ReactElement | null {
  const last = entries[entries.length - 1];
  if (!last) return null;
  const count = `${entries.length} ${entries.length === 1 ? "step" : "steps"}`;
  return (
    <div className={`rf-talk-steps${live ? " is-live" : ""}`}>
      <Fold
        className="rf-talk-line"
        label={
          <>
            <span className="rf-talk-line-say">{live ? wordsOf(last) : "How it got there"}</span>
            <span className="rf-talk-time">{count}</span>
          </>
        }
      >
        <ol aria-label={label}>
          {entries.map((entry) => (
            <ToolCallRow key={entry.id} as="li" entry={entry} nowMs={nowMs} />
          ))}
        </ol>
      </Fold>
    </div>
  );
}

const SHOWN = 3;

/** The newest steps of a run that is going, the earlier ones folded above them. */
export function TalkNow({
  entries,
  nowMs,
  label,
}: {
  entries: readonly ToolActivityEntry[];
  /** When they were read, on the host's clock. */
  nowMs: number;
  /** Names the list for screen readers. */
  label: string;
}): React.ReactElement | null {
  if (entries.length === 0) return null;
  const earlier = entries.slice(0, -SHOWN);
  const rows = (some: readonly ToolActivityEntry[]): React.ReactElement[] =>
    some.map((entry) => <ToolCallRow key={entry.id} as="li" entry={entry} nowMs={nowMs} />);
  return (
    <div className="rf-talk-now">
      {earlier.length > 0 && (
        <Fold
          className="rf-talk-more"
          label={`${earlier.length} earlier ${earlier.length === 1 ? "step" : "steps"}`}
        >
          <ol aria-label="Earlier steps">{rows(earlier)}</ol>
        </Fold>
      )}
      <ol aria-label={label}>{rows(entries.slice(-SHOWN))}</ol>
    </div>
  );
}
