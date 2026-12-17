import { useEffect, useRef, useState } from "react";
import { cycleThinking, type ModelOption, type ThinkingState } from "./agent";
import { modelDisplayName } from "./model-name";
import { groupByProvider } from "./provider-labels";
import { isPhone } from "./platform";
import { PaidModelConfirm } from "./placeholder/PaidModelConfirm";

// The mockup's order and labels. A level the model lacks is not shown.
const THINKING_CHOICES: readonly (readonly [string, string])[] = [
  ["off", "Off"],
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "X-High"],
  ["max", "Max"],
  ["ultra", "Ultra"],
];

export function thinkingChoices(
  levels: readonly string[],
  requiresThinking = false,
): (readonly [string, string])[] {
  if (levels.length === 0) return [];
  return THINKING_CHOICES.filter(([level]) =>
    level === "off" ? !requiresThinking : levels.includes(level),
  );
}

// The app can only cycle, so step until the level is reached. A full turn of
// the cycle without it stops back where it started, changing nothing.
export async function applyThinkingLevel(
  target: string | null,
  start: string | null,
  cycle: () => Promise<ThinkingState | null> = cycleThinking,
): Promise<boolean> {
  if (target === start) return true;
  for (let step = 0; step < THINKING_CHOICES.length; step++) {
    const result = await cycle();
    if (!result) return false;
    if (result.thinkingLevel === target) return true;
    if (result.thinkingLevel === start) return false;
  }
  return false;
}

