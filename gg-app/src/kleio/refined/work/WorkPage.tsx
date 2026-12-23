// The working page: the session in the middle, what else is in Kleio on its left, and
// its project on its right. The two sides sit outside the session, so what is inside it
// keeps its own structure. On the iPhone there are no sides: the project is a sheet.

import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { GitDiffIcon, InfoIcon } from "@phosphor-icons/react";
import type { WorkspaceMode } from "../../../agent";
import { isPhone } from "../../../platform";
import { useSessionRenewals } from "../../../session-renewal";
import { hostAway } from "../../connectionDiagnosis";
import { useHostReachWords } from "../../hostReach";
import type { ActiveRemote } from "../../useKleioRemote";
import type { WelcomeSection } from "../../welcomeSeen";
import type { RoomNav } from "../Places";
import { useSideDock, useWide } from "../SideDock";
import { WorkHeader, type TitleMenu } from "./Header";
import type { ProjectProps, ProjectView } from "./project/ProjectSide";
import type { Aside } from "./side/aside";
import { HostLine } from "./side/HostLine";
import { useWorkTitle } from "./useTitle";
import "./page.css";
import "./work.css";

const LeftSide = lazy(() => import("./side/LeftSide").then((m) => ({ default: m.LeftSide })));
const ProjectSide = lazy(() =>
  import("./project/ProjectSide").then((m) => ({ default: m.ProjectSide })),
);
const ProjectSheet = lazy(() =>
  import("./project/ProjectSide").then((m) => ({ default: m.ProjectSheet })),
);

/** The page has to be this wide before a side can sit beside it. */
const LEFT_FITS = 880;
const RIGHT_FITS = 1160;

const HERE: Record<WorkspaceMode, WelcomeSection> = {
  code: "code",
  chat: "chat",
  motion: "motion",
};
const NAME = { code: "Code", chat: "Chat", motion: "Motion", goals: "Goals" } as const;

export interface WorkPageProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  mode: WorkspaceMode;
  goal: { readonly id: string; readonly name: string } | null;
  onGoalName: (name: string) => void;
  cwd: string | null;
  /** The first thing asked here: what it is called until it has a name. */
  first: string | undefined;
  /** Goes up when another session opens and when a run ends. */
  stamp: number;
  live: Aside["live"];
  back: { readonly label: string; readonly run: () => void };
  menu: Omit<TitleMenu, "rename" | "host">;
  chips: readonly { readonly id: string; readonly label: string }[];
  celebrate: string | null;
  /** "2 of 4", while there are several windows. */
  windows?: { readonly index: number; readonly total: number; readonly focused: boolean };
  nav: RoomNav;
  onChosen: (cwd: string, draft?: string) => void;
  remote: ActiveRemote | null;
  onHost: () => void;
  onArrange: () => void;
  /** Null where there is no project to show: a video's own page. */
  project: Omit<ProjectProps, "view" | "onView"> | null;
  children: React.ReactNode;
}

/** Someone is writing in the side, so a passing pointer leaves it open. */
const writing = (): boolean =>
  Boolean(
    document.activeElement?.closest(".rf-side") &&
    document.activeElement.matches("input, textarea, [contenteditable]"),
  );

export function WorkPage({
  mode,
  goal,
  onGoalName,
  cwd,
  first,
  stamp,
  live,
  back,
  menu,
  chips,
  celebrate,
  windows,
  nav,
  onChosen,
  remote,
  onHost,
  onArrange,
  project,
  children,
  className,
  ...middle
}: WorkPageProps): React.ReactElement {
  const phone = isPhone();
  const page = useRef<HTMLDivElement>(null);
  const fitsLeft = useWide(page, LEFT_FITS);
  const fitsRight = useWide(page, RIGHT_FITS);
  const left = useSideDock({ side: "left", label: "Sessions", fits: fitsLeft, busy: writing });
  const right = useSideDock({
    side: "right",
    label: mode === "code" ? "Project" : "About this chat",
    fits: fitsRight,
    busy: writing,
  });
  const [view, setView] = useState<ProjectView>("changes");
  const [sheet, setSheet] = useState(false);
  const closeSheet = useCallback(() => setSheet(false), []);
  const renewals = useSessionRenewals();
  const { title, rename, renamed } = useWorkTitle({
    mode,
    cwd,
    goal,
    first,
    stamp,
    renewals,
    onGoalName,
  });
  const here = goal ? "goals" : HERE[mode];
  const shownMenu = useMemo(
    (): TitleMenu => ({
      ...menu,
      ...(rename ? { rename } : {}),
      ...(phone ? { host: <HostLine remote={remote} onHost={onHost} /> } : {}),
    }),
    [menu, onHost, phone, remote, rename],
  );
  const away = hostAway(useHostReachWords());
  const lost = away && remote && (phone || left.state === "shut") && (
    <HostLine remote={remote} onHost={onHost} />
  );
  const branch = project?.branch;
  const under =
    phone && mode === "code" && project
      ? // A goal's folder is named after the goal, which the title already says.
        [goal ? "" : project.name, branch].filter(Boolean).join(", ")
      : undefined;
  const said = project && project.dirty > 0 ? `, ${project.dirty} files changed` : "";
  return (
    <div ref={page} className="rf-work">
      {!phone && (
        <Suspense fallback={null}>
          <LeftSide
            dock={left}
            nav={nav}
            here={here}
            cwd={cwd}
            {...(goal ? { goalId: goal.id } : {})}
            title={title}
            live={live}
            stamp={stamp + renamed}
            onChosen={onChosen}
            remote={remote}
            onHost={onHost}
            onArrange={onArrange}
          />
        </Suspense>
      )}
      <div {...middle} className={`app app-session${className ? ` ${className}` : ""}`}>
        <WorkHeader
          back={{ ...back, name: NAME[here as keyof typeof NAME] }}
          title={title}
          {...(under ? { under } : {})}
          menu={shownMenu}
          {...(phone ? {} : { left })}
          {...(phone || !project ? {} : { right })}
          chips={chips}
          celebrate={celebrate}
          end={
            <>
              {lost}
              {windows && (
                <span
                  className={`rf-window-no${windows.focused ? "" : " is-other"}`}
                  title={`Window ${windows.index} of ${windows.total} · ⌘\` to cycle`}
                  data-tauri-drag-region
                >
                  {windows.index} of {windows.total}
                </span>
              )}
              {phone && project && (
                <button
                  type="button"
                  className="rf-top-project"
                  aria-haspopup="dialog"
                  aria-expanded={sheet}
                  aria-label={mode === "code" ? `Project${said}` : "About this chat"}
                  onClick={() => setSheet(true)}
                >
                  {mode === "code" ? (
                    <GitDiffIcon size={20} aria-hidden="true" />
                  ) : (
                    <InfoIcon size={20} aria-hidden="true" />
                  )}
                  {mode === "code" && project.dirty > 0 && <span>{project.dirty}</span>}
                </button>
              )}
            </>
          }
        />
        {children}
      </div>
      {!phone && project && (
        <Suspense fallback={null}>
          <ProjectSide {...project} dock={right} view={view} onView={setView} />
        </Suspense>
      )}
      {phone && project && sheet && (
        <Suspense fallback={null}>
          <ProjectSheet {...project} view={view} onView={setView} onClose={closeSheet} />
        </Suspense>
      )}
    </div>
  );
}
