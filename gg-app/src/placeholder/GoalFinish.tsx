import { formatElapsed, formatTokenCount } from "../activity-words";
import type { GoalFinish as GoalFinishScore } from "./goal-finish";
import "../kleio/refined/refined.css";
import "../kleio/refined/work/goal.css";

const TITLE: Readonly<Record<GoalFinishScore["outcome"], string>> = {
  done: "Job done",
  unverified: "Done, not all checked",
  failed: "Couldn't finish",
};

/**
 * The fork's take on upstream's GoalFinishCard:
 * a stretch of goal work has finished, with its score (time, workers, turns,
 * tokens) and the way to the coordinator's summary in the chat. Announced
 * once; never takes focus; the caller takes it down.
 */
export function GoalFinish({
  finish,
  onShowChat,
  onClose,
}: {
  finish: GoalFinishScore;
  onShowChat: () => void;
  onClose: () => void;
}): React.ReactElement {
  const stats = [
    { label: "Time", value: formatElapsed(finish.elapsedMs) },
    {
      label: "Workers",
      value:
        finish.failedWorkers > 0
          ? `${finish.workers} (${finish.failedWorkers} failed)`
          : String(finish.workers),
    },
    { label: "Turns", value: String(finish.turns) },
    { label: "Tokens written", value: formatTokenCount(finish.outputTokens) },
  ];
  return (
    <section
      className="rf-goal-finish"
      role="status"
      aria-label={TITLE[finish.outcome]}
      data-outcome={finish.outcome}
    >
      <div>
        <p>
          <span className="rf-goal-finish-title">{TITLE[finish.outcome]}.</span> {finish.line}
        </p>
        <dl className="rf-goal-facts">
          {stats.map((stat) => (
            <div key={stat.label}>
              <dt>{stat.label}</dt>
              <dd>{stat.value}</dd>
            </div>
          ))}
        </dl>
        <span className="rf-goal-finish-acts">
          <button type="button" className="rf-text" onClick={onClose}>
            Close
          </button>{" "}
          <button type="button" className="rf-quiet" onClick={onShowChat}>
            Read summary in Chat
          </button>
        </span>
      </div>
    </section>
  );
}
