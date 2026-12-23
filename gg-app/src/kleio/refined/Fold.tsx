// A panel that opens in place, under the row or words that open it.

import { useId, useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import "./refined.css";

interface Props {
  /** What the button shows, beside its arrow. */
  label?: React.ReactNode;
  /** The button's name, when what it shows isn't one. */
  name?: string;
  className?: string;
  defaultOpen?: boolean;
  /** Set with `onOpenChange` to hold the state outside. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Draws the row the button sits in. Without it the button stands alone. */
  row?: (button: React.ReactElement) => React.ReactNode;
  children: React.ReactNode;
}

export function Fold({
  label,
  name,
  className = "rf-text",
  defaultOpen = false,
  open: held,
  onOpenChange,
  row,
  children,
}: Props): React.ReactElement {
  const id = useId();
  const [own, setOwn] = useState(defaultOpen);
  const open = held ?? own;
  // What was never opened is never built, so a row can load its details on demand.
  const [built, setBuilt] = useState(open);
  if (open && !built) setBuilt(true);
  const button = (
    <button
      type="button"
      className={className}
      aria-expanded={open}
      aria-controls={id}
      aria-label={name}
      onClick={() => {
        setOwn(!open);
        onOpenChange?.(!open);
      }}
    >
      {label}
      <CaretDownIcon className="rf-fold-arrow" size={14} aria-hidden="true" />
    </button>
  );
  return (
    <>
      {row ? row(button) : button}
      <div id={id} className={`rf-fold${open ? " is-open" : ""}`}>
        <div className="rf-fold-in" inert={!open}>
          {built && children}
        </div>
      </div>
    </>
  );
}
