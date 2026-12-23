// This project, one view at a time: what has changed, its branches, issues and pull
// requests, your notes, its tasks and its checklist. Beside a chat, what Kleio
// remembers. On the Mac it is the right side; on the iPhone a sheet.

import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  GitBranchIcon,
  GithubLogoIcon,
  ListBulletsIcon,
  ListChecksIcon,
  NotePencilIcon,
} from "@phosphor-icons/react";
import type { GitHubCI, ProjectTask } from "../../../../agent";
import { CIIndicator } from "../../../../CIIndicator";
import { isPhone } from "../../../../platform";
import { Emblem } from "../../Emblem";
import { rise } from "../../rise";
import { Segmented, type Segment } from "../../Segmented";
import { SideDock, SideKeepButton, type SideDockControl } from "../../SideDock";
import { Sheet } from "../../Sheet";
import { useGitDesk, useGitRead, type Issues, type Pulls } from "./git";
import type { ChecklistPaneProps } from "./ChecklistPane";
import { NotesView } from "./NotesView";
import { TasksView } from "./TasksView";
import "../side/head.css";
import "./project.css";

const ChangesView = lazy(() => import("./ChangesView").then((m) => ({ default: m.ChangesView })));
const BranchesView = lazy(() =>
  import("./BranchesView").then((m) => ({ default: m.BranchesView })),
);
const IssuesView = lazy(() => import("./IssuesView").then((m) => ({ default: m.IssuesView })));
const PullsView = lazy(() => import("./PullsView").then((m) => ({ default: m.PullsView })));
const ChecklistPane = lazy(() =>
  import("./ChecklistPane").then((m) => ({ default: m.ChecklistPane })),
);
const MemoryView = lazy(() => import("./MemoryView").then((m) => ({ default: m.MemoryView })));

export type ProjectView =
  "changes" | "branches" | "issues" | "pulls" | "memory" | "notes" | "tasks" | "checklist";

const NAMES: Record<ProjectView, string> = {
  changes: "Changes",
  branches: "Branches",
  issues: "Issues",
  pulls: "Pull requests",
  memory: "Memory",
  notes: "Notes",
  tasks: "Tasks",
  checklist: "Checklist",
};

export interface ProjectProps {
  mode: "code" | "chat";
  /** A goal's own folder isn't a project's: without Git there is nothing to say about it. */
  goal: boolean;
  name: string;
  cwd: string;
  view: ProjectView;
  onView: (view: ProjectView) => void;
  running: boolean;
  /** What the session already knows, until the project has been read. */
  branch: string | null;
  repoUrl: string | null;
  dirty: number;
  issueCount: number | null;
  pullCount: number | null;
  ci: GitHubCI | null;
  fill: (words: string) => void;
  open: (url: string) => void;
  onFolder: () => void;
  /** Sets Git up in a project that has none. */
  start: React.ReactNode;
  notes: string;
  onNotes: (notes: string) => void;
  tasks: readonly ProjectTask[];
  onRunTask: (id: string) => void;
  onRunAll: () => void;
  onDeleteTask: (id: string) => void;
  checklist: ChecklistPaneProps;
  /** They are read when they are looked at. */
  onTasks: () => void;
  onChecklist: (shown: boolean) => void;
}

export function ProjectSide({
  dock,
  ...props
}: ProjectProps & { dock: SideDockControl }): React.ReactElement {
  const [seen, setSeen] = useState(dock.state !== "shut");
  if (!seen && dock.state !== "shut") setSeen(true);
  return (
    <SideDock dock={dock}>
      {seen && (
        <Inside {...props} shown={dock.state !== "shut"} keep={<SideKeepButton dock={dock} />} />
      )}
    </SideDock>
  );
}

export function ProjectSheet({
  onClose,
  ...props
}: ProjectProps & { onClose: () => void }): React.ReactElement {
  const label = props.mode === "code" ? props.name : "This chat";
  return (
    <Sheet label={label} title={<span className="rf-sr">{label}</span>} tall onClose={onClose}>
      {(close) => {
        // What starts work is seen in the conversation, so the sheet makes way.
        const then =
          <A extends unknown[]>(run: (...args: A) => void) =>
          (...args: A): void => {
            close();
            run(...args);
          };
        return (
          <div className="rf-project-sheet">
            <Inside
              {...props}
              shown
              fill={then(props.fill)}
              onRunTask={then(props.onRunTask)}
              onRunAll={then(props.onRunAll)}
              checklist={{ ...props.checklist, onRun: then(props.checklist.onRun) }}
            />
          </div>
        );
      }}
    </Sheet>
  );
}