export function ModelTrigger({
  models,
  currentModel,
  disabled,
  title,
  open,
  panelId,
  onToggle,
}: {
  models: readonly ModelOption[];
  currentModel: string;
  disabled: boolean;
  title: string;
  open: boolean;
  panelId: string;
  onToggle: (trigger: HTMLButtonElement) => void;
}): React.ReactElement {
  const reason = disabled
    ? "Can't switch models while the agent is running — cancel the run or wait for it to finish"
    : models.length === 0
      ? "No models available yet — still connecting to the agent"
      : null;
  const billing = models.find((model) => model.id === currentModel)?.billing;
  const name = modelDisplayName(models, currentModel);
  const label = billing?.paid ? `${name} · paid` : name;
  return (
    <span className="model-picker">
      <button
        type="button"
        className="model-button model-trigger"
        disabled={reason !== null}
        title={reason ?? (billing ? `${title} — ${billing.detail}` : title)}
        aria-label={`${title}: ${label}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(event) => onToggle(event.currentTarget)}
      >
        {label}
      </button>
    </span>
  );
}

export type ModelTab = "kleio" | "helper";

interface ModelPanelProps {
  id: string;
  models: readonly ModelOption[];
  currentModel: string;
  thinkingLevel: string | null;
  requiresThinking?: boolean;
  thinkingLevels: readonly string[];
  onUseModel: (modelId: string, options?: { confirmPaid?: boolean }) => void;
  onApplyThinking: (level: string | null) => void;
  /** The level being tried in the panel; undefined when it matches the saved one. */
  onPreviewThinking: (level: string | null | undefined) => void;
  onClose: () => void;
  helper?: {
    active: boolean;
    locked: boolean;
    model: string;
    pinned: boolean;
    onTabChange: (tab: ModelTab) => void;
    onUseModel: (modelId: string | null) => void;
  };
}

export function ModelPanel(props: ModelPanelProps): React.ReactElement {
  const { id, helper, onClose } = props;
  const tab = helper?.active ? "helper" : "kleio";
  const searchRef = useRef<HTMLInputElement>(null);

  // Not on the phone: a focused field raises its keyboard over the list.
  useEffect(() => {
    if (!isPhone()) searchRef.current?.focus({ preventScroll: true });
  }, []);

  // On the bubble phase, so an open Usage popover takes Escape first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function moveTab(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tabs = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    const last = event.key === "End" || (event.key !== "Home" && tab === "kleio");
    const next = tabs[last ? tabs.length - 1 : 0];
    next?.focus();
    next?.click();
  }

  return (
    <section id={id} className="model-panel" aria-label="Model">
      <header>
        <h3>Model</h3>
        {helper && (
          <div
            className="model-tabs"
            role="tablist"
            aria-label="Choose model for"
            onKeyDown={moveTab}
          >
            {(["kleio", "helper"] as const).map((target) => {
              const locked = target === "helper" && helper.locked;
              return (
                <button
                  key={target}
                  type="button"
                  role="tab"
                  id={`${id}-${target}`}
                  aria-controls={`${id}-choices`}
                  aria-selected={target === tab}
                  tabIndex={target === tab ? 0 : -1}
                  disabled={locked}
                  title={locked ? "Wait for Helper or the Autopilot review to finish" : undefined}
                  onClick={() => {
                    if (target !== tab) helper.onTabChange(target);
                  }}
                >
                  {target === "kleio" ? "Kleio" : "Helper"}
                </button>
              );
            })}
          </div>
        )}
        <span className="model-panel-meta">From connected Settings providers</span>
        <span className="model-panel-esc" aria-hidden="true">
          esc
        </span>
        <button type="button" className="model-close" aria-label="Close Model" onClick={onClose}>
          {"×"}
        </button>
      </header>
      <div
        className="model-choices"
        id={`${id}-choices`}
        role={helper ? "tabpanel" : undefined}
        aria-labelledby={helper ? `${id}-${tab}` : undefined}
      >
        <ModelChoices key={tab} {...props} searchRef={searchRef} />
      </div>
    </section>
  );
}

function ModelChoices({
  id,
  models: available,
  currentModel: mainModel,
  thinkingLevel,
  requiresThinking,
  thinkingLevels,
  onUseModel,
  onApplyThinking,
  onPreviewThinking,
  onClose,
  helper: helperTab,
  searchRef,
}: ModelPanelProps & { searchRef: React.Ref<HTMLInputElement> }): React.ReactElement {
  const helper = helperTab?.active ? helperTab : undefined;
  const models = helper ? available.filter((model) => !model.billing?.paid) : available;
  const currentModel = helper?.model ?? mainModel;
  // Following is distinct from pinning the same model Kleio uses today.
  const currentChoice = helper && !helper.pinned ? null : currentModel;
  const [query, setQuery] = useState("");
  const [candidate, setCandidate] = useState(currentChoice);
  const [pendingLevel, setPendingLevel] = useState<string | null>(thinkingLevel);
  const [confirmingPaid, setConfirmingPaid] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const useRefButton = useRef<HTMLButtonElement>(null);

  const allGroups = groupByProvider(models);
  const needle = query.trim().toLowerCase();
  const groups = allGroups
    .map((group) => ({
      ...group,
      models: group.models.filter((model) =>
        `${group.label} ${model.name}`.toLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.models.length > 0);
  const count = groups.reduce((sum, group) => sum + group.models.length, 0);

  const currentName = modelDisplayName(models, currentModel);
  const currentGroup = allGroups.find((group) =>
    group.models.some((model) => model.id === currentModel),
  );
  const candidateModel = models.find((model) => model.id === candidate);
  const candidateName = candidate === null ? "Follow Kleio" : modelDisplayName(models, candidate);
  const same = candidate === currentChoice;
  const following = same && candidate === null;
  const levelChanged = !helper && same && pendingLevel !== thinkingLevel;
  const choices =
    !helper && same
      ? thinkingChoices(thinkingLevels, requiresThinking ?? candidateModel?.requiresThinking)
      : [];

  function stage(modelId: string | null): void {
    setCandidate(modelId);
    setConfirmingPaid(false);
    // Another model's levels are not known until it is in use.
    if (!helper && modelId !== currentModel && pendingLevel !== thinkingLevel) {
      setPendingLevel(thinkingLevel);
      onPreviewThinking(undefined);
    }
  }

  function pickLevel(level: string | null): void {
    setPendingLevel(level);
    onPreviewThinking(level === thinkingLevel ? undefined : level);
  }

  function confirm(): void {
    if (same) {
      if (!levelChanged) return;
      onApplyThinking(pendingLevel);
      onClose();
      return;
    }
    if (helper) {
      if (helper.locked || (candidate !== null && !candidateModel)) return;
      helper.onUseModel(candidate);
      onClose();
      return;
    }
    if (candidate === null) return;
    // A model that spends real money still asks first, Cancel by default.
    if (candidateModel?.billing?.paid === true) {
      setConfirmingPaid(true);
      return;
    }
    onUseModel(candidate);
    onClose();
  }

  function moveRowFocus(event: React.KeyboardEvent<HTMLElement>): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
    );
    if (rows.length === 0) return;
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    const down = event.key === "ArrowDown";
    const next =
      index === -1
        ? down
          ? 0
          : rows.length - 1
        : (index + (down ? 1 : -1) + rows.length) % rows.length;
    rows[next]?.focus();
  }

  return (
    <>
      <div className="model-summary">
        <strong>
          {currentGroup
            ? `Current · ${currentName} · ${currentGroup.label}`
            : `Current · ${currentName}`}
        </strong>
        <small>{`${allGroups.length} ${allGroups.length === 1 ? "provider" : "providers"}`}</small>
      </div>
      <label className="model-search">
        Search
        <input
          ref={searchRef}
          type="search"
          aria-label="Search models or providers"
          placeholder="Models or providers"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
          onKeyDown={moveRowFocus}
        />
        <output aria-live="polite">{`${count} ${count === 1 ? "model" : "models"}`}</output>
      </label>
      <div
        ref={listRef}
        className="model-list"
        data-expanded={helper && thinkingLevels.length > 0 ? "" : undefined}
        role="group"
        aria-label="Available models"
        onKeyDown={moveRowFocus}
      >
        {helper && !needle && (
          <button
            type="button"
            className="model-option"
            aria-pressed={candidate === null}
            disabled={helper.locked}
            onClick={() => stage(null)}
          >
            <span>Follow Kleio</span>
            <small>{helper.pinned ? "" : "✓ Current"}</small>
          </button>
        )}
        {groups.map((group) => (
          <div key={group.key} className="model-group">
            <h4>{`${group.label} · ${group.models.length}`}</h4>
            {group.models.map((model) => {
              // A local model that can't call tools can't run the agent.
              const toolless = model.supportsTools === false;
              const meta = [
                model.id === currentChoice ? "✓ Current" : "",
                toolless ? "No tool calling" : "",
                model.billing?.label ?? "",
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <button
                  key={`${model.provider}:${model.id}`}
                  type="button"
                  className="model-option"
                  data-model={model.id}
                  aria-pressed={model.id === candidate}
                  disabled={toolless || helper?.locked}
                  title={
                    toolless
                      ? `${model.name} has no tool calling, so it can't run the agent`
                      : undefined
                  }
                  onClick={() => stage(model.id)}
                >
                  <span>{model.name}</span>
                  <small>{meta}</small>
                </button>
              );
            })}
          </div>
        ))}
        {count === 0 && (
          <p className="model-empty">No matching models. Try another name or provider.</p>
        )}
      </div>
      {choices.length > 0 ? (
        <div className="model-thinking">
          <div className="thinking-heading">
            <span id={`${id}-thinking-label`}>Thinking</span>
            <small id={`${id}-thinking-note`}>
              Shared with the control below · applied on confirmation
            </small>
          </div>
          <div
            className="thinking-levels"
            role="radiogroup"
            aria-labelledby={`${id}-thinking-label`}
            aria-describedby={`${id}-thinking-note`}
          >
            {choices.map(([level, label]) => (
              <label key={level} className="thinking-choice" data-level={level}>
                <input
                  type="radio"
                  name={`${id}-thinking`}
                  value={level}
                  aria-label={label}
                  checked={(pendingLevel ?? "off") === level}
                  onChange={() => pickLevel(level === "off" ? null : level)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      ) : (
        !helper &&
        !same &&
        candidateModel?.supportsThinking !== false && (
          <div className="model-thinking">
            <div className="thinking-heading">
              <span>Thinking</span>
              <small>Levels are listed for the model in use.</small>
            </div>
          </div>
        )
      )}
      {confirmingPaid && candidateModel ? (
        <PaidModelConfirm
          model={candidateModel}
          standardName={
            candidateModel.billing?.standardModel
              ? modelDisplayName(models, candidateModel.billing.standardModel)
              : undefined
          }
          onConfirm={() => {
            onUseModel(candidateModel.id, { confirmPaid: true });
            onClose();
          }}
          onCancel={() => {
            setConfirmingPaid(false);
            requestAnimationFrame(() => useRefButton.current?.focus());
          }}
        />
      ) : (
        <div className="model-review">
          <div className="model-review-copy" aria-live="polite">
            <strong>
              <span>{following ? "Following Kleio" : same ? "Current" : "Candidate"} · </span>
              {following ? currentName : candidateName}
            </strong>
            {/* Only a note the app holds for this model; none means no claim. */}
            {candidateModel?.billing && <p>{candidateModel.billing.detail}</p>}
          </div>
          <button type="button" className="model-cancel" onClick={onClose}>
            Cancel
          </button>
          <button
            ref={useRefButton}
            type="button"
            className="model-use"
            disabled={helper?.locked || (same && !levelChanged)}
            onClick={confirm}
          >
            {helper ? "Use for Helper" : levelChanged ? "Apply thinking" : "Use model"}
          </button>
        </div>
      )}
    </>
  );
}
