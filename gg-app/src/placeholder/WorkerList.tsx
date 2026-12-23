import { useMemo, useState } from "react";
import type { LiveToolEntry } from "../live-tools";
import { CourtMount } from "../olympus/CourtMount";
import type { CourtAgent, HearthState } from "../olympus/courtyard";
import { agentTypeOf, godOf, type God } from "../olympus/gods";
import { toolFamilyOf } from "../olympus/tool-family";
import { Fold } from "../kleio/refined/Fold";
import { isPhone } from "../platform";
import { formatElapsed } from "../activity-words";
import { GoalFinish as GoalFinishCard } from "./GoalFinish";
import { GoalStele } from "./GoalStele";
import { GoalMark, type GoalMarkTone } from "./StatusPill";
import type { GoalFinish } from "./goal-finish";
import { steleOf } from "./goal-stele";
import {
  collectGoalAgents,
  collectWorkers,
  goalAgentStateLabel,
  type GoalAgent,
  type WorkerAgent,
  type WorkerGroup,
} from "./worker-status";
import "../kleio/refined/refined.css";
import "../kleio/refined/work/thread.css";
import "../kleio/refined/work/goal.css";

function toneOf(agent: GoalAgent): GoalMarkTone {
  if (agent.kind === "ask") return "warning";
  if (agent.status === "error") return "error";
  if (agent.status === "done") return "done";
  return agent.status === "working" ? "active" : "neutral";
}

// The coordinator's mark in its row, where a worker's cameo is: the courtyard's hearth.
function HearthMark(): React.ReactElement {
  return (
    <svg className="rf-worker-head rf-worker-hearth" viewBox="0 0 24 32" aria-hidden="true">
      <path
        className="rf-worker-flame"
        d="M12 3C13 8 18 10 17 15.5C16.5 18.5 14.5 20 12 20C9.5 20 7.5 18.5 7 15.5C6.5 12.5 9 11.5 9.5 8.5C11 10 11.5 7.5 12 3Z"
      />
      <path
        className="rf-worker-bowl"
        d="M3 21H21L17.5 26H6.5ZM9.5 26H14.5V29H9.5ZM6 29H18V31H6Z"
      />
    </svg>
  );
}

const COURT_STATUS: Readonly<Record<WorkerAgent["status"], CourtAgent["status"]>> = {
  running: "working",
  idle: "idle",
  done: "done",
  error: "failed",
  interrupted: "stopped",
};

