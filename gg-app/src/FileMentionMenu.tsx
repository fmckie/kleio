import { useEffect, useRef } from "react";
import { FileTextIcon } from "@phosphor-icons/react";
import type { FileHit } from "./agent";
import "./kleio/refined/work/popups.css";

interface Props {
  files: readonly FileHit[];
  /** Highlighted index (driven by ↑/↓ in the input). */
  activeIndex: number;
  /** Whether the current query is empty (drives the header label). */
  isRecent: boolean;
  onSelect: (file: FileHit) => void;
  onHover: (index: number) => void;
}

/**
 * Upward file picker anchored to the chat input, opened by typing `@`. Mirrors
 * SlashMenu: bright basename + quiet directory path, file icon. Keyboard nav
 * (↑/↓/Tab/Enter/Esc) lives in the input's onKeyDown; this is presentational.
 */
export function FileMentionMenu({
  files,
  activeIndex,
  isRecent,
  onSelect,
  onHover,
}: Props): React.ReactElement {
  // Keep the active row scrolled into view as the selection moves. Skip the
  // first run (mount) so opening the menu never scrolls the page/transcript.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    document
      .querySelector(`.rf-typed.is-files > [data-idx="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <div className="rf-typed is-files">
      <div className="rf-typed-title">{isRecent ? "recent files" : "files"}</div>
      {files.map((file, i) => {
        const active = i === activeIndex;
        const dir = file.path.slice(0, file.path.length - file.name.length);
        return (
          <button
            key={file.path}
            data-idx={i}
            className={`rf-panel-row${active ? " is-on" : ""}`}
            onMouseEnter={() => onHover(i)}
            onClick={() => onSelect(file)}
          >
            <FileTextIcon size={16} />
            <span className="rf-row-name">{file.name}</span>
            {dir && <span className="rf-when">{dir}</span>}
          </button>
        );
      })}
    </div>
  );
}
