// The project's tasks: run one, run all that are left, or delete one.

import { CheckIcon, XIcon } from "@phosphor-icons/react";
import type { ProjectTask } from "../../../../agent";
import { Fold } from "../../Fold";
import { Ring } from "../bits";
import { AddLine, ViewTitle } from "./view";
import "./kept-views.css";

interface Props {
  tasks: readonly ProjectTask[];
  /** Kleio is working, on a task or in the chat. */
  running: boolean;
  onRun: (id: string) => void;
  onRunAll: () => void;
  onDelete: (id: string) => void;
  /** Puts words in the message box. */
  fill: (words: string) => void;
}

const STATUS: Record<ProjectTask["status"], string> = {
  pending: "Pending",
  "in-progress": "Running",
  done: "Done",
};
const BUSY = "Kleio is working. You can do this when it finishes.";

function Mark({ status }: { status: ProjectTask["status"] }): React.ReactElement {
  if (status === "done") return <CheckIcon size={15} aria-hidden="true" />;
  if (status === "in-progress") return <Ring size={15} />;
  return <span className="rf-hollow" aria-hidden="true" />;
}

export function TasksView({
  tasks,
  running,
  onRun,
  onRunAll,
  onDelete,
  fill,
}: Props): React.ReactElement {
  const left = tasks.filter((task) => task.status !== "done").length;
  const ask = <AddLine onClick={() => fill("Add a task to ")}>Ask for a task</AddLine>;
  if (tasks.length === 0) {
    return (
      <>
        <ViewTitle title="No tasks yet" under="Ask for one, then run it here." />
        {ask}
      </>
    );
  }
  return (
    <>
      <ViewTitle
        title={left > 0 ? `${left} to do` : "All done"}
        under={`${tasks.length - left} of ${tasks.length} finished`}
      >
        <button
          type="button"
          className="rf-text"
          disabled={running || left === 0}
          title={
            left === 0 ? "Nothing left to run" : running ? BUSY : "Run each one in its own new chat"
          }
          onClick={onRunAll}
        >
          Run all
        </button>
      </ViewTitle>
      <ul>
        {tasks.map((task) => (
          <li key={task.id}>
            <Fold
              className="rf-item"
              label={
                <>
                  <Mark status={task.status} />
                  <span className="rf-item-name">
                    <span className={`rf-strike${task.status === "done" ? " is-done" : ""}`}>
                      {task.title}
                    </span>
                  </span>
                  <span className="rf-sr">{`, ${STATUS[task.status]}`}</span>
                </>
              }
              row={(button) => (
                <div className="rf-kept-row">
                  {button}
                  {task.status !== "done" && (
                    <button
                      type="button"
                      className="rf-text"
                      aria-label={`Run ${task.title}`}
                      disabled={running}
                      title={running ? BUSY : "Run this in a new chat"}
                      onClick={() => onRun(task.id)}
                    >
                      Run
                    </button>
                  )}
                  <button
                    type="button"
                    className="rf-icon-btn rf-kept-hover"
                    aria-label={`Delete ${task.title}`}
                    title="Delete"
                    onClick={() => onDelete(task.id)}
                  >
                    <XIcon size={13} aria-hidden="true" />
                  </button>
                </div>
              )}
            >
              <p className="rf-item-body rf-kept-words">{task.prompt}</p>
            </Fold>
          </li>
        ))}
      </ul>
      {ask}
    </>
  );
}
