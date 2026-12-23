import { useEffect } from "react";
import type { SlashCommand } from "./agent";
import "./kleio/refined/work/popups.css";

interface Props {
  commands: readonly SlashCommand[];
  /** Highlighted index (driven by ↑/↓ in the input). */
  activeIndex: number;
  onSelect: (command: SlashCommand) => void;
  onHover: (index: number) => void;
}

/**
 * Upward command palette anchored to the chat input. Lists "plays" — the slash
 * commands matching the current `/prefix` — with name + description. Keyboard
 * nav (↑/↓/Enter/Esc) lives in the input's onKeyDown; this is presentational.
 */
export function SlashMenu({ commands, activeIndex, onSelect, onHover }: Props): React.ReactElement {
  // Keep the active row scrolled into view as the selection moves.
  useEffect(() => {
    document
      .querySelector(`.rf-typed.is-commands > [data-idx="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <div className="rf-typed is-commands">
      <div className="rf-typed-title">plays</div>
      {commands.map((cmd, i) => {
        const active = i === activeIndex;
        return (
          <button
            key={cmd.name}
            data-idx={i}
            className={`rf-panel-row${active ? " is-on" : ""}`}
            onMouseEnter={() => onHover(i)}
            onClick={() => onSelect(cmd)}
          >
            <span className="rf-row-name">/{cmd.name}</span>
            <span className="rf-when">{cmd.description}</span>
          </button>
        );
      })}
    </div>
  );
}
