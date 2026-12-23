// The quiet line under the message box on a Mac: this session's switches on the left,
// how full it is and help on the right.

import { CaretDownIcon, QuestionIcon } from "@phosphor-icons/react";
import type { ChatAgentId, WorkspaceMode } from "../../../agent";
import { Popover } from "../Popover";
import {
  behindCount,
  BehindList,
  KindList,
  kindName,
  MemorySay,
  Ring,
  SwitchButton,
  UsageSay,
  usageNow,
  type Behind,
  type Memory,
  type SessionSwitch,
} from "./bits";
import { useUsage } from "./useUsage";

export interface SessionStripProps {
  mode: WorkspaceMode;
  /** Until the session has answered there is nothing to say. */
  ready: boolean;
  switches: readonly SessionSwitch[];
  behind: Behind;
  planMode: boolean;
  kind: Omit<React.ComponentProps<typeof KindList>, "onPick"> & {
    onPick: (kind: ChatAgentId) => void;
  };
  /** Where what you write goes, when this Mac does the sending. */
  destination: string | null;
  memory: Memory;
  provider: string;
  /** Specialists can be opened from the keyboard. */
  specialists: boolean;
  onGuide: () => void;
}

export function SessionStrip({
  mode,
  ready,
  switches,
  behind,
  planMode,
  kind,
  destination,
  memory,
  provider,
  specialists,
  onGuide,
}: SessionStripProps): React.ReactElement {
  const usage = useUsage(provider);
  const running = behindCount(behind);
  if (!ready) return <div className="rf-strip is-waiting" aria-hidden="true" />;
  return (
    <div className="rf-strip" role="group" aria-label="Session">
      {mode === "code" && switches.map((each) => <SwitchButton key={each.name} {...each} />)}
      {mode === "chat" && (
        <Popover
          label="Kind of chat"
          trigger={(props) => (
            <button type="button" className="rf-strip-btn" {...props}>
              {kindName(kind.value)}
              <CaretDownIcon size={12} aria-hidden="true" />
            </button>
          )}
        >
          {(close) => (
            <KindList
              value={kind.value}
              started={kind.started}
              busy={kind.busy}
              onPick={(next) => {
                close();
                kind.onPick(next);
              }}
            />
          )}
        </Popover>
      )}
      {destination && <span className="rf-strip-say">Messages go to {destination}</span>}
      {running > 0 && (
        <Popover
          label="In the background"
          size="roomy"
          trigger={(props) => (
            <button
              type="button"
              className="rf-strip-btn"
              aria-label={`${running} in the background`}
              {...props}
            >
              <Ring size={14} />
              <span>
                {running}
                <span className="rf-strip-more"> in the background</span>
              </span>
            </button>
          )}
        >
          <BehindList {...behind} />
        </Popover>
      )}
      {planMode && (
        <span className="rf-strip-say is-plan" title="Kleio looks and plans, and changes nothing">
          Plan mode
        </span>
      )}
      <span className="rf-gap" />
      <Popover
        label="Memory"
        trigger={(props) => (
          <button
            type="button"
            className="rf-strip-btn"
            aria-label={`Memory, ${memory.percent}% full`}
            title="Memory"
            {...props}
          >
            <Ring part={memory.percent} />
            {memory.percent}%
          </button>
        )}
      >
        <MemorySay {...memory} />
      </Popover>
      {usage && (
        <Popover
          label="Usage"
          trigger={(props) => (
            <button
              type="button"
              className="rf-strip-btn"
              aria-label={`Usage, ${usageNow(usage)}%`}
              title="Usage"
              {...props}
            >
              <Ring part={usageNow(usage)} />
              {usageNow(usage)}%
            </button>
          )}
        >
          <UsageSay usage={usage} />
        </Popover>
      )}
      <Popover
        label="How this works"
        trigger={(props) => (
          <button type="button" className="rf-icon-btn" aria-label="Help" title="Help" {...props}>
            <QuestionIcon size={17} aria-hidden="true" />
          </button>
        )}
      >
        {(close) => (
          <>
            <ul className="rf-keys">
              {[
                ["Send", "Return"],
                ["New line", "Shift Return"],
                ["Stop", "Esc"],
                ["Commands", "/"],
                ...(mode === "code" ? [["Mention a file", "@"]] : []),
                ...(specialists ? [["Specialists", "⌘ ⇧ L"]] : []),
              ].map(([name, key]) => (
                <li key={name}>
                  <span>{name}</span>
                  <kbd>{key}</kbd>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="rf-quiet"
              onClick={() => {
                close();
                onGuide();
              }}
            >
              Show me around
            </button>
          </>
        )}
      </Popover>
    </div>
  );
}
