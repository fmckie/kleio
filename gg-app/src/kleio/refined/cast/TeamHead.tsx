// The head of the Specialists and Groups pages: the way home, the switch between the two,
// who needs you, and what else can be done.

import { PlugsIcon } from "@phosphor-icons/react";
import { isPhone } from "../../../platform";
import { RadioButton } from "../../../RadioButton";
import { WindowLayoutButton } from "../../../WindowLayoutButton";
import { BackButton } from "../RoomHeader";
import { TeamSwitch } from "./TeamSwitch";
import "./team.css";

/** The head of a form for one of them. */
export function FormHead({
  to,
  title,
  onBack,
}: {
  /** Where Back goes: a list, or the one being edited. */
  to: string;
  title: string;
  onBack: () => void;
}): React.ReactElement {
  return (
    <div className="picker-head kleio-head rf-team-head is-form" data-tauri-drag-region>
      <BackButton to={to} onClick={onBack} />
      <h1>{title}</h1>
      <span className="rf-gap" data-tauri-drag-region />
      {!isPhone() && (
        <>
          <RadioButton />
          <WindowLayoutButton />
        </>
      )}
    </div>
  );
}

export function TeamHead({
  here,
  onBack,
  onSwitch,
  noGroups,
  count,
  doing,
  needs,
  onNeeds,
  onOpenApps,
  children,
}: {
  here: "specialists" | "groups";
  onBack: () => void;
  /** To the other list. Without it the page only says its name. */
  onSwitch?: (() => void) | undefined;
  noGroups?: boolean;
  /** "7 in all". */
  count?: string;
  /** "1 working", when any are. The iPhone has room for only this, and only while nobody
   *  needs you. */
  doing?: string;
  /** How many need you; pressing it goes to each in turn. */
  needs: number;
  onNeeds: () => void;
  onOpenApps?: (() => void) | undefined;
  /** The Mac's buttons. The iPhone has them by the thumb instead. */
  children?: React.ReactNode;
}): React.ReactElement {
  const phone = isPhone();
  const said = phone ? needs === 0 && doing : [count, doing].filter(Boolean).join(", ");
  return (
    <div className="picker-head kleio-head rf-team-head" data-tauri-drag-region>
      <BackButton onClick={onBack} />
      <h1 className={onSwitch ? "rf-sr" : undefined}>
        {here === "groups" ? "Groups" : "Specialists"}
      </h1>
      {onSwitch && <TeamSwitch value={here} onSwitch={onSwitch} noGroups={noGroups ?? false} />}
      {said && <span className="rf-team-count">{said}</span>}
      <span className="rf-gap" data-tauri-drag-region />
      {needs > 0 && (
        <button type="button" className="rf-quiet rf-team-needs" onClick={onNeeds}>
          {needs === 1 ? "1 needs you" : `${needs} need you`}
        </button>
      )}
      {!phone && children}
      {onOpenApps && (
        <button
          type="button"
          className="rf-icon-btn"
          aria-label="Connect apps"
          title="Connect apps"
          onClick={onOpenApps}
        >
          <PlugsIcon size={18} aria-hidden="true" />
        </button>
      )}
      {!phone && (
        <>
          <RadioButton />
          <WindowLayoutButton />
        </>
      )}
    </div>
  );
}
