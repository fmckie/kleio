// Small things the message box, its strip and the iPhone's Tools sheet share.

import { useEffect, useMemo, useState } from "react";
import { FileTextIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import {
  killTask,
  searchFiles,
  type BackgroundTask,
  type ChatAgentId,
  type FileHit,
  type SlashCommand,
  type SubscriptionUsageWindow,
} from "../../../agent";
import { isPhone } from "../../../platform";
import { nextRunLabel } from "../../../schedule-labels";
import { describeSchedule, type ActiveSchedule } from "../../../scheduleCommand";
import { fullResetLabel } from "../../../usage-display";
import { Pick, sizeWords } from "./ModelPicker";
import type { Usage } from "./useUsage";

/** How full something is, drawn as a ring; with no `part`, a ring that turns. */
export function Ring({ part, size = 16 }: { part?: number; size?: number }): React.ReactElement {
  const turning = part === undefined;
  return (
    <span className={`rf-ring${turning ? " is-turning" : ""}`} aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" strokeWidth={2.6}>
        <circle cx="10" cy="10" r="8" />
        <circle
          cx="10"
          cy="10"
          r="8"
          pathLength="100"
          strokeDasharray={`${turning ? 30 : Math.max(0, Math.min(100, part))} 100`}
          transform="rotate(-90 10 10)"
        />
      </svg>
    </span>
  );
}

function Gauge({ part, label }: { part: number; label: string }): React.ReactElement {
  return (
    <div
      className="rf-gauge"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={part}
      aria-valuetext={`${part}%`}
    >
      <span style={{ width: `${part}%` }} />
    </div>
  );
}

export interface SessionSwitch {
  name: string;
  on: boolean;
  disabled: boolean;
  why: string;
  flip: () => void;
}

export function SwitchButton({ name, on, disabled, why, flip }: SessionSwitch): React.ReactElement {
  return (
    <button
      type="button"
      role="switch"
      className="rf-strip-btn"
      aria-checked={on}
      disabled={disabled}
      title={why}
      onClick={flip}
    >
      <span className="rf-mini" aria-hidden="true" />
      <span className="rf-strip-name">{name}</span>
    </button>
  );
}

// ── In the background ──
function firstLine(text: string): string {
  return text.split("\n")[0] ?? text;
}
function runningFor(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "Just started";
  if (minutes < 60) return `Running for ${minutes} min`;
  return `Running for ${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

export interface Behind {
  tasks: readonly BackgroundTask[];
  schedules: readonly ActiveSchedule[];
  onStopSchedule: (id: string) => void;
}
/** How many are at it now. What has ended is only listed beside them. */
export const behindCount = ({ tasks, schedules }: Behind): number =>
  tasks.filter((task) => task.exitCode === null).length + schedules.length;

export function BehindList({ tasks, schedules, onStopSchedule }: Behind): React.ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <ul className="rf-panel-list">
      {tasks.map((task) => {
        const running = task.exitCode === null;
        const name = firstLine(task.command);
        return (
          <li key={task.id} className="rf-panel-line is-tall">
            <span className="rf-two" title={`${task.command} (process ${task.pid})`}>
              <strong>{name}</strong>
              <span>
                {running
                  ? runningFor(now - task.startedAt)
                  : task.exitCode === 0
                    ? "Finished"
                    : `Ended with code ${task.exitCode}`}
              </span>
            </span>
            {running && (
              <button
                type="button"
                className="rf-quiet"
                aria-label={`Stop ${name}`}
                onClick={() => void killTask(task.id)}
              >
                Stop
              </button>
            )}
          </li>
        );
      })}
      {schedules.map((schedule) => {
        const name = firstLine(schedule.prompt);
        return (
          <li key={schedule.id} className="rf-panel-line is-tall">
            <span className="rf-two" title={schedule.prompt}>
              <strong>{name}</strong>
              <span>
                {describeSchedule(schedule)}
                {schedule.runCount !== null &&
                  `, ${schedule.runsCompleted} of ${schedule.runCount} done`}
                {`, next ${nextRunLabel(schedule.nextRunAt, now)}`}
              </span>
            </span>
            <button
              type="button"
              className="rf-quiet"
              aria-label={`Stop ${name}`}
              onClick={() => onStopSchedule(schedule.id)}
            >
              Stop
            </button>
          </li>
        );
      })}
      {tasks.length + schedules.length === 0 && (
        <li className="rf-none">Nothing is running now.</li>
      )}
    </ul>
  );
}

// ── Memory and usage ──
export interface Memory {
  /** 0 until a turn has ended. */
  percent: number;
  used: number;
  size: number;
}
export function MemorySay({ percent, used, size }: Memory): React.ReactElement {
  return (
    <>
      <div className="rf-panel-line">
        <span>This conversation</span>
        <span className="rf-when">
          {percent > 0 && size > 0 ? `${sizeWords(used)} of ${sizeWords(size)}` : `${percent}%`}
        </span>
      </div>
      <Gauge part={percent} label="This conversation" />
      <p className="rf-panel-note">
        {percent > 0
          ? "Measured when the last turn ended. When it fills up, Kleio sums up the start to make room."
          : "No reading yet. It is measured when a turn ends."}
      </p>
    </>
  );
}

const usageName = (window: SubscriptionUsageWindow): string =>
  window.kind === "weekly" ? "This week" : window.label;
const usedPart = (window: SubscriptionUsageWindow): number =>
  Math.round(Math.min(100, Math.max(0, window.usedPercent)));
/** The one that runs out first today, for the ring. */
export function usageNow({ snapshot }: Usage): number {
  return usedPart(
    snapshot.windows.find((window) => window.kind === "current") ?? snapshot.windows[0]!,
  );
}
export function UsageSay({ usage }: { usage: Usage }): React.ReactElement {
  return (
    <>
      {usage.snapshot.windows.map((window) => (
        <div key={window.label} className="rf-use">
          <div className="rf-panel-line">
            <span>{usageName(window)}</span>
            <span className="rf-when">{usedPart(window)}%</span>
          </div>
          <Gauge part={usedPart(window)} label={usageName(window)} />
          <p className="rf-panel-note">{fullResetLabel(window.resetsAt, usage.now)}</p>
        </div>
      ))}
      <p className="rf-panel-note">
        {`Your ${usage.snapshot.displayName} plan.`}
        {usage.snapshot.stale && " Last known: it can’t be read right now."}
      </p>
    </>
  );
}

// ── Kinds of chat ──
const KINDS: readonly { value: ChatAgentId; name: string; why: string }[] = [
  { value: "general", name: "General", why: "Anything at all" },
  { value: "research", name: "Research", why: "Looks things up, with sources" },
  { value: "therapist", name: "Therapist", why: "Listens first" },
];
export const kindName = (kind: ChatAgentId | undefined): string =>
  KINDS.find((k) => k.value === (kind ?? "general"))?.name ?? "General";

export function KindList({
  value: kind,
  started,
  busy,
  onPick,
}: {
  value: ChatAgentId | undefined;
  /** It has messages, so another kind is another chat. */
  started: boolean;
  busy: boolean;
  onPick: (kind: ChatAgentId) => void;
}): React.ReactElement {
  return (
    <>
      <ul className="rf-panel-list">
        {KINDS.map(({ value, name, why }) => (
          <Pick
            key={value}
            name={name}
            note={why}
            on={value === (kind ?? "general")}
            disabled={busy}
            onClick={() => onPick(value)}
          />
        ))}
      </ul>
      {(busy || started) && (
        <p className="rf-panel-note">
          {busy
            ? "Kleio is working. Stop it, or wait, to start another kind of chat."
            : "Another kind opens as a new chat. This one stays saved."}
        </p>
      )}
    </>
  );
}

// ── What goes into a message ──
function Finder({
  label,
  words,
  onWords,
}: {
  label: string;
  words: string;
  onWords: (words: string) => void;
}): React.ReactElement {
  return (
    <label className="rf-find">
      <MagnifyingGlassIcon size={14} aria-hidden="true" />
      <input
        type="search"
        data-modal-initial-focus={isPhone() ? undefined : ""}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={words}
        onChange={(event) => onWords(event.target.value)}
      />
    </label>
  );
}

function Row({
  name,
  why,
  icon,
  onClick,
}: {
  name: string;
  why?: string;
  icon?: React.ReactNode;
  onClick: () => void;
}): React.ReactElement {
  return (
    <li>
      <button type="button" className="rf-panel-row" title={why} onClick={onClick}>
        {icon}
        <span className="rf-row-name">{name}</span>
        {why && <span className="rf-when">{why}</span>}
      </button>
    </li>
  );
}

export function CommandList({
  commands,
  onPick,
}: {
  commands: readonly SlashCommand[];
  onPick: (command: SlashCommand) => void;
}): React.ReactElement {
  const [words, setWords] = useState("");
  const needle = words.trim().toLowerCase().replace(/^\//, "");
  const shown = useMemo(
    () =>
      commands.filter((c) =>
        [c.name, c.description, ...c.aliases].join(" ").toLowerCase().includes(needle),
      ),
    [commands, needle],
  );
  return (
    <>
      <Finder label="Search commands" words={words} onWords={setWords} />
      <ul className="rf-panel-list is-long">
        {shown.map((command) => (
          <Row
            key={command.name}
            name={`/${command.name}`}
            why={command.description}
            onClick={() => onPick(command)}
          />
        ))}
        {shown.length === 0 && <li className="rf-none">No command by that name.</li>}
      </ul>
    </>
  );
}

export function MentionList({
  onHelper,
  onFile,
}: {
  onHelper: () => void;
  onFile: (file: FileHit) => void;
}): React.ReactElement {
  const [words, setWords] = useState("");
  const [files, setFiles] = useState<FileHit[] | null>(null);
  const needle = words.trim().replace(/^@/, "");
  useEffect(() => {
    let away = false;
    const timer = window.setTimeout(() => {
      void searchFiles(needle).then((found) => {
        if (!away) setFiles(found);
      });
    }, 80);
    return () => {
      away = true;
      window.clearTimeout(timer);
    };
  }, [needle]);
  return (
    <>
      <Finder label="Search files" words={words} onWords={setWords} />
      <ul className="rf-panel-list is-long">
        {"@help".includes(`@${needle.toLowerCase()}`) && (
          <Row name="Your Helper" why="A second opinion" onClick={onHelper} />
        )}
        {files?.map((file) => (
          <Row
            key={file.path}
            name={file.name}
            why={file.path.slice(0, file.path.length - file.name.length).replace(/\/$/, "")}
            icon={<FileTextIcon size={16} aria-hidden="true" />}
            onClick={() => onFile(file)}
          />
        ))}
        {files?.length === 0 && needle && <li className="rf-none">No file by that name.</li>}
      </ul>
    </>
  );
}
