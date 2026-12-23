// A specialist's or a group's chat, on the same page as other work: what else is in Kleio
// on its left, and what there is to know about it on its right. On the iPhone there are
// no sides: what there is to know is a sheet.

import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { InfoIcon } from "@phosphor-icons/react";
import { isPhone } from "../../../platform";
import { hostAway } from "../../connectionDiagnosis";
import { useHostReachWords } from "../../hostReach";
import { Segmented, type Segment } from "../Segmented";
import { Sheet } from "../Sheet";
import { SideDock, SideKeepButton, useSideDock, useWide } from "../SideDock";
import { useStage } from "../useStage";
import { TopBar } from "../work/Header";
import type { Aside } from "../work/side/aside";
import { HostLine } from "../work/side/HostLine";
import { LEFT_FITS, RIGHT_FITS, writing } from "../work/sides";
import { useCrew } from "./crew";
import "../work/page.css";
import "../work/project/project.css";
import "../work/side/head.css";
import "./about.css";
import "./crew.css";

const LeftSide = lazy(() => import("../work/side/LeftSide").then((m) => ({ default: m.LeftSide })));

export interface CrewTab {
  readonly id: string;
  readonly name: string;
  readonly count?: number;
  /** `away` puts the iPhone's sheet away: what it does is seen in the chat. */
  readonly body: (away: () => void) => React.ReactNode;
}

export interface CrewAct {
  readonly label: string;
  readonly under?: string;
  readonly disabled?: boolean;
  /** Where it goes on: that tab is shown first. */
  readonly tab?: string;
  readonly run: () => void;
}

interface AboutProps {
  readonly name: string;
  readonly under?: React.ReactNode;
  readonly tabs: readonly CrewTab[];
  readonly tab: string;
  readonly onTab: (tab: string) => void;
}

const nothing = (): void => {};

export function CrewPage({
  kind,
  id,
  back,
  acts,
  live = null,
  children,
  ...about
}: AboutProps & {
  kind: "specialist" | "group";
  id: string;
  back: { readonly name: string; readonly run: () => void };
  /** What the title opens. */
  acts: readonly CrewAct[];
  /** How it is doing, for its row in the left side. */
  live?: Aside["live"];
  children: React.ReactNode;
}): React.ReactElement {
  const { name, onTab } = about;
  const phone = isPhone();
  const world = useCrew();
  const page = useRef<HTMLDivElement>(null);
  const left = useSideDock({
    side: "left",
    label: "Specialists",
    fits: useWide(page, LEFT_FITS),
    busy: writing,
  });
  const right = useSideDock({
    side: "right",
    label: `About ${name}`,
    fits: useWide(page, RIGHT_FITS),
    busy: writing,
  });
  const [sheet, setSheet] = useState(false);
  const closeSheet = useCallback(() => setSheet(false), []);
  const away = hostAway(useHostReachWords());
  const reveal = (tab: string): void => {
    onTab(tab);
    if (phone) setSheet(true);
    else if (right.state === "shut") right.toggle();
  };
  return (
    <div ref={page} className="rf-work">
      {!phone && world && (
        <Suspense fallback={null}>
          <LeftSide
            dock={left}
            nav={world.nav}
            here="specialists"
            crew={{ kind, id }}
            cwd={null}
            title={name}
            live={live}
            stamp={0}
            onChosen={world.onChosen}
            remote={world.remote}
            onHost={world.onHost}
          />
        </Suspense>
      )}
      <div className="rf-crew">
        <TopBar
          back={{ label: `Back to ${back.name.toLowerCase()}`, ...back }}
          title={name}
          menu={(close) => (
            <ul className="rf-menu">
              {acts.map((act) => (
                <li key={act.label}>
                  <button
                    type="button"
                    className="rf-menu-row"
                    disabled={act.disabled}
                    onClick={() => {
                      close();
                      if (act.tab) reveal(act.tab);
                      act.run();
                    }}
                  >
                    <span>
                      {act.label}
                      {act.under && <small>{act.under}</small>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {...(phone || !world ? {} : { left })}
          {...(phone ? {} : { right })}
          end={
            <>
              {away && world?.remote && (phone || left.state === "shut") && (
                <HostLine remote={world.remote} onHost={world.onHost} />
              )}
              {phone && (
                <button
                  type="button"
                  className="rf-top-project"
                  aria-haspopup="dialog"
                  aria-expanded={sheet}
                  aria-label={`About ${name}`}
                  onClick={() => setSheet(true)}
                >
                  <InfoIcon size={20} aria-hidden="true" />
                </button>
              )}
            </>
          }
        />
        {children}
      </div>
      {!phone && (
        <SideDock dock={right}>
          <div className="rf-side-head" data-tauri-drag-region>
            <span className="rf-gap" data-tauri-drag-region />
            <SideKeepButton dock={right} />
          </div>
          <About {...about} away={nothing} />
        </SideDock>
      )}
      {phone && sheet && (
        <Sheet label={name} title={<span className="rf-sr">{name}</span>} tall onClose={closeSheet}>
          {(close) => (
            <div className="rf-project-sheet">
              <About {...about} away={close} />
            </div>
          )}
        </Sheet>
      )}
    </div>
  );
}

function About({
  name,
  under,
  tabs,
  tab,
  onTab,
  away,
}: AboutProps & { away: () => void }): React.ReactElement {
  const stage = useStage(
    tab,
    tabs.map((one) => one.id),
  );
  const shown = tabs.find((one) => one.id === tab) ?? tabs[0];
  return (
    <>
      <div className="rf-about">
        <h2>{name}</h2>
        {under && <p>{under}</p>}
      </div>
      <Segmented
        label="Show"
        className="rf-project-tabs rf-about-tabs"
        look="line"
        options={tabs.map((one): Segment<string> => ({
          value: one.id,
          label: (
            <>
              <span>{one.name}</span>
              {Boolean(one.count) && <span className="rf-count">{one.count}</span>}
            </>
          ),
        }))}
        value={shown?.id ?? ""}
        onChange={onTab}
      />
      <div
        ref={stage}
        className="rf-view"
        role="region"
        aria-label={`${shown?.name ?? ""}, scrollable`}
        tabIndex={0}
      >
        {shown?.body(away)}
      </div>
    </>
  );
}
