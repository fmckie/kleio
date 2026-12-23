// A section's page. On the Mac: its room as the head, then what is in it, one line a
// row. On the iPhone: the same room and rows, with finding and starting in reach of a
// thumb. The sections bring their own rows, words and data (ChatPicker, ProjectPicker,
// GoalList).

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  GearSixIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XIcon,
} from "@phosphor-icons/react";
import { isPhone } from "../../platform";
import { RadioButton } from "../../RadioButton";
import { ListSkeleton } from "../../Skeleton";
import { WindowLayoutButton } from "../../WindowLayoutButton";
import type { WelcomeSection } from "../welcomeSeen";
import { DeskRows } from "./DeskRows";
import { followDrag } from "./drag";
import { Places, type RoomNav } from "./Places";
import { PocketList, PocketRows } from "./PocketRows";
import { prefersStill } from "./rise";
import { RoomHeader } from "./RoomHeader";
import type { PinRoom, RoomRow } from "./rows";
import { useAside } from "./work/side/aside";
import { SideRoom } from "./work/side/SideRoom";
import "./refined.css";
import "./rooms.css";

export type { RoomNav } from "./Places";

const Scene = lazy(() => import("../welcome/Scene").then((m) => ({ default: m.Scene })));

export interface RoomMake {
  label: string;
  run: () => void;
  disabled?: boolean;
}

/** What the list is when it isn't rows. */
export type RoomState =
  | { kind: "loading"; words?: string }
  | { kind: "words"; words: string; tone: "alert" | "status"; retry?: () => void }
  | { kind: "empty"; words: string }
  | { kind: "rows" };

export interface RoomPageProps {
  section: WelcomeSection;
  name: string;
  nav: RoomNav;
  /** Its window is open over it, holding its plate and scene. */
  covered: boolean;
  onAbout: () => void;
  find: string;
  query: string;
  onQuery: (query: string) => void;
  make: RoomMake;
  also?: RoomMake;
  /** Something just went wrong with a row. */
  problem?: string | null;
  banner?: React.ReactNode;
  state: RoomState;
  rows: readonly RoomRow[];
  /** One is opening: nothing else can be pressed. */
  busy: boolean;
  /** Its rows can be pinned, and are grouped by day on the iPhone. */
  pins?: PinRoom;
  none?: string;
  /** Something in the list is open on the Mac: its own way back and its head, instead of finding. */
  inside?: { key: string; back: string; leave: () => void; head: React.ReactNode };
  /** Takes the rows' place on the iPhone, and beside the work. */
  pocket?: React.ReactNode;
}

export function RoomPage(props: RoomPageProps): React.ReactElement {
  if (useAside()) return <SideRoom {...props} />;
  return isPhone() ? <PocketRoom {...props} /> : <DeskRoom {...props} />;
}

function Say({
  state,
  make,
  also,
}: {
  state: Exclude<RoomState, { kind: "rows" }>;
  make?: RoomMake;
  also?: RoomMake;
}): React.ReactElement {
  if (state.kind === "loading")
    return (
      <div className="rf-waiting" role="status">
        <span className="rf-sr">{state.words ?? "Loading…"}</span>
        <ListSkeleton rows={5} />
      </div>
    );
  if (state.kind === "empty")
    return (
      <div className="rf-empty">
        <p>{state.words}</p>
        {make && (
          <button
            type="button"
            className="rf-go is-big"
            disabled={make.disabled}
            onClick={make.run}
          >
            {make.label}
          </button>
        )}
        {also && (
          <button type="button" className="rf-text" disabled={also.disabled} onClick={also.run}>
            {also.label}
          </button>
        )}
      </div>
    );
  return (
    <div className="rf-empty" role={state.tone}>
      <p>{state.words}</p>
      {state.retry && (
        <button type="button" className="rf-quiet" onClick={state.retry}>
          Try again
        </button>
      )}
    </div>
  );
}

function Find({
  find,
  many,
  query,
  onQuery,
  className,
}: Pick<RoomPageProps, "find" | "query" | "onQuery"> & {
  /** How many there are, said in the empty field: "Search 9 chats". */
  many: number;
  className: string;
}): React.ReactElement {
  return (
    <label className={className}>
      <MagnifyingGlassIcon size={16} aria-hidden="true" />
      <input
        type="search"
        placeholder={many > 1 ? find.replace(/^Search /, `Search ${many} `) : find}
        aria-label={find}
        value={query}
        enterKeyHint="search"
        autoCorrect="off"
        spellCheck={false}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          // The list has already narrowed, so the iPhone's Search key only puts the keyboard away.
          if (isPhone() && event.key === "Enter") event.currentTarget.blur();
        }}
      />
      {isPhone() && query && (
        <button
          type="button"
          className="rf-dock-clear"
          aria-label="Clear search"
          onClick={() => onQuery("")}
        >
          <XIcon size={14} aria-hidden="true" />
        </button>
      )}
    </label>
  );
}

