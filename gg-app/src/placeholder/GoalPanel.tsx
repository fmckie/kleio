import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CaretDownIcon, PauseIcon, PencilSimpleIcon, PlayIcon } from "@phosphor-icons/react";
import { updateGoal, type GoalContextItem, type GoalStateInfo, type ModelOption } from "../agent";
import type { LiveToolEntry } from "../live-tools";
import type { Item } from "../transcript-item";
import { Modal } from "../Modal";
import { KleioMenu } from "../kleio/KleioChrome";
import { Segmented } from "../kleio/refined/Segmented";
import { isPhone } from "../platform";
import { GoalContextField, GoalInstructionsField, type ContextPick } from "./GoalForm";
import { GoalFinish } from "./GoalFinish";
import { GoalMark, MARK_OF, StatusPill } from "./StatusPill";
import { goalStatusOf, lastRunOf } from "./goal-status";
import {
  FINISH_SETTLE_MS,
  goalFinishOf,
  goalIsQuiet,
  openStretch,
  type GoalFinish as GoalFinishScore,
  type GoalRun,
} from "./goal-finish";
import {
  EMPTY_TALLY,
  blockingAsk,
  coordinatorAtWork,
  describeTally,
  tallyGoal,
  workerPhase,
  type GoalTally,
} from "./goal-progress";
import { COORDINATOR_KEY, collectWorkers, type WorkerGroup } from "./worker-status";
import "../kleio/refined/refined.css";
import "../kleio/refined/work/goal.css";

export type GoalView = "chat" | "workers";

type GoalRunState = "running" | "paused" | "stopped";

/** What the goal's pause control says, by what the goal is doing. */
const PAUSE_LABEL: Readonly<Record<GoalRunState, string>> = {
  running: "Pause the goal",
  paused: "Resume the goal",
  stopped: "Not running. Carry the goal on",
};

/** The words on the control itself; a running goal's is only its mark. */
const PAUSE_SHOWN: Readonly<Record<GoalRunState, string | null>> = {
  running: null,
  paused: "Resume the goal",
  stopped: "Carry the goal on",
};

/**
 * The goal's settings: standing instructions and attached folders and files.
 * The coordinator picks the change up on its next step. The fork's take on
 * upstream's GoalSettingsModal, opened as New goal's dialog in the
 * refined look (goal.css).
 */
