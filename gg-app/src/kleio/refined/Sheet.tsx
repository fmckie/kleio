// The iPhone's one way of opening anything: a sheet from below, over the page. Pull it
// down, press outside it or press Escape to put it away. It stays above the keyboard.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "../../dialog-focus";
import { followDrag } from "./drag";
import { useEscapeLayer } from "./layers";
import { prefersStill } from "./rise";
import "./refined.css";

const AWAY_MS = 240;
/** Only its top edge is pulled: the rest of it may scroll. */
const HANDLE_PX = 64;

interface Props {
  id?: string;
  label: string;
  /** Shown at the top; the label, unless this says otherwise. */
  title?: React.ReactNode;
  tall?: boolean;
  onClose: () => void;
  /** `close` lets it slide away first. */
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}

export function Sheet({
  id,
  label,
  title = label,
  tall = false,
  onClose,
  children,
}: Props): React.ReactElement {
  const sheet = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  }, [onClose]);
  const close = useCallback((): void => setAway(true), []);
  useEffect(() => {
    if (!away) return;
    const timer = window.setTimeout(() => latest.current(), prefersStill() ? 0 : AWAY_MS);
    return () => window.clearTimeout(timer);
  }, [away]);
  useDialogFocus(sheet);
  useEscapeLayer(!away, () => sheet.current, close);

  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    return followDrag(el, {
      along: "y",
      from: (event) =>
        event.clientY - el.getBoundingClientRect().top < HANDLE_PX &&
        !(event.target instanceof Element && event.target.closest("button, input, textarea")),
      move: (y) => {
        el.style.transition = "none";
        el.style.translate = `0 ${Math.max(0, y)}px`;
      },
      drop: (y, speed) => {
        el.style.transition = "";
        el.style.translate = "";
        if (y > 90 || speed > 0.6) close();
      },
    });
  }, [close]);

  return createPortal(
    <div className="rf-sheet-room">
      <div
        className={`rf-veil${away ? " is-out" : ""}`}
        aria-hidden="true"
        onPointerDown={(event) => event.preventDefault()}
        onClick={close}
      />
      <div
        ref={sheet}
        id={id}
        className={`rf-panel is-sheet${tall ? " is-tall" : ""}${away ? " is-out" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        <div className="rf-panel-in">
          {title && (
            <h2 tabIndex={-1} data-modal-initial-focus>
              {title}
            </h2>
          )}
          {typeof children === "function" ? children(close) : children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** One thing to press in a sheet. */
export function SheetRow({
  name,
  why,
  art,
  end,
  you = false,
  ...button
}: {
  name: string;
  why?: string;
  art?: React.ReactNode;
  end?: React.ReactNode;
  /** It takes something away. */
  you?: boolean;
} & Omit<React.ComponentProps<"button">, "name">): React.ReactElement {
  return (
    <li>
      <button type="button" {...button} className={`rf-sheet-row${you ? " is-you" : ""}`}>
        {art}
        <span className="rf-two">
          <strong>{name}</strong>
          {why && <span>{why}</span>}
        </span>
        {end}
      </button>
    </li>
  );
}
