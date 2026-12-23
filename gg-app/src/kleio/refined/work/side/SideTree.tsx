// The projects beside the work: an emblem and a hairline each, with their sessions
// under them. The one being worked in has its emblem lit.

import { useEffect, useRef, useState } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import { ListSkeleton } from "../../../../Skeleton";
import { useCodeTree, type TreeProject, type TreeProps } from "../../CodeTree";
import { Emblem } from "../../Emblem";
import { Fold } from "../../Fold";
import { splitEarlier, useNow } from "../../rows";
import { useAside } from "./aside";
import { Group, SideRows, unsaved, type Pins } from "./SideRoom";

export function SideTree({
  current,
  ...props
}: TreeProps & {
  /** The project being worked in. */
  current: string | null;
}): React.ReactElement {
  const { projects, query, here, want, busy, onAdd } = props;
  const { pins, pinned, listed, seeking, fold } = useCodeTree({ projects, query, here, want });
  const looking = seeking && projects.some(({ sessions }) => sessions?.state !== "read");
  return (
    <>
      <Group name="Pinned" rows={pinned} busy={busy} pins={pins} />
      {listed.map((one) => (
        <Project
          key={one.project.path}
          {...one}
          seeking={seeking}
          busy={busy}
          pins={pins}
          lit={one.project.path === current}
          here={here?.path === one.project.path ? here.at : null}
          onFold={(open) => fold(one.project.path, open)}
        />
      ))}
      {seeking && pinned.length + listed.length === 0 && (
        <p className="rf-side-none" role="status">
          {looking ? "Looking…" : "Nothing matches that."}
        </p>
      )}
      {!seeking && (
        <button type="button" className="rf-text rf-side-add" disabled={busy} onClick={onAdd}>
          <PlusIcon size={14} aria-hidden="true" />
          Open a folder
        </button>
      )}
    </>
  );
}

function Project({
  project,
  sessions,
  rows,
  open,
  holdsOpen,
  seeking,
  busy,
  pins,
  lit,
  here,
  onNew,
  onRetry,
  onFold,
}: TreeProject & {
  open: boolean;
  holdsOpen: boolean;
  seeking: boolean;
  busy: boolean;
  pins: Pins;
  lit: boolean;
  here: number | null;
  onFold: (open: boolean) => void;
}): React.ReactElement {
  const now = useNow();
  const aside = useAside();
  const [older, setOlder] = useState(false);
  const mine =
    lit && aside?.here === "code" && !seeking && !holdsOpen && sessions?.state === "read"
      ? [unsaved(aside.title), ...rows]
      : rows;
  const [recent, earlier] = seeking ? [mine, []] : splitEarlier(mine, now);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (here !== null) top.current?.scrollIntoView?.({ block: "nearest" });
  }, [here]);
  const state = sessions?.state ?? "reading";
  return (
    <section
      ref={top}
      className={`rf-side-group is-project${lit ? " is-here" : ""}`}
      aria-label={project.name}
    >
      <Fold
        className="rf-side-proj"
        open={open}
        onOpenChange={onFold}
        label={
          <>
            <Emblem path={project.path} />
            <span className="rf-side-name" title={project.path}>
              {project.name}
            </span>
          </>
        }
        row={(head) => (
          <div className="rf-side-proj-line">
            {head}
            <button
              type="button"
              className="rf-icon-btn rf-side-proj-new"
              aria-label={`New session in ${project.name}`}
              title={`New session in ${project.name}`}
              disabled={busy}
              onClick={onNew}
            >
              <PlusIcon size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      >
        {recent.length > 0 && <SideRows rows={recent} busy={busy} pins={pins} />}
        {earlier.length > 0 && (
          <Fold
            className="rf-text rf-side-older"
            label={older ? `Hide ${earlier.length} earlier` : `Show ${earlier.length} earlier`}
            open={older}
            onOpenChange={setOlder}
          >
            <SideRows rows={earlier} busy={busy} pins={pins} />
          </Fold>
        )}
        {state === "reading" && !sessions?.rows.length && (
          <div className="rf-waiting" role="status">
            <span className="rf-sr">Loading sessions…</span>
            <ListSkeleton rows={2} />
          </div>
        )}
        {state === "read" && !sessions?.rows.length && !recent.length && (
          <p className="rf-side-none">No sessions yet.</p>
        )}
        {state === "lost" && <p className="rf-side-none">Reconnecting to your host…</p>}
        {state === "failed" && (
          <p className="rf-side-none" role="alert">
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
