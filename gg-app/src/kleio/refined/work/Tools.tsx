// The iPhone's Tools: what a Mac spreads around its message box, in one sheet.
// One thing at a time: whatever opens from it takes its place.

import { useRef, useState } from "react";
import {
  AtIcon,
  CaretRightIcon,
  MagicWandIcon,
  PaperclipIcon,
  PlusIcon,
} from "@phosphor-icons/react";
import type { FileHit, SlashCommand } from "../../../agent";
import { Sheet } from "../Sheet";
import { ModelPicker, ModelSay, modelWords, type ModelPickerProps } from "./ModelPicker";
import type { SessionStripProps } from "./Strip";
import {
  behindCount,
  BehindList,
  CommandList,
  KindList,
  kindName,
  MemorySay,
  MentionList,
  Ring,
  SwitchButton,
  UsageSay,
  usageNow,
} from "./bits";
import { thinkingLabel } from "./thinking";
import { useUsage } from "./useUsage";

export interface ComposerTools {
  strip: SessionStripProps;
  model: ModelPickerProps;
  commands: readonly SlashCommand[];
  onCommand: (command: SlashCommand) => void;
  onHelper: () => void;
  onFile: (file: FileHit) => void;
}
type View = "tools" | "model" | "kind" | "behind" | "memory" | "usage" | "commands" | "mention";

/** "Sonnet 5.6, Medium, Autopilot on" */
function sessionWords({ strip, model }: ComposerTools): string {
  return [
    modelWords(model.models, model.currentModel),
    model.thinkingLevels.length > 0 && thinkingLabel(model.thinkingLevel),
    strip.planMode && "Plan mode",
    ...(strip.mode === "code" ? strip.switches.map((each) => each.on && `${each.name} on`) : []),
  ]
    .filter(Boolean)
    .join(", ");
}

function Line({
  name,
  onOpen,
  children,
}: {
  name: string;
  onOpen?: () => void;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <li>
      <button type="button" className="rf-tool-line" onClick={onOpen}>
        <span>{name}</span>
        <span className="rf-tool-end">
          {children}
          <CaretRightIcon size={14} aria-hidden="true" />
        </span>
      </button>
    </li>
  );
}

/** Opens Tools: the plus in the message bar, and the line under it. */
export function useTools(
  tools: ComposerTools,
  { attach, clearer }: { attach: () => void; clearer: { ready: boolean; run: () => void } },
): { plus: React.ReactElement; line: React.ReactElement; sheet: React.ReactNode } {
  const [view, setView] = useState<View | null>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const { strip, model } = tools;
  const close = (): void => {
    setView(null);
    plus.current?.focus({ preventScroll: true });
  };
  const leave = (then: () => void) => () => {
    setView(null);
    then();
  };
  // Pressing it must not put the keyboard away behind the sheet's back.
  const open = (): void => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setView("tools");
  };
  const sheets: Record<View, { label: string; tall?: boolean; body: React.ReactNode }> = {
    tools: {
      label: "Tools",
      body: (
        <ToolsList
          tools={tools}
          clearerReady={clearer.ready}
          onAttach={leave(attach)}
          onClearer={leave(clearer.run)}
          onGuide={leave(strip.onGuide)}
          onView={setView}
        />
      ),
    },
    model: { label: "Model", tall: true, body: <ModelPicker {...model} /> },
    kind: {
      label: "Kind of chat",
      body: (
        <KindList
          value={strip.kind.value}
          started={strip.kind.started}
          busy={strip.kind.busy}
          onPick={(kind) => leave(() => strip.kind.onPick(kind))()}
        />
      ),
    },
    behind: { label: "In the background", body: <BehindList {...strip.behind} /> },
    memory: { label: "Memory", body: <MemorySay {...strip.memory} /> },
    usage: { label: "Usage", body: <UsageNow provider={strip.provider} /> },
    commands: {
      label: "Commands",
      tall: true,
      body: (
        <CommandList
          commands={tools.commands}
          onPick={(command) => leave(() => tools.onCommand(command))()}
        />
      ),
    },
    mention: {
      label: "Mention",
      tall: true,
      body: (
        <MentionList
          onHelper={leave(tools.onHelper)}
          onFile={(file) => leave(() => tools.onFile(file))()}
        />
      ),
    },
  };
  const shown = view && sheets[view];
  const words = sessionWords(tools);
  return {
    plus: (
      <button
        ref={plus}
        type="button"
        className="rf-icon-btn rf-plus"
        aria-label="Tools"
        aria-haspopup="dialog"
        onClick={open}
      >
        <PlusIcon size={21} aria-hidden="true" />
      </button>
    ),
    line: (
      <button
        type="button"
        className="rf-session-line"
        aria-label={`Model and settings: ${words}`}
        aria-haspopup="dialog"
        disabled={!strip.ready}
        onClick={open}
      >
        {strip.ready ? words : ""}
      </button>
    ),
    sheet: shown && (
      <Sheet
        key={view}
        label={shown.label}
        title={view === "tools" ? null : undefined}
        tall={shown.tall}
        onClose={close}
      >
        {shown.body}
      </Sheet>
    ),
  };
}

