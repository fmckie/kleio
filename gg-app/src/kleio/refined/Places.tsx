// The iPhone's six places, along the bottom.

import {
  ChatCircleIcon,
  FilmSlateIcon,
  FolderSimpleIcon,
  TargetIcon,
  UsersThreeIcon,
  WaveformIcon,
  type Icon,
} from "@phosphor-icons/react";
import type { WelcomeSection } from "../welcomeSeen";
import "./refined.css";

/** How a section's page leaves for somewhere else. */
export interface RoomNav {
  home: () => void;
  go: (section: WelcomeSection) => void;
  settings: () => void;
  /** Opens a specialist's or a group's chat; with no id, the form for a new one. */
  crew: (kind: "specialist" | "group", id: string | null) => void;
}

const PLACES: readonly (readonly [WelcomeSection, string, Icon])[] = [
  ["chat", "Chat", ChatCircleIcon],
  ["code", "Code", FolderSimpleIcon],
  ["motion", "Motion", FilmSlateIcon],
  ["goals", "Goals", TargetIcon],
  ["specialists", "Specialists", UsersThreeIcon],
  ["voice", "Voice", WaveformIcon],
];

export function Places({
  here,
  onGo,
  onTop,
}: {
  here: WelcomeSection;
  onGo: (section: WelcomeSection) => void;
  /** Pressing where you already are takes you to its top. */
  onTop: () => void;
}): React.ReactElement {
  return (
    <nav className="rf-places" aria-label="Kleio">
      {PLACES.map(([section, name, Glyph]) => (
        <button
          key={section}
          type="button"
          aria-current={section === here ? "page" : undefined}
          onClick={() => (section === here ? onTop() : onGo(section))}
        >
          <Glyph size={21} aria-hidden="true" />
          <span>{name}</span>
        </button>
      ))}
    </nav>
  );
}
