// The model picker: who it is for, every connected model, and how hard to think.
// A choice applies at once; a model that costs money asks first.

import { useEffect, useRef, useState } from "react";
import { CaretDownIcon, CheckIcon, CpuIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import type { ModelOption } from "../../../agent";
import { compactModelName, modelDisplayName } from "../../../model-name";
import { groupByProvider, providerLabel } from "../../../provider-labels";
import { providerLogo } from "../../../provider-logos";
import { isPhone } from "../../../platform";
import { Segmented } from "../Segmented";
import { thinkingAt, thinkingChoices, thinkingLabel, type ThinkingChoice } from "./thinking";

export interface HelperModel {
  model: string;
  /** Set to its own model, instead of following Kleio's. */
  pinned: boolean;
  /** The Helper is answering or reviewing. */
  locked: boolean;
  onUseModel: (modelId: string | null) => void;
}

export interface ModelPickerProps {
  models: readonly ModelOption[];
  currentModel: string;
  thinkingLevel: string | null;
  thinkingLevels: readonly string[];
  requiresThinking?: boolean;
  /** Kleio is working, so its model stays as it is. */
  busy: boolean;
  onUseModel: (modelId: string, options?: { confirmPaid?: boolean }) => void;
  onThinking: (level: string | null) => void;
  helper?: HelperModel;
}

/** "200K", "1M". */
export function sizeWords(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`;
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}K` : String(tokens);
}
/** What a model holds, when its maker says. */
const holds = (model: ModelOption | undefined): string =>
  model?.contextWindow && model.contextWindowKnown !== false ? sizeWords(model.contextWindow) : "";

export function MakerLogo({
  provider,
  size = 16,
}: {
  provider: string;
  size?: number;
}): React.ReactElement {
  const src = providerLogo(provider === "local" ? "ollama" : provider);
  return src ? (
    <img className="rf-maker-logo" src={src} width={size} height={size} alt="" />
  ) : (
    <CpuIcon size={size} aria-hidden="true" />
  );
}

/** How hard it thinks, as five bars. */
function Effort({ level }: { level: string | null }): React.ReactElement {
  const lit = thinkingAt(level);
  return (
    <span className="rf-effort" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((bar) => (
        <i key={bar} className={bar <= lit ? "is-lit" : undefined} />
      ))}
    </span>
  );
}

/** "Sonnet 5.6", and whether it costs extra. */
export function modelWords(models: readonly ModelOption[], id: string): string {
  const paid = models.find((model) => model.id === id)?.billing?.paid;
  return `${compactModelName(modelDisplayName(models, id))}${paid ? ", paid" : ""}`;
}

/** The model in use, for the button that opens the picker. */
export function ModelSay({
  models,
  currentModel,
  thinkingLevel,
  hasLevels,
}: {
  models: readonly ModelOption[];
  currentModel: string;
  thinkingLevel: string | null;
  hasLevels: boolean;
}): React.ReactElement {
  const model = models.find((m) => m.id === currentModel);
  return (
    <span className="rf-brain-say" data-level={thinkingAt(thinkingLevel)}>
      {model && <MakerLogo provider={model.provider} size={14} />}
      <span className="rf-brain-name">{modelWords(models, currentModel)}</span>
      {hasLevels && (
        <>
          <Effort level={thinkingLevel} />
          <span className="rf-brain-level">{thinkingLabel(thinkingLevel)}</span>
        </>
      )}
    </span>
  );
}

/** Opens the picker, in the message box. */
export function ModelButton({
  models,
  currentModel,
  thinkingLevel,
  hasLevels,
  ...button
}: React.ComponentProps<"button"> & React.ComponentProps<typeof ModelSay>): React.ReactElement {
  const detail = models.find((model) => model.id === currentModel)?.billing?.detail;
  return (
    <button
      type="button"
      className="rf-brain"
      disabled={models.length === 0}
      title={
        models.length === 0
          ? "No models yet. Kleio is still connecting"
          : (detail ?? "Choose the model and how hard it thinks")
      }
      aria-label={`Model: ${modelWords(models, currentModel)}${
        hasLevels ? `, thinking ${thinkingLabel(thinkingLevel).toLowerCase()}` : ""
      }`}
      {...button}
    >
      <ModelSay
        models={models}
        currentModel={currentModel}
        thinkingLevel={thinkingLevel}
        hasLevels={hasLevels}
      />
      <CaretDownIcon size={12} aria-hidden="true" />
    </button>
  );
}

