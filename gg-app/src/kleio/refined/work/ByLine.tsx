// The name above what each speaker says.

import { EyeglassesIcon } from "@phosphor-icons/react";
import mark from "../../assets/kleio-mark.png";
import type { Speaker } from "./turns";
import "./thread.css";

interface Props {
  who: Speaker;
  /** The model, and how long it took. */
  note?: string;
  /** What the note leaves out, on pointing at it. */
  more?: string;
}

export function ByLine({ who, note, more }: Props): React.ReactElement {
  return (
    <p className={`rf-by is-${who}`} title={more}>
      {who === "kleio" ? (
        <img className="rf-by-mark" src={mark} alt="" draggable={false} />
      ) : (
        <EyeglassesIcon className="rf-by-mark" size={18} aria-hidden="true" />
      )}
      <strong>{who === "kleio" ? "Kleio" : "Helper"}</strong>
      {note && <span className="rf-by-note">{note}</span>}
    </p>
  );
}
