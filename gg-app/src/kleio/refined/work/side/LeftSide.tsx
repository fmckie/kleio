// What is in each part of Kleio, without leaving the work. The lists are the section
// pages' own (ChatPicker, ProjectPicker, GoalList), drawn small by SideRoom; the
// specialists and the voice agent have a room of their own here.

import { lazy, Suspense, useMemo, useState } from "react";
import {
  ChatCircleIcon,
  FilmSlateIcon,
  FolderSimpleIcon,
  GearSixIcon,
  TargetIcon,
  UsersThreeIcon,
  WaveformIcon,
} from "@phosphor-icons/react";
import { RadioButton } from "../../../../RadioButton";
import { WindowLayoutButton } from "../../../../WindowLayoutButton";
import type { WelcomeSection } from "../../../welcomeSeen";
import type { ActiveRemote } from "../../../useKleioRemote";
import type { RoomNav } from "../../Places";
import { Segmented, type Segment } from "../../Segmented";
import { SideDock, SideKeepButton, type SideDockControl } from "../../SideDock";
import { AsideContext, type Aside } from "./aside";
import { HostLine } from "./HostLine";
import { SideCall } from "./SideCall";
import type { CrewPick } from "./SideCrew";
import "./head.css";
import "./left.css";

const ChatPicker = lazy(() =>
  import("../../../../ChatPicker").then((m) => ({ default: m.ChatPicker })),
);
const ProjectPicker = lazy(() =>
  import("../../../../ProjectPicker").then((m) => ({ default: m.ProjectPicker })),
);
const GoalList = lazy(() =>
  import("../../../../placeholder/GoalList").then((m) => ({ default: m.GoalList })),
);
const SideCrew = lazy(() => import("./SideCrew").then((m) => ({ default: m.SideCrew })));

const ROOMS: readonly Segment<WelcomeSection>[] = [
  { value: "chat", name: "Chat", label: <ChatCircleIcon size={18} aria-hidden="true" /> },
  { value: "code", name: "Code", label: <FolderSimpleIcon size={18} aria-hidden="true" /> },
  { value: "motion", name: "Motion", label: <FilmSlateIcon size={18} aria-hidden="true" /> },
  { value: "goals", name: "Goals", label: <TargetIcon size={18} aria-hidden="true" /> },
  {
    value: "specialists",
    name: "Specialists",
    label: <UsersThreeIcon size={18} aria-hidden="true" />,
  },
  { value: "voice", name: "Voice agent", label: <WaveformIcon size={18} aria-hidden="true" /> },
];

export interface LeftSideProps {
  dock: SideDockControl;
  nav: RoomNav;
  /** The section of the work beside it. */
  here: WelcomeSection;
  /** The project or goal being worked in. */
  cwd: string | null;
  goalId?: string;
  /** The specialist or group open beside it. */
  crew?: CrewPick;
  /** What the open session is called. */
  title: string;
  live: Aside["live"];
  stamp: number;
  onChosen: (cwd: string, draft?: string) => void;
  /** The host this window works on; null on this Mac alone. */
  remote: ActiveRemote | null;
  onHost: () => void;
  /** Windows were put side by side: they are small now. */
  onArrange?: () => void;
}

export function LeftSide({
  dock,
  nav,
  here,
  cwd,
  goalId,
  crew,
  title,
  live,
  stamp,
  onChosen,
  remote,
  onHost,
  onArrange,
}: LeftSideProps): React.ReactElement {
  const [room, setRoom] = useState(here);
  const [was, setWas] = useState(here);
  if (was !== here) {
    setWas(here);
    setRoom(here);
  }
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const aside = useMemo(
    (): Aside => ({ slot, stamp, here, title, live, seeAll: nav.go }),
    [slot, stamp, here, title, live, nav.go],
  );
  // Tucked away it lists nothing, so it asks the host for nothing.
  const [seen, setSeen] = useState(dock.state !== "shut");
  if (!seen && dock.state !== "shut") setSeen(true);
  return (
    <SideDock dock={dock}>
      <div className="rf-side-head" data-tauri-drag-region>
        <SideKeepButton dock={dock} />
        <button type="button" className="rf-side-home" aria-label="Kleio, home" onClick={nav.home}>
          KLEIO
        </button>
        <span className="rf-gap" data-tauri-drag-region />
        <span ref={setSlot} className="rf-side-slot" />
      </div>
      <Segmented
        label="What to show"
        className="rf-side-rooms"
        look="line"
        options={ROOMS}
        value={room}
        onChange={setRoom}
      />
      <AsideContext.Provider value={aside}>
        <Suspense fallback={<div className="rf-side-list" />}>
          {!seen ? null : room === "code" ? (
            <ProjectPicker
              nav={nav}
              onChosen={onChosen}
              markCurrent
              initialProjectPath={here === "code" ? cwd : null}
            />
          ) : room === "goals" ? (
            <GoalList nav={nav} onChosen={onChosen} {...(goalId ? { current: goalId } : {})} />
          ) : room === "specialists" ? (
            <SideCrew nav={nav} current={crew} host={remote?.host} />
          ) : room === "voice" ? (
            <SideCall nav={nav} />
          ) : (
            <ChatPicker
              key={room}
              mode={room === "motion" ? "motion" : "chat"}
              nav={nav}
              onChosen={onChosen}
              markCurrent
            />
          )}
        </Suspense>
      </AsideContext.Provider>
      <div className="rf-side-foot">
        <HostLine remote={remote} onHost={onHost} />
        <span className="rf-gap" />
        <RadioButton />
        <WindowLayoutButton {...(onArrange ? { onArrange } : {})} />
        <button
          type="button"
          className="rf-icon-btn"
          aria-label="Settings"
          title="Settings"
          onClick={nav.settings}
        >
          <GearSixIcon size={17} aria-hidden="true" />
        </button>
      </div>
    </SideDock>
  );
}