function Thinking({
  choices,
  level,
  busy,
  onThinking,
}: {
  choices: readonly ThinkingChoice[];
  level: string | null;
  busy: boolean;
  onThinking: (level: string | null) => void;
}): React.ReactElement {
  const saved = Math.max(
    0,
    choices.findIndex((choice) => choice.level === level),
  );
  // What the slider shows while it is being moved; it applies once let go.
  const [tried, setTried] = useState<number | null>(null);
  const at = Math.min(tried ?? saved, choices.length - 1);
  const chosen = choices[at]!;
  const settle = (): void => {
    if (tried === null) return;
    setTried(null);
    if (chosen.level !== level) onThinking(chosen.level);
  };
  return (
    <div
      className="rf-think"
      data-level={thinkingAt(chosen.level)}
      style={{ "--at": choices.length > 1 ? at / (choices.length - 1) : 1 } as React.CSSProperties}
    >
      <div className="rf-think-say">
        <span>Thinking</span>
        <strong>{chosen.label}</strong>
        <span className="rf-when">{chosen.why}</span>
      </div>
      <div className="rf-think-track">
        <span className="rf-think-dots" aria-hidden="true">
          {choices.map((choice) => (
            <i key={choice.label} />
          ))}
        </span>
        <input
          type="range"
          min={0}
          max={choices.length - 1}
          step={1}
          value={at}
          disabled={busy || choices.length < 2}
          aria-label="Thinking"
          aria-valuetext={`${chosen.label}. ${chosen.why}`}
          onChange={(event) => setTried(Number(event.target.value))}
          onPointerUp={settle}
          onPointerCancel={settle}
          onKeyUp={settle}
          onBlur={settle}
        />
      </div>
    </div>
  );
}

function Pay({
  model,
  standardName,
  onCancel,
  onUse,
}: {
  model: ModelOption;
  standardName: string;
  onCancel: () => void;
  onUse: () => void;
}): React.ReactElement {
  return (
    <div className="rf-pay" role="group" aria-label="This costs money">
      <strong>{model.name} spends real money.</strong>
      <p>
        {model.billing?.detail} It lasts for this session only: new sessions, restarts and new
        windows go back to {standardName || "a standard model"}, and your Helper never uses it.
      </p>
      <div className="rf-acts">
        {/* The safe answer is the one Return gives. */}
        <button type="button" className="rf-quiet" autoFocus onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="rf-go" onClick={onUse}>
          Use it and pay
        </button>
      </div>
    </div>
  );
}

