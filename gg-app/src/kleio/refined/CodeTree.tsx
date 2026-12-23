// The iPhone's Code list: what is pinned, then every project with its sessions under it.

import { useEffect, useRef, useState } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import type { DiscoveredProject } from "../../agent";
import { ListSkeleton } from "../../Skeleton";
import { Emblem } from "./Emblem";
import { Fold } from "./Fold";
import { keep, readKept } from "./kept";
import { Dots, MoreAct, PocketGroup, PocketItems, useRowHold } from "./PocketRows";
import type { ProjectSessions } from "./projectSessions";
import { findRows, splitEarlier, useNow, usePins, type RoomRow } from "./rows";

const FOLDS_KEY = "kleio.folds";
/** Until someone folds one, only the newest few are open. */
const OPEN_AT_FIRST = 3;

export interface TreeProject {
  project: DiscoveredProject;
  /** Its name, facts and what can be done with it. */
  row: RoomRow;
  sessions: ProjectSessions | undefined;
  rows: readonly RoomRow[];
  onNew: () => void;
  onRetry: () => void;
}

/** A pin says which project it is in, so only that one has to be read to show it. */
export const pinKey = (path: string, id: string): string => `${path}#${id}`;
const projectOf = (key: string): string => key.slice(0, key.lastIndexOf("#"));

export interface TreeProps {
  projects: readonly TreeProject[];
  query: string;
  /** The project to open and bring into view; a new `at` does it again. */
  here: { path: string; at: number } | null;
  want: (paths: readonly string[]) => void;
  busy: boolean;
  /** Opens a folder that isn't listed. */
  onAdd: () => void;
}

/** What is pinned, and every project with the sessions that match. Both drawings use it. */
export function useCodeTree({
  projects,
  query,
  here,
  want,
}: Pick<TreeProps, "projects" | "query" | "here" | "want">): {
  pins: ReturnType<typeof usePins>;
  pinned: readonly RoomRow[];
  /** `holdsOpen`: the open session is one of its own, shown here or pinned. */
  listed: readonly (TreeProject & { open: boolean; holdsOpen: boolean })[];
  seeking: boolean;
  fold: (path: string, open: boolean) => void;
} {
  const pins = usePins("code");
  const [folds, setFolds] = useState(() => readKept(FOLDS_KEY));
  const seeking = query.trim() !== "";
  const isOpen = (path: string, index: number): boolean => {
    const kept = folds[path];
    return seeking || (typeof kept === "boolean" ? kept : index < OPEN_AT_FIRST);
  };
  const pinnedIn = new Set([...pins[0]].map(projectOf));

  // Asked again after every change: one that was asked for already isn't read twice.
  useEffect(() => {
    want(
      projects.flatMap(({ project: { path } }, i) =>
        isOpen(path, i) || pinnedIn.has(path) ? [path] : [],
      ),
    );
  });

  const [shown, setShown] = useState<typeof here>(null);
  if (here && here !== shown) {
    setShown(here);
    setFolds((was) => ({ ...was, [here.path]: true }));
  }

  const found = projects.map((one, index) => ({
    ...one,
    open: isOpen(one.project.path, index),
    holdsOpen: one.rows.some((row) => row.current),
    // A project that matches by its own name shows everything in it.
    rows: findRows([one.row], query).length > 0 ? one.rows : findRows(one.rows, query),
  }));
  const pinned = found.flatMap(({ project, rows }) =>
    rows
      .filter((row) => pins[0].has(row.key))
      .map((row) => ({ ...row, art: <Emblem path={project.path} size={18} /> })),
  );
  const listed = found
    .map((one) => ({ ...one, rows: one.rows.filter((row) => !pins[0].has(row.key)) }))
    .filter((one) => !seeking || one.rows.length > 0 || findRows([one.row], query).length > 0);
  return {
    pins,
    pinned,
    listed,
    seeking,
    fold: (path, open) => {
      setFolds((was) => ({ ...was, [path]: open }));
      keep(FOLDS_KEY, { [path]: open });
    },
  };
}