function Inside({
  shown,
  keep,
  ...p
}: ProjectProps & {
  shown: boolean;
  keep?: React.ReactNode;
}): React.ReactElement {
  const code = p.mode === "code";
  const desk = useGitDesk({
    on: shown && code,
    running: p.running,
    cwd: p.cwd,
    fill: p.fill,
    open: p.open,
  });
  const { data, missing } = desk.changes;
  const repo = data?.repo ? data : null;
  const github = repo?.github ?? null;
  const tops = useMemo((): ProjectView[] => {
    if (!code) return ["memory"];
    if (missing || (data && !data.repo && p.goal)) return [];
    if (data && !data.repo) return ["changes"];
    return github === null && data
      ? ["changes", "branches"]
      : ["changes", "branches", "issues", "pulls"];
  }, [code, data, github, missing, p.goal]);
  const feet: ProjectView[] = code ? ["notes", "tasks", "checklist"] : [];
  const order = [...tops, ...feet];
  const view = order.includes(p.view) ? p.view : order[0]!;

  const issues = useGitRead<Issues>("/git/issues", shown && view === "issues", desk.stamp);
  const pulls = useGitRead<Pulls>("/git/pulls", shown && view === "pulls", desk.stamp);
  const { onChecklist, onTasks } = p;
  const reading = shown ? view : null;
  useEffect(() => {
    if (reading === "tasks") onTasks();
    if (reading !== "checklist") return;
    onChecklist(true);
    return () => onChecklist(false);
  }, [reading, onChecklist, onTasks]);

  const checks = p.checklist.load.kind === "ready" ? p.checklist.load.snapshot.items : [];
  const counts: Partial<Record<ProjectView, number | null>> = {
    changes: repo ? repo.files.length + repo.more : data ? 0 : p.dirty,
    issues: issues.data?.available ? issues.data.items.length : p.issueCount,
    pulls: pulls.data?.available
      ? pulls.data.items.filter((one) => one.state === "open").length
      : p.pullCount,
    tasks: p.tasks.filter((one) => one.status !== "done").length,
    checklist: checks.filter((one) => one.status === "due" || one.result === "issues").length,
  };
  const option = (id: ProjectView): Segment<ProjectView> => ({
    value: id,
    label: (
      <>
        {id === "notes" && <NotePencilIcon size={15} aria-hidden="true" />}
        {id === "tasks" && <ListBulletsIcon size={15} aria-hidden="true" />}
        {id === "checklist" && <ListChecksIcon size={15} aria-hidden="true" />}
        <span>{NAMES[id]}</span>
        {Boolean(counts[id]) && <span className="rf-count">{counts[id]}</span>}
      </>
    ),
  });

  const stage = useRef<HTMLDivElement>(null);
  const was = useRef(view);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = view;
    if (before === view || !stage.current) return;
    stage.current.scrollTop = 0;
    const way = Math.sign(order.indexOf(view) - order.indexOf(before)) || 1;
    rise(stage.current.children, { x: way * 16, y: 0, gap: 24, time: 440 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new view arrives; the order is read as it is then
  }, [view]);

  const branch = repo ? repo.branch : p.branch;
  return (
    <>
      <div className="rf-side-head is-project" data-tauri-drag-region>
        {code && <Emblem path={p.cwd} />}
        <h2>
          {code ? (
            <button
              type="button"
              className="rf-project-name"
              title={`Open ${p.cwd}`}
              // Its folder is on the Mac.
              disabled={isPhone()}
              onClick={p.onFolder}
            >
              {p.name}
            </button>
          ) : (
            "This chat"
          )}
        </h2>
        {code && branch && (
          <button
            type="button"
            className="rf-project-on"
            title={tops.includes("branches") ? "Switch branch" : branch}
            aria-label={`On ${branch}${tops.includes("branches") ? ", switch branch" : ""}`}
            disabled={!tops.includes("branches")}
            onClick={() => p.onView("branches")}
          >
            <GitBranchIcon size={13} aria-hidden="true" />
            <span>{branch}</span>
          </button>
        )}
        <span className="rf-gap" data-tauri-drag-region />
        {code && p.repoUrl && (
          <button
            type="button"
            className="rf-icon-btn"
            aria-label={`Open ${p.name} on GitHub`}
            title="Open on GitHub"
            onClick={() => p.open(p.repoUrl!)}
          >
            <GithubLogoIcon size={17} aria-hidden="true" />
          </button>
        )}
        {keep}
      </div>
      {tops.length > 1 && (
        <Segmented
          label="Show"
          className="rf-project-tabs"
          look="line"
          options={tops.map(option)}
          value={view}
          onChange={p.onView}
        />
      )}
      <div
        ref={stage}
        className="rf-view"
        role="region"
        aria-label={`${NAMES[view]}, scrollable`}
        tabIndex={0}
      >
        {(view === "changes" || view === "pulls") && (
          <div className="rf-ci">
            <CIIndicator ci={p.ci} />
          </div>
        )}
        <Suspense fallback={<p className="rf-none">Loading</p>}>
          {view === "changes" ? (
            <ChangesView desk={desk} start={p.start} />
          ) : view === "branches" ? (
            <BranchesView desk={desk} />
          ) : view === "issues" ? (
            <IssuesView desk={desk} issues={issues} repo={github} />
          ) : view === "pulls" ? (
            <PullsView desk={desk} pulls={pulls} repo={github} />
          ) : view === "memory" ? (
            <MemoryView />
          ) : view === "notes" ? (
            <NotesView value={p.notes} onChange={p.onNotes} />
          ) : view === "tasks" ? (
            <TasksView
              tasks={p.tasks}
              running={p.running}
              onRun={p.onRunTask}
              onRunAll={p.onRunAll}
              onDelete={p.onDeleteTask}
              fill={p.fill}
            />
          ) : (
            <ChecklistPane {...p.checklist} />
          )}
        </Suspense>
      </div>
      {feet.length > 0 && (
        <Segmented
          label="Also for this project"
          className="rf-project-feet"
          look="line"
          options={feet.map(option)}
          value={view}
          onChange={p.onView}
        />
      )}
    </>
  );
}