export function ModelPicker({
  models: all,
  currentModel,
  thinkingLevel,
  thinkingLevels,
  requiresThinking,
  busy,
  onUseModel,
  onThinking,
  helper,
}: ModelPickerProps): React.ReactElement {
  const [who, setWho] = useState<"kleio" | "helper">("kleio");
  const [words, setWords] = useState("");
  const [maker, setMaker] = useState("");
  const [asking, setAsking] = useState<ModelOption | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const forHelper = who === "helper" && helper !== undefined;
  const models = forHelper ? all.filter((model) => !model.billing?.paid) : all;
  const inUse = forHelper ? helper.model : currentModel;
  const follows = forHelper && !helper.pinned;
  const current = all.find((model) => model.id === inUse);
  const locked = busy || (forHelper && helper.locked);
  const groups = groupByProvider(models);
  const needle = words.trim().toLowerCase();
  const shown = groups
    .filter((group) => !maker || group.key === maker)
    .map((group) => ({
      ...group,
      models: group.models.filter((model) =>
        `${group.label} ${model.name}`.toLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.models.length > 0);
  const found = shown.reduce((sum, group) => sum + group.models.length, 0);
  const choices = thinkingChoices(thinkingLevels, requiresThinking ?? current?.requiresThinking);

  // Bring the model in use into view, once.
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (list.current && row)
      list.current.scrollTop = row.offsetTop - list.current.clientHeight / 2 + row.offsetHeight;
  }, [who]);

  const use = (model: ModelOption | null): void => {
    if (locked) return;
    if (forHelper) {
      helper.onUseModel(model?.id ?? null);
      return;
    }
    if (!model || model.id === currentModel) return;
    if (model.billing?.paid) setAsking(model);
    else {
      setAsking(null);
      onUseModel(model.id);
    }
  };
  const move = (event: React.KeyboardEvent): void => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const rows = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
    );
    if (rows.length === 0) return;
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const by = event.key === "ArrowDown" ? 1 : -1;
    rows[
      at === -1 ? (by === 1 ? 0 : rows.length - 1) : (at + by + rows.length) % rows.length
    ]?.focus();
  };

  return (
    <div className="rf-picker">
      {helper && (
        <Segmented
          label="Choose for"
          className="is-wide"
          options={[
            { value: "kleio", label: "Kleio" },
            { value: "helper", label: "Helper" },
          ]}
          value={who}
          onChange={(next) => {
            setWho(next);
            setAsking(null);
          }}
        />
      )}
      <div className="rf-model-now">
        {current && <MakerLogo provider={current.provider} size={20} />}
        <div>
          <strong>{follows ? "Follows Kleio" : modelDisplayName(all, inUse)}</strong>
          <span className="rf-when">
            {follows
              ? `Uses ${modelDisplayName(all, inUse)} for now`
              : [
                  current && providerLabel(current.provider),
                  holds(current) && `holds ${holds(current)}`,
                ]
                  .filter(Boolean)
                  .join(", ")}
          </span>
        </div>
      </div>
      {locked && (
        <p className="rf-panel-note">
          {busy
            ? "Kleio is working. Stop it, or wait, to switch models."
            : "Your Helper is busy. Wait for it to finish to switch its model."}
        </p>
      )}
      <label className="rf-find">
        <MagnifyingGlassIcon size={14} aria-hidden="true" />
        <input
          ref={search}
          type="search"
          data-modal-initial-focus={isPhone() ? undefined : ""}
          placeholder={`Search ${models.length} ${models.length === 1 ? "model" : "models"}`}
          aria-label="Search models"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={words}
          onChange={(event) => {
            setWords(event.target.value);
            if (list.current) list.current.scrollTop = 0;
          }}
          onKeyDown={move}
        />
        <output className="rf-sr" aria-live="polite">
          {`${found} ${found === 1 ? "model" : "models"}`}
        </output>
      </label>
      {groups.length > 1 && (
        <div className="rf-makers" role="group" aria-label="Show one maker">
          {groups.map((group) => (
            <button
              key={group.key}
              type="button"
              className="rf-maker"
              aria-label={group.label}
              title={group.label}
              aria-pressed={group.key === maker}
              onClick={() => setMaker(group.key === maker ? "" : group.key)}
            >
              <MakerLogo provider={group.provider} />
            </button>
          ))}
        </div>
      )}
      <div
        ref={list}
        className="rf-models"
        role="group"
        aria-label="Models"
        tabIndex={-1}
        onKeyDown={move}
      >
        {forHelper && !needle && !maker && (
          <ul className="rf-panel-list">
            <Pick
              name="Follow Kleio"
              note="Same model, always"
              on={follows}
              disabled={locked}
              onClick={() => use(null)}
            />
          </ul>
        )}
        {shown.map((group) => (
          <section key={group.key}>
            <h3>
              <MakerLogo provider={group.provider} size={12} />
              {group.label}
            </h3>
            <ul className="rf-panel-list">
              {group.models.map((model) => {
                // A local model that can't call tools can't do the work.
                const toolless = model.supportsTools === false;
                return (
                  <Pick
                    key={`${model.provider}:${model.id}`}
                    name={model.name}
                    note={toolless ? "Can’t use tools" : model.billing?.label}
                    warn={model.billing?.paid}
                    end={holds(model)}
                    on={!follows && model.id === inUse}
                    disabled={toolless || locked}
                    title={
                      toolless
                        ? `${model.name} can’t use tools, so it can’t work here`
                        : model.billing?.detail
                    }
                    onClick={() => use(model)}
                  />
                );
              })}
            </ul>
          </section>
        ))}
        {found === 0 && (
          <p className="rf-none">
            {models.length ? "No model by that name." : "No model is connected yet."}
          </p>
        )}
      </div>
      {asking && !locked ? (
        <Pay
          model={asking}
          standardName={
            asking.billing?.standardModel ? modelDisplayName(all, asking.billing.standardModel) : ""
          }
          onCancel={() => {
            setAsking(null);
            requestAnimationFrame(() => search.current?.focus());
          }}
          onUse={() => {
            onUseModel(asking.id, { confirmPaid: true });
            setAsking(null);
          }}
        />
      ) : forHelper ? (
        <p className="rf-panel-note">
          Your Helper gives a second opinion and checks work on Autopilot.
        </p>
      ) : (
        choices.length > 0 && (
          <Thinking choices={choices} level={thinkingLevel} busy={busy} onThinking={onThinking} />
        )
      )}
    </div>
  );
}

/** One choice in a panel, ticked when it is the one in use. */
export function Pick({
  name,
  note,
  warn = false,
  end,
  on,
  ...button
}: {
  name: string;
  note?: string;
  warn?: boolean;
  end?: string;
  on: boolean;
} & Omit<React.ComponentProps<"button">, "name">): React.ReactElement {
  return (
    <li>
      <button type="button" className="rf-panel-row is-pick" aria-pressed={on} {...button}>
        <span>{name}</span>
        {note && <span className={warn ? "rf-tag is-warn" : "rf-when"}>{note}</span>}
        {end && <span className="rf-when">{end}</span>}
        <CheckIcon size={14} aria-hidden="true" />
      </button>
    </li>
  );
}
