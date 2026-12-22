// The two sides of a page. Each is docked beside it ("open"), tucked away ("shut"),
// or floating over it ("over"): while the pointer rests at its edge, or because
// there is no room to dock it. Which ones stay docked is kept on this device.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { PushPinIcon, SidebarSimpleIcon } from "@phosphor-icons/react";
import { useEscapeLayer, usePressOutside } from "./layers";
import { rise } from "./rise";
import "./refined.css";

export type DockSide = "left" | "right";
export type DockState = "open" | "shut" | "over";

const KEY = "kleio.sides";
const PEEK_MS = 110;
const LEAVE_MS = 240;
/** Once tucked away, its button can land under the pointer; that isn't asking to look again. */
const QUIET_MS = 600;

function readKept(side: DockSide, otherwise: boolean): boolean {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const mine = (kept as Record<string, unknown> | null)?.[side];
    return typeof mine === "boolean" ? mine : otherwise;
  } catch {
    return otherwise;
  }
}

function keep(side: DockSide, open: boolean): void {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    localStorage.setItem(
      KEY,
      JSON.stringify({ ...(typeof kept === "object" ? kept : {}), [side]: open }),
    );
  } catch {
    // Not kept: it opens as it usually does next time.
  }
}

const showId = (id: string): string => `${id}-show`;
const keepId = (id: string): string => `${id}-keep`;
const focusOn = (id: string): void => document.getElementById(id)?.focus({ preventScroll: true });

/** Whether the element is at least `at` pixels wide. */
export function useWide(ref: React.RefObject<HTMLElement | null>, at: number): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= at);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => setWide(el.clientWidth >= at);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, at]);
  return wide;
}

export interface SideDockControl {
  side: DockSide;
  label: string;
  state: DockState;
  /** Open because it was asked for, not because the pointer is passing. */
  held: boolean;
  toggle: () => void;
  shut: () => void;
  /** The side's own id; its two buttons' are made from it. */
  id: string;
  peek: (event: React.PointerEvent) => void;
  stopPeek: () => void;
  leave: (event: React.PointerEvent) => void;
}

export function useSideDock({
  side,
  label,
  fits,
  openAtFirst = true,
  busy,
}: {
  side: DockSide;
  /** What the side is, e.g. "Chats". */
  label: string;
  /** Whether the page has room for it to be docked. */
  fits: boolean;
  openAtFirst?: boolean;
  /** Something in it is being used, so a passing pointer leaves it open. */
  busy?: () => boolean;
}): SideDockControl {
  const id = useId();
  const [kept, setKept] = useState(() => readKept(side, openAtFirst));
  const [over, setOver] = useState<"no" | "peek" | "held">("no");
  const timer = useRef(0);
  const quietTill = useRef(0);
  const state: DockState = kept && fits ? "open" : over === "no" ? "shut" : "over";
  const held = state === "open" || over === "held";

  const shut = useCallback(() => {
    window.clearTimeout(timer.current);
    quietTill.current = performance.now() + QUIET_MS;
    setOver("no");
  }, []);
  const settle = useCallback(
    (open: boolean) => {
      setKept(open);
      keep(side, open);
    },
    [side],
  );
  const toggle = useCallback(() => {
    window.clearTimeout(timer.current);
    if (held) {
      if (fits) settle(false);
      shut();
      focusOn(showId(id));
      return;
    }
    if (fits) {
      settle(true);
      setOver("no");
    } else setOver("held");
    requestAnimationFrame(() => focusOn(keepId(id)));
  }, [fits, held, id, settle, shut]);

  const peek = useCallback(
    (event: React.PointerEvent) => {
      if (event.pointerType !== "mouse" || state !== "shut") return;
      if (performance.now() < quietTill.current) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setOver("peek"), PEEK_MS);
    },
    [state],
  );
  const stopPeek = useCallback(() => {
    if (state === "shut") window.clearTimeout(timer.current);
  }, [state]);
  const leave = useCallback(
    (event: React.PointerEvent) => {
      if (event.pointerType !== "mouse" || over !== "peek") return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (!busy?.()) shut();
      }, LEAVE_MS);
    },
    [busy, over, shut],
  );

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEscapeLayer(
    state === "over",
    () => document.getElementById(id),
    () => {
      shut();
      focusOn(showId(id));
    },
  );
  usePressOutside(
    state === "over",
    () => [document.getElementById(id), document.getElementById(showId(id))],
    shut,
  );

  const was = useRef(state);
  useEffect(() => {
    const before = was.current;
    was.current = state;
    if (before !== "shut" || state === "shut") return;
    const inside = document.getElementById(id)?.firstElementChild?.children;
    if (inside) rise(inside, { x: side === "left" ? -14 : 14, y: 0, gap: 34, time: 520, wait: 40 });
  }, [id, state, side]);

  return {
    side,
    label,
    state,
    held,
    toggle,
    shut,
    id,
    peek,
    stopPeek,
    leave,
  };
}

/** Shows the side again. It belongs in the page's own header. */
export function SideDockButton({ dock }: { dock: SideDockControl }): React.ReactElement {
  const words = `Show ${dock.label.toLowerCase()}`;
  return (
    <button
      id={showId(dock.id)}
      type="button"
      className={`rf-icon-btn rf-side-open is-${dock.side}${dock.state === "open" ? " is-away" : ""}`}
      inert={dock.state === "open"}
      aria-label={words}
      title={words}
      aria-expanded={dock.state !== "shut"}
      aria-controls={dock.id}
      onClick={dock.toggle}
      onPointerEnter={dock.peek}
      onPointerLeave={dock.stopPeek}
    >
      <SidebarSimpleIcon size={18} aria-hidden="true" />
    </button>
  );
}

/** Tucks the side away, or keeps it once it was only being looked at. It belongs in the side's header. */
export function SideKeepButton({ dock }: { dock: SideDockControl }): React.ReactElement {
  const pinning = dock.state === "over" && !dock.held;
  const words = `${pinning ? "Keep open" : "Tuck away"}: ${dock.label.toLowerCase()}`;
  const Icon = pinning ? PushPinIcon : SidebarSimpleIcon;
  return (
    <button
      id={keepId(dock.id)}
      type="button"
      className="rf-icon-btn rf-side-keep"
      aria-label={words}
      title={words}
      onClick={dock.toggle}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

export function SideDock({
  dock,
  children,
}: {
  dock: SideDockControl;
  children: React.ReactNode;
}): React.ReactElement {
  const { side, state } = dock;
  return (
    <>
      {state === "shut" && (
        <div
          className={`rf-side-edge is-${side}`}
          aria-hidden="true"
          onPointerEnter={dock.peek}
          onPointerLeave={dock.stopPeek}
        />
      )}
      <aside
        id={dock.id}
        className={`rf-side is-${side}${state === "shut" ? "" : ` is-${state}`}`}
        aria-label={dock.label}
      >
        <div
          className="rf-side-in"
          inert={state === "shut"}
          onPointerEnter={dock.stopPeek}
          onPointerLeave={dock.leave}
        >
          {children}
        </div>
      </aside>
    </>
  );
}
