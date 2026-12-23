// The working page's own head: the way back, what is open and what can be done with it,
// and the buttons that bring its two sides back.

import { useState } from "react";
import { ArrowLeftIcon, CaretDownIcon } from "@phosphor-icons/react";
import type { GitHubCI, ProgressSnapshot } from "../../../agent";
import { CIIndicator } from "../../../CIIndicator";
import { isPhone } from "../../../platform";
import { RankBadge } from "../../../RankBadge";
import { Popover } from "../Popover";
import { RenameField } from "../RowActs";
import type { RowRename } from "../rows";
import { SideDockButton, type SideDockControl } from "../SideDock";
import "./header.css";

export interface TitleMenu {
  readonly rename?: RowRename;
  /** Saves the conversation as a document; null while there is nothing to save. */
  readonly onSave: (() => void) | null;
  readonly saving: boolean;
  /** "New session", and why it can't be pressed. */
  readonly fresh: { readonly label: string; readonly run: () => void; readonly disabled: boolean };
  readonly onFolder?: () => void;
  /** Folders added with /add-dir. */
  readonly roots: readonly string[];
  readonly progress: ProgressSnapshot | null;
  readonly onRank: () => void;
  /** The iPhone's: where it runs. */
  readonly host?: React.ReactNode;
}

/** A page's head: the way back, its name with what can be done with it, and its two sides' buttons. */
export function TopBar({
  back,
  title,
  under,
  menu,
  left,
  right,
  end,
  beside,
}: {
  back: { readonly label: string; readonly name: string; readonly run: () => void };
  title: string;
  /** The iPhone's second line. */
  under?: string;
  /** What opens under the title. */
  menu: (close: () => void) => React.ReactNode;
  left?: SideDockControl;
  right?: SideDockControl;
  /** Beside the right side's button. */
  end?: React.ReactNode;
  /** Beside the title. */
  beside?: React.ReactNode;
}): React.ReactElement {
  return (
    <header
      className={`rf-top${left && left.state !== "open" ? " is-corner" : ""}`}
      data-tauri-drag-region
    >
      <div className="rf-top-side" data-tauri-drag-region>
        {left && <SideDockButton dock={left} />}
        <button
          type="button"
          className="rf-text rf-top-back"
          aria-label={back.label}
          title={back.label}
          onClick={back.run}
        >
          <ArrowLeftIcon size={isPhone() ? 20 : 16} aria-hidden="true" />
          {!isPhone() && <span>{back.name}</span>}
        </button>
      </div>
      <h1 className="rf-top-title">
        <Popover
          label={title}
          hideTitle
          trigger={(props) => (
            <button type="button" className="rf-title" title={title} {...props}>
              <span className="rf-title-words">
                <span>{title}</span>
                {under && <small>{under}</small>}
              </span>
              <CaretDownIcon size={12} aria-hidden="true" />
            </button>
          )}
        >
          {menu}
        </Popover>
        {beside}
      </h1>
      <div className="rf-top-side is-end" data-tauri-drag-region>
        {end}
        {right && <SideDockButton dock={right} />}
      </div>
    </header>
  );
}

export function WorkHeader({
  menu,
  end,
  ci,
  chips,
  celebrate,
  ...bar
}: Omit<React.ComponentProps<typeof TopBar>, "menu" | "beside"> & {
  menu: TitleMenu;
  /** GitHub's checks: here, so a result is seen whatever else is open. */
  ci: GitHubCI | null;
  /** "+20 XP", as it is earned. */
  chips: readonly { readonly id: string; readonly label: string }[];
  /** Set for a moment when the rank goes up: the badge shows, then leaves again. */
  celebrate: string | null;
}): React.ReactElement {
  return (
    <TopBar
      {...bar}
      menu={(close) => <Menu menu={menu} title={bar.title} close={close} />}
      beside={
        <span className="rank-xp-chip-layer" aria-hidden="true">
          {chips.map((chip) => (
            <span className="rank-xp-chip" key={chip.id}>
              {chip.label}
            </span>
          ))}
        </span>
      }
      end={
        <>
          <CIIndicator ci={ci} compact={isPhone()} />
          {celebrate && (
            <RankBadge snapshot={menu.progress} celebrateNonce={celebrate} onClick={menu.onRank} />
          )}
          {end}
        </>
      }
    />
  );
}

function Menu({
  menu,
  title,
  close,
}: {
  menu: TitleMenu;
  title: string;
  close: () => void;
}): React.ReactElement {
  const [renaming, setRenaming] = useState(false);
  const { rename, onSave, saving, fresh, onFolder, roots, progress, onRank, host } = menu;
  if (renaming && rename)
    return <RenameField rename={rename} label={`New name for ${title}`} onDone={close} />;
  const then = (run: () => void) => (): void => {
    close();
    run();
  };
  return (
    <>
      <ul className="rf-menu">
        {rename && (
          <li>
            <button type="button" className="rf-menu-row" onClick={() => setRenaming(true)}>
              Rename
            </button>
          </li>
        )}
        {/* It saves to a path, which the iPhone's picker doesn't give. */}
        {!isPhone() && (
          <li>
            <button
              type="button"
              className="rf-menu-row"
              disabled={!onSave || saving}
              onClick={onSave ? then(onSave) : undefined}
            >
              <span>
                {saving ? "Saving" : "Save as a document"}
                <small>Markdown</small>
              </span>
            </button>
          </li>
        )}
        <li>
          <button
            type="button"
            className="rf-menu-row"
            disabled={fresh.disabled}
            onClick={then(fresh.run)}
          >
            <span>
              {fresh.label}
              <small>
                {fresh.disabled ? "When Kleio has finished this one" : "This one stays saved"}
              </small>
            </span>
          </button>
        </li>
        {onFolder && (
          <li>
            <button type="button" className="rf-menu-row" onClick={then(onFolder)}>
              Open its folder
            </button>
          </li>
        )}
        {progress && (
          <li>
            <button type="button" className="rf-menu-row" onClick={then(onRank)}>
              <span>
                {progress.rankName}
                <small>
                  Level {progress.level}, {progress.xpIntoLevel} of {progress.xpForLevel} XP to the
                  next
                </small>
              </span>
            </button>
          </li>
        )}
      </ul>
      {roots.length > 0 && (
        <div className="rf-menu-also">
          <h3>Also working in</h3>
          <ul>
            {roots.map((root) => (
              <li key={root} title={root}>
                {root}
              </li>
            ))}
          </ul>
        </div>
      )}
      {host}
    </>
  );
}
