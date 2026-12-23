// The helpers of a turn: their faces and how many are done, opening to their stage and their rows.

import { useEffect, useMemo, useState } from "react";
import { LaneMount } from "../../../olympus/LaneMount";
import { agentTypeOf, godOf } from "../../../olympus/gods";
import { OlympusRows, rowState } from "../../../olympus/OlympusRows";
import type { Item } from "../../../transcript-item";
import { Fold } from "../Fold";
import "./thread.css";

type Group = Extract<Item, { kind: "subagent_group" }>;

const OPEN_KEY = "kleio-helpers-open";
const HEADS = 6;
/** As long as the fold takes to shut (refined.css). */
const SHUT_MS = 300;

function kept(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}
function keep(open: boolean): void {
  try {
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // Storage is off: it stays as chosen until the window closes.
  }
}

/** "4 helpers, 3 finished", with whatever else became of them. */
export function helpersWords(group: Pick<Group, "agents" | "aborted">): string {
  const looks = group.agents.map((agent) => rowState(agent, group.aborted === true).look);
  const count = (look: string): number => looks.filter((l) => l === look).length;
  const all = looks.length;
  const said = [`${all} helper${all === 1 ? "" : "s"}`];
  const done = count("done");
  if (done === all) return `${said[0]}, ${all === 1 ? "finished" : "all finished"}`;
  if (done > 0) said.push(`${done} finished`);
  if (count("run") > 0 && done === 0) said.push("at work");
  if (count("fail") > 0) said.push(`${count("fail")} failed`);
  if (count("stop") > 0) said.push(`${count("stop")} stopped`);
  return said.join(", ");
}

export function Helpers({ item }: { item: Group }): React.ReactElement | null {
  // Only helpers this window saw at work have a stage; the rest have their rows.
  const live = item.agents.some((agent) => agent.startedAt !== undefined);
  const [open, setOpen] = useState(() => live && kept());
  const [staged, setStaged] = useState(open);
  if (open && !staged) setStaged(true);
  // A god's card stands taller than the stage, so once the fold has opened it clips nothing.
  const [settled, setSettled] = useState(open);
  if (!open && settled) setSettled(false);
  // The stage goes once the fold has shut over it, so nothing is drawn unseen.
  useEffect(() => {
    const timer = setTimeout(() => (open ? setSettled(true) : setStaged(false)), SHUT_MS);
    return () => clearTimeout(timer);
  }, [open]);
  const group = useMemo(() => [item], [item]);
  if (item.agents.length === 0) return null;
  const faces = item.agents.slice(0, HEADS);
  return (
    <div className={`rf-working rf-helpers${settled ? " is-settled" : ""}`}>
      <Fold
        className="rf-line"
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (live) keep(next);
        }}
        label={
          <>
            <span className="rf-heads" aria-hidden="true">
              {faces.map((agent) => (
                <img
                  key={agent.toolCallId}
                  className={rowState(agent, item.aborted === true).live ? "is-on" : undefined}
                  src={godOf(agentTypeOf(agent)).cameo}
                  alt=""
                />
              ))}
            </span>
            <span className="rf-line-say">{helpersWords(item)}</span>
          </>
        }
      >
        {live && staged && <LaneMount items={group} />}
        <OlympusRows agents={item.agents} aborted={item.aborted} />
      </Fold>
    </div>
  );
}
