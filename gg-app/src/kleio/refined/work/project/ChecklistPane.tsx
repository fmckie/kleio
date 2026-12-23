// The project's health checklist: what passes, what waits, and what was found.

import { useState } from "react";
import { CheckIcon, MinusIcon } from "@phosphor-icons/react";
import type { ChecklistEntry, ChecklistSnapshot } from "../../../../agent";
import { Fold } from "../../Fold";
import { Segmented, type Segment } from "../../Segmented";
import { Ring } from "../bits";
import { Sub, Trouble, Two, ViewTitle } from "./view";
import "./kept-views.css";

export type ChecklistLoad =
  { kind: "loading" } | { kind: "error" } | { kind: "ready"; snapshot: ChecklistSnapshot };
export interface ChecklistNotice {
  id: string;
  /** Record revision present when this notice was created. */
  checkedAt: string | null;
  message: string;
}
export interface ChecklistPaneProps {
  load: ChecklistLoad;
  running: boolean;
  activeId: string | null;
  notice: ChecklistNotice | null;
  onRun: (item: ChecklistEntry) => void;
  onRetry: () => void;
}

type Filter = "all" | "review" | "findings";
const FILTERS: readonly Segment<Filter>[] = [
  { value: "all", label: "All" },
  { value: "review", label: "Needs review" },
  { value: "findings", label: "Findings" },
];

function day(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
function statusWords(item: ChecklistEntry): string {
  if (item.status === "not-applicable") return "Not applicable";
  if (item.status === "due")
    return `Review due${item.result === "issues" ? " · Findings reported" : ""}`;
  if (item.result === "issues") {
    const count = `${item.findings.length || "Some"} finding${item.findings.length === 1 ? "" : "s"} reported`;
    return item.changedSinceCheck ? `${count} · Code changed since, check again` : count;
  }
  if (item.checkedAt) return `Checked ${day(item.checkedAt)}`;
  return item.detection ? `${item.detection.summary} · Not reviewed` : "Not reviewed";
}
const waits = (item: ChecklistEntry): boolean =>
  item.status !== "passed" && item.status !== "not-applicable";

type RowState = ChecklistEntry["status"] | "checking";

function Mark({ state }: { state: RowState }): React.ReactElement {
  if (state === "checking") return <Ring size={15} />;
  if (state === "passed")
    return <CheckIcon className="rf-kept-good" size={15} aria-hidden="true" />;
  if (state === "not-applicable") return <MinusIcon size={15} aria-hidden="true" />;
  return <span className={`rf-hollow${state === "not-run" ? "" : " is-due"}`} aria-hidden="true" />;
}

function Lines({ name, lines }: { name: string; lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <>
      <h5>{name}</h5>
      <ul aria-label={name}>
        {lines.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </>
  );
}

function About({ item }: { item: ChecklistEntry }): React.ReactElement {
  return (
    <div className="rf-item-body rf-check-more">
      <p>{item.description}</p>
      {item.summary && <p>{item.summary}</p>}
      <Lines name="What was found" lines={item.findings} />
      <Lines name="What was looked at" lines={item.evidence} />
      <Lines name="Already set up" lines={item.detection?.facts ?? []} />
      {item.checkedAt && (
        <p className="rf-check-when">
          {`Last checked ${day(item.checkedAt)}`}
          {item.commit && ` at ${item.commit.slice(0, 7)}`}
          {item.uncommittedChanges && ", with changes not committed yet"}
        </p>
      )}
    </div>
  );
}

export function ChecklistPane({
  load,
  running,
  activeId,
  notice,
  onRun,
  onRetry,
}: ChecklistPaneProps): React.ReactElement {
  const [filter, setFilter] = useState<Filter>("all");
  // The last one checked here, so how it ended is said aloud once.
  const [last, setLast] = useState(activeId);
  if (activeId !== null && activeId !== last) setLast(activeId);

  if (load.kind === "loading") {
    return (
      <>
        <ViewTitle title="Checklist" />
        <p className="rf-none" role="status">
          Reading project setup…
        </p>
      </>
    );
  }
  if (load.kind === "error") {
    return (
      <>
        <ViewTitle title="Checklist" />
        <Trouble words="Couldn't read the checklist." again={onRetry} />
      </>
    );
  }

  const { items, detectionWarnings = [] } = load.snapshot;
  const left = items.filter(waits).length;
  const counted = items.filter((item) => item.status !== "not-applicable").length;
  const words = (item: ChecklistEntry): string => {
    if (activeId === item.id) return "Checking…";
    return notice?.id === item.id ? notice.message : statusWords(item);
  };
  const groups = new Map<string, ChecklistEntry[]>();
  for (const item of items) {
    if (filter === "findings" && item.result !== "issues") continue;
    if (filter === "review" && !waits(item)) continue;
    groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  }
  const said = items.find((item) => item.id === last);

  return (
    <>
      <ViewTitle
        title={left > 0 ? `${left} to check` : counted > 0 ? "All good" : "Nothing to check"}
        under={counted > 0 && `${counted - left} of ${counted} pass`}
      />
      <Segmented
        label="Checklist views"
        className="rf-check-views"
        options={FILTERS}
        value={filter}
        onChange={setFilter}
      />
      <p className="rf-sr" aria-live="polite">
        {said && `${said.title}: ${words(said)}`}
      </p>
      {detectionWarnings.length > 0 && (
        <Fold className="rf-text rf-check-warn" label="Some setup could not be inspected">
          <ul className="rf-item-body">
            {detectionWarnings.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Fold>
      )}
      {groups.size === 0 && (
        <p className="rf-none" role="status">
          {filter === "findings" ? "No recorded findings." : "No checks in this view."}
        </p>
      )}
      {[...groups].map(([group, rows]) => (
        <section key={group} aria-label={group}>
          <div className="rf-check-group">
            <Sub>{group}</Sub>
            <span className="rf-when">
              {rows.length} {rows.length === 1 ? "check" : "checks"}
            </span>
          </div>
          <ul>
            {rows.map((item) => {
              const checking = activeId === item.id;
              const state: RowState = checking
                ? "checking"
                : notice?.id === item.id
                  ? "needs-work"
                  : item.status;
              const blocked = running || item.runPrompt === null;
              const quiet = state === "passed" || state === "not-applicable";
              return (
                <li key={item.id}>
                  <Fold
                    className="rf-item"
                    label={
                      <>
                        <Mark state={state} />
                        <Two name={item.title} under={words(item)} />
                      </>
                    }
                    row={(button) => (
                      <div
                        className="rf-kept-row"
                        role="group"
                        aria-label={item.title}
                        data-state={state}
                      >
                        {button}
                        <button
                          type="button"
                          className={`rf-text${quiet ? " rf-kept-hover" : ""}`}
                          aria-label={`Check ${item.title}`}
                          aria-disabled={blocked}
                          title={
                            running
                              ? "The agent is busy"
                              : item.id === "agent-setup"
                                ? "Run /init to create or update project instructions"
                                : "Check and report, then choose what to fix"
                          }
                          onClick={() => {
                            if (!blocked) onRun(item);
                          }}
                        >
                          {checking ? "Checking…" : "Check"}
                        </button>
                      </div>
                    )}
                  >
                    <About item={item} />
                  </Fold>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