function GoalSettings({
  context: initialContext,
  instructions: initialInstructions,
  busy,
  onClose,
  onSaved,
}: {
  context: readonly GoalContextItem[];
  instructions: string;
  /** The goal is working: changes wait until it's paused or idle. */
  busy: boolean;
  onClose: () => void;
  onSaved: (next: { context: GoalContextItem[]; instructions: string }) => void;
}): React.ReactElement {
  const [context, setContext] = useState<ContextPick[]>(() =>
    initialContext.map((c) => ({ path: c.path, kind: c.kind })),
  );
  const [instructions, setInstructions] = useState(initialInstructions);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed =
    instructions.trim() !== initialInstructions.trim() ||
    context.length !== initialContext.length ||
    context.some((c, i) => c.path !== initialContext[i]?.path);

  async function save(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const next = await updateGoal({
        context: context.map((c) => c.path),
        instructions: instructions.trim(),
      });
      onSaved(next);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  return (
    <form
      className="goal-form rf-goal-form"
      aria-label="Goal settings"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <GoalInstructionsField
        placeholder="None yet. Add rules for the whole goal."
        value={instructions}
        onChange={setInstructions}
        disabled={saving || busy}
      />
      <GoalContextField
        value={context}
        onChange={setContext}
        disabled={saving || busy}
        onError={setError}
      />
      <span className="rf-goal-form-note">
        {busy
          ? "The goal is working. Pause it to change its settings."
          : "The coordinator picks up the change on its next step."}
      </span>
      {error && (
        <p role="alert" className="goal-form-error">
          {error}
        </p>
      )}
      <span className="goal-form-actions">
        <button type="button" className="rf-text" onClick={onClose}>
          Cancel
        </button>{" "}
        <button type="submit" className="rf-go" disabled={!changed || saving || busy}>
          {saving ? "Saving…" : "Save"}
        </button>
      </span>
    </form>
  );
}

/**
 * The fork's take on upstream's goal chrome: the goal's name and phase, the
 * Chat | Workers switch and the workers' tally once it has started, pause and
 * resume, the question it's blocked on, the goal's settings, and the model its
 * workers run on (upstream's footer picker). One quiet line under the page's
 * head (goal.css); a narrow window starts its controls on a second.
 */
export function GoalPanel({
  goal,
  view,
  onViewChange,
  needsAnswer = false,
  models,
  onSelectWorkerModel,
  items = [],
  groups = [],
  running = false,
  liveTools = [],
  transcriptEpoch = 0,
  runs = [],
  onPauseChange,
  onSaved,
  onFinish,
}: {
  goal: GoalStateInfo;
  /** Null while the goal is still being briefed: there is no Workers view yet. */
  view: GoalView | null;
  onViewChange: (view: GoalView) => void;
  /** A question waits on the user (the Chat switch says so). */
  needsAnswer?: boolean;
  models: readonly ModelOption[];
  /** Null follows the coordinator's own model. */
  onSelectWorkerModel: (modelId: string | null) => void;
  /** The transcript, for the question the coordinator is blocked on. */
  items?: readonly Item[];
  /** The transcript's sub-agent groups, for the workers' tally. */
  groups?: readonly WorkerGroup[];
  running?: boolean;
  liveTools?: readonly LiveToolEntry[];
  /** Bumped each time the transcript reloads: reloaded rows get new keys. */
  transcriptEpoch?: number;
  /** Every run of this goal seen live, for the finish card. */
  runs?: readonly GoalRun[];
  /** Pause (true) or resume (false); only for a started goal. */
  onPauseChange?: (paused: boolean) => void;
  /** After the settings were saved, with what the sidecar stored. */
  onSaved?: (next: { context: GoalContextItem[]; instructions: string }) => void;
  /** The finish shown over the Workers view, and null when it comes down. */
  onFinish?: (finish: GoalFinishScore | null) => void;
}): React.ReactElement {
  const modelId = useId();
  const current = goal.critterModel ?? "";
  const active = view !== null;
  const [settingsOpen, setSettingsOpen] = useState(false);

  // The tally: workers working now, tasks done and failed so far. Counting
  // starts afresh for each goal and each transcript reload (reloaded rows get
  // new keys, which would count every worker again).
  const tallySource = `${active ? goal.id : ""}:${transcriptEpoch}`;
  const workers = useMemo(() => (active ? collectWorkers(groups) : []), [active, groups]);
  const tallyInput = useMemo(
    () =>
      active
        ? [
            ...workers.map((worker) => ({
              key: worker.key,
              phase: workerPhase(worker.status),
            })),
            // The coordinator itself, while it does hands-on work.
            ...(running && coordinatorAtWork(liveTools)
              ? [{ key: COORDINATOR_KEY, phase: "working" as const }]
              : []),
          ]
        : [],
    [active, workers, running, liveTools],
  );
  const [tallyState, setTallyState] = useState<{ source: string; tally: GoalTally }>({
    source: "",
    tally: EMPTY_TALLY,
  });
  useEffect(() => {
    setTallyState((prev) => {
      const base = prev.source === tallySource ? prev.tally : EMPTY_TALLY;
      const tally = tallyGoal(base, tallyInput);
      return prev.source === tallySource && tally === prev.tally
        ? prev
        : { source: tallySource, tally };
    });
  }, [tallySource, tallyInput]);
  const tally =
    tallyState.source === tallySource ? tallyState.tally : tallyGoal(EMPTY_TALLY, tallyInput);

  const runState: GoalRunState = goal.paused
    ? "paused"
    : running || tally.working > 0
      ? "running"
      : "stopped";

  // Blocked on a question: said over the Workers view until the user has been
  // to the chat while it waited (seen), then only by the Chat switch.
  const ask = useMemo(() => (active ? blockingAsk(items) : null), [active, items]);
  const [seenAsks, setSeenAsks] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!ask || view !== "chat") return;
    setSeenAsks((seen) => (seen.has(ask.id) ? seen : new Set([...seen, ask.id])));
  }, [ask, view]);
  const askNotice = view === "workers" && ask && !seenAsks.has(ask.id) ? ask : null;

  // A stretch of work finished (nothing left going, and it stayed that way a
  // moment): its score over the Workers view. It comes down when closed, when
  // the user goes to the chat, or when work starts again. Only runs seen live
  // count, so a reopened window shows none.
  const [closedAt, setClosedAt] = useState(0);
  const [finish, setFinish] = useState<GoalFinishScore | null>(null);
  const stretch = useMemo(
    () => (active ? openStretch(runs, goal.id, closedAt) : []),
    [active, runs, goal.id, closedAt],
  );
  const quiet =
    stretch.length > 0 &&
    goalIsQuiet({ paused: goal.paused === true, running, waitingOnUser: needsAnswer, workers });
  const groupsRef = useRef(groups);
  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);
  useEffect(() => {
    if (!quiet) return;
    const timer = window.setTimeout(() => {
      const last = stretch[stretch.length - 1];
      if (last) setClosedAt(last.endedAt);
      setFinish(goalFinishOf(stretch, groupsRef.current));
    }, FINISH_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [quiet, stretch]);
  useEffect(() => {
    if (finish && (running || view === "chat")) setFinish(null);
  }, [finish, running, view]);
  // What the coordinator is doing right now, for the status pill.
  const lastRun = useMemo(
    () => (active ? lastRunOf(runs, goal.id, items) : null),
    [active, runs, goal.id, items],
  );
  const status = useMemo(
    () =>
      active
        ? goalStatusOf({
            running,
            paused: goal.paused === true,
            waitingOnUser: needsAnswer,
            liveTools,
            workers,
            lastRun,
          })
        : null,
    [active, running, goal.paused, needsAnswer, liveTools, workers, lastRun],
  );

  const shownFinish =
    view === "workers" && !askNotice && finish?.goalId === goal.id ? finish : null;
  // The Workers view ends the stage on it and sets up its stele.
  useEffect(() => {
    if (!onFinish) return;
    onFinish(shownFinish);
    return () => onFinish(null);
  }, [onFinish, shownFinish]);

  const phone = isPhone();
  // Over the workers the live line (on the phone, the coordinator's row) says how
  // the goal stands; over the chat the bar says it when it isn't simply at work.
  const stands = status && view === "chat" && status.tone !== "work" ? status : null;
  const title = (
    <>
      <strong className="rf-goal-name">{goal.name}</strong>
      <span className="rf-goal-how">
        {(phone || view !== "workers") && (
          <GoalMark tone={status ? MARK_OF[status.tone] : running ? "active" : "neutral"} />
        )}
        {stands && (
          <span className={stands.tone === "ask" ? "rf-goal-you" : undefined}>
            {stands.headline}
          </span>
        )}
        <span className={stands ? "rf-sr" : "rf-goal-phase"}>
          {active ? "Underway" : "Briefing"}
        </span>
        {active && (
          <span role="status" className="rf-goal-tally">
            {describeTally(tally)}
          </span>
        )}
      </span>
    </>
  );
  const views = view && (
    <Segmented<GoalView>
      label="Goal view"
      className="rf-goal-views"
      value={view}
      onChange={onViewChange}
      options={[
        {
          value: "chat",
          label: needsAnswer ? <span className="rf-goal-you">Chat (waiting for you)</span> : "Chat",
        },
        { value: "workers", label: "Workers" },
      ]}
    />
  );
  const shown = PAUSE_SHOWN[runState];
  const pause = active && onPauseChange && (
    <button
      type="button"
      className={shown ? "rf-text rf-goal-resume" : "rf-icon-btn"}
      aria-pressed={runState === "paused"}
      aria-label={PAUSE_LABEL[runState]}
      title={PAUSE_LABEL[runState]}
      onClick={() => onPauseChange(runState === "running")}
    >
      {shown ? <PlayIcon size={16} aria-hidden /> : <PauseIcon size={18} aria-hidden />}
      {shown}
    </button>
  );
  const settings = (
    <button
      type="button"
      className="rf-icon-btn"
      aria-haspopup="dialog"
      aria-label="Goal settings"
      title="Goal settings"
      onClick={() => setSettingsOpen((open) => !open)}
    >
      <PencilSimpleIcon size={18} aria-hidden />
    </button>
  );
  const modelLabel = <label htmlFor={modelId}>Workers&apos; model</label>;
  const modelSelect = (
    <select
      id={modelId}
      value={current}
      onChange={(event) => onSelectWorkerModel(event.target.value || null)}
    >
      <option value="">Same as the coordinator</option>
      {current && !models.some((m) => m.id === current) && (
        <option value={current}>{current}</option>
      )}
      {/* Workers run in parallel and unwatched: the sidecar refuses paid tiers. */}
      {models
        .filter((model) => model.billing?.paid !== true)
        .map((model) => (
          <option key={`${model.provider}:${model.id}`} value={model.id}>
            {model.name}
          </option>
        ))}
    </select>
  );
  const settingsForm = (
    <GoalSettings
      context={goal.context ?? []}
      instructions={goal.instructions ?? ""}
      busy={running}
      onClose={() => setSettingsOpen(false)}
      onSaved={(next) => onSaved?.(next)}
    />
  );

  const modelField = (
    <span className="rf-goal-select">
      {modelSelect}
      <CaretDownIcon size={12} aria-hidden />
    </span>
  );

  // The phone keeps the bar to one row: the goal, its views and a "⋯" that
  // holds Pause, Goal settings and the Workers' model. The finish card scrolls
  // with the Workers (WorkerList.tsx) rather than pushing the courtyard off.
  return (
    <div className="goal-panel rf-goal">
      <div className="rf-goal-bar" role="group" aria-label="Goal">
        <div className="rf-goal-title">{title}</div>
        {views}
        {phone ? (
          <KleioMenu
            label="Goal actions"
            items={[
              ...(active && onPauseChange
                ? [
                    {
                      label: PAUSE_LABEL[runState],
                      onSelect: () => onPauseChange(runState === "running"),
                    },
                  ]
                : []),
              { label: "Goal settings", onSelect: () => setSettingsOpen(true) },
            ]}
            extra={
              <div className="rf-goal-model is-menu">
                {modelLabel}
                {modelField}
              </div>
            }
          />
        ) : (
          <div className="rf-goal-tools">
            <span className="rf-goal-model">
              {modelLabel}
              {modelField}
            </span>
            <span className="rf-goal-acts">
              {pause}
              {settings}
            </span>
          </div>
        )}
      </div>
      {status && view === "workers" && (
        <div className="rf-goal-status">
          <StatusPill status={status} />
        </div>
      )}
      {askNotice && (
        <div className="rf-goal-ask" role="status">
          <p>
            <strong>The coordinator needs you: </strong>
            {askNotice.question}
            {askNotice.more > 0 && (
              <span className="rf-goal-ask-more">
                {askNotice.more === 1
                  ? " And 1 more question."
                  : ` And ${askNotice.more} more questions.`}
              </span>
            )}
          </p>
          <button type="button" className="rf-go" onClick={() => onViewChange("chat")}>
            Answer in Chat
          </button>
        </div>
      )}
      {shownFinish && !phone && (
        <GoalFinish
          finish={shownFinish}
          onShowChat={() => onViewChange("chat")}
          onClose={() => setFinish(null)}
        />
      )}
      {settingsOpen && (
        <Modal
          title="Goal settings"
          className="goal-form-modal rf-goal-edit"
          onClose={() => setSettingsOpen(false)}
        >
          {settingsForm}
        </Modal>
      )}
    </div>
  );
}