function UsageNow({ provider }: { provider: string }): React.ReactElement {
  const usage = useUsage(provider);
  return usage ? <UsageSay usage={usage} /> : <p className="rf-panel-note">Reading it now.</p>;
}

function ToolsList({
  tools: { strip, model, commands },
  clearerReady,
  onAttach,
  onClearer,
  onGuide,
  onView,
}: {
  tools: ComposerTools;
  clearerReady: boolean;
  onAttach: () => void;
  onClearer: () => void;
  onGuide: () => void;
  onView: (view: View) => void;
}): React.ReactElement {
  const usage = useUsage(strip.provider);
  const running = behindCount(strip.behind);
  return (
    <>
      <div className="rf-tiles">
        <button type="button" className="rf-tile" onClick={onAttach}>
          <PaperclipIcon size={23} aria-hidden="true" />
          Attach
        </button>
        {commands.length > 0 && (
          <button type="button" className="rf-tile" onClick={() => onView("commands")}>
            <span className="rf-slash" aria-hidden="true">
              /
            </span>
            Commands
          </button>
        )}
        {strip.mode === "code" && (
          <button type="button" className="rf-tile" onClick={() => onView("mention")}>
            <AtIcon size={23} aria-hidden="true" />
            Mention
          </button>
        )}
        <button
          type="button"
          className="rf-tile"
          aria-label="Make it clearer"
          disabled={!clearerReady}
          onClick={onClearer}
        >
          <MagicWandIcon size={23} aria-hidden="true" />
          Clearer
        </button>
      </div>
      <ul className="rf-tool-lines">
        {model.models.length > 0 && (
          <Line name="Model" onOpen={() => onView("model")}>
            <ModelSay
              models={model.models}
              currentModel={model.currentModel}
              thinkingLevel={model.thinkingLevel}
              hasLevels={model.thinkingLevels.length > 0}
            />
          </Line>
        )}
        {strip.mode === "chat" && (
          <Line name="Kind of chat" onOpen={() => onView("kind")}>
            {kindName(strip.kind.value)}
          </Line>
        )}
        {strip.mode === "code" &&
          strip.switches.map((each) => (
            <li key={each.name} className="rf-tool-switch">
              <SwitchButton {...each} />
            </li>
          ))}
        {running > 0 && (
          <Line name="Running" onOpen={() => onView("behind")}>
            <Ring size={14} />
            {running} in the background
          </Line>
        )}
        <Line name="Memory" onOpen={() => onView("memory")}>
          <Ring part={strip.memory.percent} />
          {strip.memory.percent}%
        </Line>
        {usage && (
          <Line name="Usage" onOpen={() => onView("usage")}>
            <Ring part={usageNow(usage)} />
            {usageNow(usage)}%
          </Line>
        )}
        <Line name="Show me around" onOpen={onGuide} />
      </ul>
    </>
  );
}