function DeskRoom({
  section,
  name,
  nav,
  covered,
  onAbout,
  make,
  also,
  problem,
  banner,
  state,
  rows,
  busy,
  none,
  inside,
  ...find
}: RoomPageProps): React.ReactElement {
  const listed = state.kind === "rows";
  // An empty list says what to press itself, and there is nothing to find.
  const empty = state.kind === "empty";
  const [under, setUnder] = useState(false);
  return (
    <section
      className={`rf-room${under ? " is-under" : ""}${covered ? " is-covered" : ""}`}
      aria-label={`${name}, scrollable`}
      tabIndex={0}
      onScroll={(event) => setUnder(event.currentTarget.scrollTop > 110)}
    >
      <RoomHeader
        section={section}
        name={name}
        {...(inside ? { backTo: inside.back } : {})}
        onBack={inside?.leave ?? nav.home}
        onAbout={onAbout}
      >
        <RadioButton />
        <WindowLayoutButton />
      </RoomHeader>
      <div className="rf-column">
        {(!empty || inside || problem) && (
          <div className="rf-room-find">
            {inside?.head ??
              (listed ? (
                <Find {...find} many={rows.length} className="rf-field" />
              ) : (
                <span className="rf-gap" />
              ))}
            {also && !empty && (
              <button type="button" className="rf-text" disabled={also.disabled} onClick={also.run}>
                {also.label}
              </button>
            )}
            {(!empty || inside) && (
              <button type="button" className="rf-go" disabled={make.disabled} onClick={make.run}>
                {make.label}
              </button>
            )}
            {problem && (
              <p className="rf-problem" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
        {banner}
        {listed ? (
          <DeskRows
            key={inside?.key}
            rows={rows}
            query={inside ? "" : find.query}
            busy={busy}
            none={none}
          />
        ) : (
          // A project's own head already holds the button, and it stays put.
          <Say state={state} {...(inside ? {} : { make })} {...(also ? { also } : {})} />
        )}
      </div>
    </section>
  );
}

/** How far a page is pulled from the screen's edge before it goes. */
const LEAVE_PX = 110;
const EDGE_PX = 28;

/** From the left edge, the page follows a finger home. */
function useEdgeBack(ref: React.RefObject<HTMLElement | null>, onBack: () => void): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  }, [onBack]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = (x: number, soft: boolean): void => {
      el.style.transition = soft && !prefersStill() ? "translate 260ms var(--rf-ease)" : "none";
      el.style.translate = x ? `${x}px 0` : "";
    };
    return followDrag(el, {
      along: "x",
      from: (event) => event.clientX < EDGE_PX,
      move: (x) => place(Math.max(0, x), false),
      drop: (x, speed) => {
        if (x > LEAVE_PX || speed > 0.6) latest.current();
        else place(0, true);
      },
    });
  }, [ref]);
}

function PocketRoom({
  section,
  name,
  nav,
  covered,
  make,
  also,
  problem,
  banner,
  state,
  rows,
  busy,
  pins,
  none,
  pocket,
  ...find
}: RoomPageProps): React.ReactElement {
  const page = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [under, setUnder] = useState(false);
  useEdgeBack(page, nav.home);
  const listed = state.kind === "rows";
  return (
    <section
      ref={page}
      className={`rf-pocket${under ? " is-under" : ""}${covered ? " is-covered" : ""}`}
      aria-label={name}
    >
      <header className="rf-pocket-top">
        <button type="button" className="rf-icon-btn" aria-label="Back to Home" onClick={nav.home}>
          <ArrowLeftIcon size={20} aria-hidden="true" />
        </button>
        <span className="rf-pocket-name" aria-hidden="true">
          {name}
        </span>
        <button type="button" className="rf-icon-btn" aria-label="Settings" onClick={nav.settings}>
          <GearSixIcon size={20} aria-hidden="true" />
        </button>
      </header>
      <div
        ref={list}
        className="rf-pocket-list"
        role="region"
        aria-label={`${name}, scrollable`}
        tabIndex={0}
        onScroll={(event) => setUnder(event.currentTarget.scrollTop > 96)}
      >
        <div className="rf-pocket-hero">
          <Suspense fallback={<div className="rf-band-scene" />}>
            <Scene section={section} className="rf-band-scene" scale={1.5} restAfter={8} />
          </Suspense>
          <div className="rf-pocket-head">
            <h1>{name}</h1>
            {listed && (
              <button
                type="button"
                className="rf-text"
                aria-pressed={editing}
                onClick={() => setEditing((on) => !on)}
              >
                {editing ? "Done" : "Edit"}
              </button>
            )}
          </div>
        </div>
        <div className="rf-pocket-body">
          {banner}
          {listed ? (
            <PocketRows editing={editing} busy={busy}>
              {pocket ?? (
                <PocketList
                  rows={rows}
                  query={find.query}
                  none={none}
                  {...(pins ? { room: pins } : {})}
                />
              )}
            </PocketRows>
          ) : (
            <Say state={state} make={make} {...(also ? { also } : {})} />
          )}
        </div>
      </div>
      {/* By the thumb that asked for it, wherever the list is. */}
      {problem && (
        <p className="rf-problem" role="alert">
          {problem}
        </p>
      )}
      {state.kind !== "empty" && (
        <div className="rf-dock">
          <Find {...find} many={rows.length} className="rf-dock-find" />
          <button
            type="button"
            className="rf-dock-new"
            aria-label={make.label}
            disabled={make.disabled}
            onClick={make.run}
          >
            <PlusIcon size={21} aria-hidden="true" />
          </button>
        </div>
      )}
      <Places
        here={section}
        onGo={nav.go}
        onTop={() =>
          list.current?.scrollTo({ top: 0, behavior: prefersStill() ? "auto" : "smooth" })
        }
      />
    </section>
  );
}