/** What a worker's line opens to: whose head it is, what it did last, and what it took. */
function WorkerMore({ worker, god }: { worker: WorkerAgent; god: God }): React.ReactElement {
  const facts = [
    { label: "God", value: god.name },
    ...(worker.activity ? [{ label: "Last step", value: worker.activity }] : []),
    ...(worker.durationMs === undefined
      ? []
      : [{ label: "Time", value: formatElapsed(worker.durationMs) }]),
    { label: "Tools used", value: String(worker.toolUseCount) },
    ...(worker.tokens ? [{ label: "Tokens", value: worker.tokens }] : []),
  ];
  return (
    <dl className="rf-goal-facts rf-worker-more">
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Each worker's god, by its row's key: the bundled agent it runs as. */
export function workerGods(groups: readonly WorkerGroup[]): Map<string, God> {
  const gods = new Map<string, God>();
  for (const group of groups)
    for (const agent of group.agents)
      gods.set(`${group.id}:${agent.toolCallId}`, godOf(agentTypeOf(agent)));
  return gods;
}

/** The workers as the courtyard takes them: each one's god, its row's name, how it stands and its latest tool's family. */
export function courtAgents(
  workers: readonly WorkerAgent[],
  gods: ReadonlyMap<string, God>,
): CourtAgent[] {
  return workers.map((worker) => ({
    key: worker.key,
    god: (gods.get(worker.key) ?? godOf(undefined)).id,
    label: worker.label,
    status: COURT_STATUS[worker.status],
    family: toolFamilyOf(worker.activity),
  }));
}

/**
 * Upstream's Goal world: the coordinator and each worker it brought in, with a
 * state label and what it is doing now. Shown in place of the chat once a goal
 * has started. On the desktop the courtyard stands over the rows (the hearth
 * is the coordinator, each worker a god), and the rows stay the record: a
 * row's cameo is its god's, and pointing at either marks the other. While a
 * finish stands, the stage ends on it (a steady flame, a laurel for the worker
 * that did most) and its stele stands between the stage and the rows.
 */
export function WorkerList({
  groups,
  running,
  liveTools,
  waitingOnUser,
  finish = null,
  onShowChat,
}: {
  /** Every sub-agent group in the transcript, oldest first. */
  groups: readonly WorkerGroup[];
  running: boolean;
  liveTools: readonly LiveToolEntry[];
  waitingOnUser: boolean;
  /** The finish the goal's bar is showing, if one stands. */
  finish?: GoalFinish | null;
  /** The phone shows the finish card here, first in the scroll; this is its next step. */
  onShowChat?: () => void;
}): React.ReactElement {
  const workers = useMemo(() => collectWorkers(groups), [groups]);
  const agents = useMemo(
    () => collectGoalAgents({ running, liveTools, waitingOnUser, workers }),
    [running, liveTools, waitingOnUser, workers],
  );
  const gods = useMemo(() => workerGods(groups), [groups]);
  const court = useMemo(() => courtAgents(workers, gods), [workers, gods]);
  const desktop = !isPhone();
  const stele = useMemo(
    () => (desktop && finish ? steleOf(finish, groups, gods) : null),
    [desktop, finish, groups, gods],
  );
  // A stretch that couldn't finish leaves the hearth in embers.
  const hearth: HearthState = waitingOnUser
    ? "waiting"
    : running
      ? "working"
      : finish && finish.outcome !== "failed"
        ? "finished"
        : "idle";
  // The row the pointer is on, and the worker whose god it is on.
  const [pointed, setPointed] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  // The finish card the phone has closed: the finish itself stands, for the hearth.
  const [closedFinish, setClosedFinish] = useState<GoalFinish | null>(null);
  return (
    <section className="goal-workers rf-workers" aria-label="Workers">
      <div className="rf-workers-scroll">
        {!desktop && finish && onShowChat && finish !== closedFinish && (
          <GoalFinishCard
            finish={finish}
            onShowChat={onShowChat}
            onClose={() => setClosedFinish(finish)}
          />
        )}
        <CourtMount
          agents={court}
          hearth={hearth}
          laurel={stele?.laurel ?? null}
          marked={pointed}
          onHover={setHovered}
        />
        {stele && <GoalStele key={stele.id} stele={stele} />}
        <ul className="rf-workers-list">
          {agents.map((agent) => {
            const label = goalAgentStateLabel(agent);
            const god = gods.get(agent.key);
            const worker = workers.find((w) => w.key === agent.key);
            const line = (
              <>
                {desktop && god && (
                  <img
                    className="rf-worker-head"
                    src={god.cameo}
                    alt=""
                    width={24}
                    height={32}
                    draggable={false}
                  />
                )}
                {desktop && agent.coordinator && <HearthMark />}
                <span className="rf-worker-who">
                  <GoalMark tone={toneOf(agent)} label={label} /> <strong>{agent.name}</strong>{" "}
                  <span className="rf-worker-state">{label}</span>
                </span>
                <span className="rf-worker-doing">{agent.detail}</span>
              </>
            );
            return (
              <li
                key={agent.key}
                className={`rf-worker${agent.coordinator ? " is-coordinator" : ""}${toneOf(agent) === "warning" ? " is-waiting" : ""}${hovered === agent.key ? " is-marked" : ""}`}
                data-key={agent.key}
                data-status={agent.status}
                onPointerEnter={() => setPointed(agent.key)}
                onPointerLeave={() => setPointed(null)}
              >
                {worker && god ? (
                  <Fold className="rf-line" label={line}>
                    <WorkerMore worker={worker} god={god} />
                  </Fold>
                ) : (
                  <div className="rf-line">{line}</div>
                )}
              </li>
            );
          })}
        </ul>
        {agents.length === 1 && (
          <p className="rf-workers-none">No workers yet. The coordinator brings them in.</p>
        )}
      </div>
    </section>
  );
}
