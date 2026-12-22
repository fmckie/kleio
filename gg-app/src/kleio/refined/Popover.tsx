// A small panel that opens where you pressed. On the iPhone it is a sheet from below.

import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "../../dialog-focus";
import { isPhone } from "../../platform";
import { pageZoom } from "../flip";
import { useEscapeLayer, usePressOutside } from "./layers";
import "./refined.css";

const EDGE = 12;
const GAP = 8;

export interface PopoverTrigger {
  ref: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
  "aria-haspopup": "dialog";
  "aria-expanded": boolean;
  "aria-controls": string | undefined;
}

interface Props {
  /** The panel's title, and its name. */
  label: string;
  trigger: (props: PopoverTrigger) => React.ReactNode;
  size?: "small" | "roomy" | "wide";
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the panel goes, in the page's own pixels: under its button, or over it when there is more room there. */
export function placePanel(
  button: Box,
  panel: { width: number; height: number },
  page: { width: number; height: number },
): { left: number; top: number; maxHeight: number; up: boolean } {
  const below = page.height - (button.top + button.height) - GAP - EDGE;
  const above = button.top - GAP - EDGE;
  const up = panel.height > below && above > below;
  const maxHeight = Math.max(0, up ? above : below);
  const height = Math.min(panel.height, maxHeight);
  return {
    left: Math.max(EDGE, Math.min(button.left, page.width - panel.width - EDGE)),
    top: up ? button.top - GAP - height : button.top + button.height + GAP,
    maxHeight,
    up,
  };
}

function Panel({
  id,
  label,
  size,
  button,
  close,
  children,
}: {
  id: string;
  label: string;
  size: "small" | "roomy" | "wide";
  button: RefObject<HTMLButtonElement | null>;
  close: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  const panel = useRef<HTMLDivElement>(null);
  const sheet = isPhone();
  useDialogFocus(panel);
  useEscapeLayer(true, () => panel.current, close);
  usePressOutside(true, () => [panel.current, button.current], close);

  useLayoutEffect(() => {
    if (sheet) return;
    const place = (): void => {
      const el = panel.current;
      const from = button.current;
      if (!el || !from) return;
      const zoom = pageZoom();
      const r = from.getBoundingClientRect();
      const at = placePanel(
        { left: r.left / zoom, top: r.top / zoom, width: r.width / zoom, height: r.height / zoom },
        { width: el.offsetWidth, height: el.scrollHeight },
        { width: window.innerWidth / zoom, height: window.innerHeight / zoom },
      );
      el.style.left = `${at.left}px`;
      el.style.top = `${at.top}px`;
      el.style.maxHeight = `${at.maxHeight}px`;
      el.dataset.up = String(at.up);
    };
    place();
    window.addEventListener("resize", place);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (panel.current?.firstElementChild) watch?.observe(panel.current.firstElementChild);
    return () => {
      window.removeEventListener("resize", place);
      watch?.disconnect();
    };
  }, [button, sheet]);

  return createPortal(
    <>
      {sheet && <div className="rf-veil" aria-hidden="true" />}
      <div
        ref={panel}
        id={id}
        className={`rf-panel is-${size}${sheet ? " is-sheet" : ""}`}
        role="dialog"
        aria-modal={sheet || undefined}
        aria-label={label}
      >
        <div className="rf-panel-in">
          <h2 tabIndex={-1} data-modal-initial-focus>
            {label}
          </h2>
          {children}
        </div>
      </div>
    </>,
    document.body,
  );
}

export function Popover({ label, trigger, size = "small", children }: Props): React.ReactElement {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      {trigger({
        ref: button,
        onClick: () => setOpen((on) => !on),
        "aria-haspopup": "dialog",
        "aria-expanded": open,
        "aria-controls": open ? id : undefined,
      })}
      {open && (
        <Panel id={id} label={label} size={size} button={button} close={close}>
          {typeof children === "function" ? children(close) : children}
        </Panel>
      )}
    </>
  );
}