export function CodeTree({
  projects,
  query,
  here,
  want,
  busy,
  onAdd,
}: TreeProps): React.ReactElement {
  const { pins, pinned, listed, seeking, fold } = useCodeTree({ projects, query, here, want });
  const looking = seeking && projects.some(({ sessions }) => sessions?.state !== "read");
  return (
    <>
      <PocketGroup name="Pinned" rows={pinned} pins={pins} />
      {listed.map((one) => (
        <Project
          key={one.project.path}
          {...one}
          seeking={seeking}
          pins={pins}
          here={here?.path === one.project.path ? here.at : null}
          onFold={(open) => fold(one.project.path, open)}
        />
      ))}
      {seeking && pinned.length + listed.length === 0 && (
        <p className="rf-none" role="status">
          {looking ? "Looking…" : "Nothing matches that."}
        </p>
      )}
      {!seeking && (
        <button type="button" className="rf-text rf-add" disabled={busy} onClick={onAdd}>
          <PlusIcon size={16} aria-hidden="true" />
          Open a folder
        </button>
      )}
    </>
  );
}

function Project({
  project,
  row,
  sessions,
  rows,
  open,
  seeking,
  pins,
  here,
  onNew,
  onRetry,
  onFold,
}: TreeProject & {
  open: boolean;
  seeking: boolean;
  pins: ReturnType<typeof usePins>;
  here: number | null;
  onFold: (open: boolean) => void;
}): React.ReactElement {
  const now = useNow();
  const { ref, open: slid, hold } = useRowHold<HTMLDivElement>({ row }, 1);
  const [older, setOlder] = useState(false);
  const [recent, earlier] = seeking ? [rows, []] : splitEarlier(rows, now);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (here !== null) top.current?.scrollIntoView?.({ block: "center" });
  }, [here]);
  const state = sessions?.state ?? "reading";
  return (
    <section ref={top} className="rf-pgroup is-project" aria-label={project.name}>
      <Fold
        className="rf-pproj-open"
        open={open}
        onOpenChange={onFold}
        label={
          <>
            <Emblem path={project.path} />
            <span className="rf-pproj-name">{project.name}</span>
          </>
        }
        row={(head) => (
          <div ref={ref} className={`rf-pproj${slid ? " is-open" : ""}`}>
            {head}
            <button
              type="button"
              className="rf-icon-btn rf-pproj-new"
              aria-label={`New session in ${project.name}`}
              disabled={hold.busy}
              onClick={onNew}
            >
              <PlusIcon size={18} aria-hidden="true" />
            </button>
            <div className="rf-prow-acts" inert={!slid}>
              <MoreAct onClick={() => hold.choose({ row })} />
            </div>
            {hold.editing && <Dots title={project.name} onClick={() => hold.choose({ row })} />}
          </div>
        )}
      >
        {recent.length > 0 && <PocketItems rows={recent} pins={pins} />}
        {earlier.length > 0 && (
          <Fold
            className="rf-text rf-older"
            label={older ? `Hide ${earlier.length} earlier` : `Show ${earlier.length} earlier`}
            open={older}
            onOpenChange={setOlder}
          >
            <PocketItems rows={earlier} pins={pins} />
          </Fold>
        )}
        {state === "reading" && !sessions?.rows.length && (
          <div className="rf-waiting" role="status">
            <span className="rf-sr">Loading sessions…</span>
            <ListSkeleton rows={2} />
          </div>
        )}
        {state === "read" && !sessions?.rows.length && (
          <p className="rf-none">No previous sessions yet.</p>
        )}
        {state === "lost" && <p className="rf-none">Reconnecting to your host…</p>}
        {state === "failed" && (
          <p className="rf-problem" role="alert">
            Its sessions could not be loaded.{" "}
            <button type="button" className="rf-text" onClick={onRetry}>
              Try again
            </button>
          </p>
        )}
      </Fold>
    </section>
  );
}
