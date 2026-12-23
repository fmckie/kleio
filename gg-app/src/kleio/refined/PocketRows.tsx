// A section's list on the iPhone: one line a row. Swipe it, press and hold it, or press
// Edit, and all three lead to the same choices.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DotsThreeIcon, PencilSimpleIcon, PushPinIcon, TrashIcon } from "@phosphor-icons/react";
import { followDrag, swallowClick } from "./drag";
import { LastSaid, RemoveAsk, RenameField } from "./RowActs";
import { Sheet, SheetRow } from "./Sheet";
import {
  findRows,
  isToday,
  lastActive,
  useNow,
  usePins,
  whenWords,
  type PinRoom,
  type RoomRow,
} from "./rows";

const HOLD_MS = 480;
const ACT_PX = 76;
/** The page's own edge belongs to going back. */
const EDGE_PX = 28;

interface Choice {
  row: RoomRow;
  pin?: { on: boolean; toggle: () => void };
}
interface Hold {
  busy: boolean;
  editing: boolean;
  choose: (choice: Choice) => void;
  /** Puts away the row that is slid open, if it is another one. */
  only: (shut: (() => void) | null) => void;
}
const HoldContext = createContext<Hold | null>(null);

/** Everything inside shares one open row and one sheet of choices. */
export function PocketRows({
  editing,
  busy,
  children,
}: {
  editing: boolean;
  busy: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  const [choice, setChoice] = useState<Choice | null>(null);
  const shut = useRef<(() => void) | null>(null);
  const only = useCallback((next: (() => void) | null): void => {
    if (shut.current !== next) shut.current?.();
    shut.current = next;
  }, []);
  const choose = useCallback(
    (next: Choice): void => {
      only(null);
      setChoice(next);
    },
    [only],
  );
  const hold = useMemo<Hold>(
    () => ({ busy, editing, choose, only }),
    [busy, editing, choose, only],
  );
  return (
    <HoldContext.Provider value={hold}>
      {children}
      {choice && <Choices {...choice} busy={busy} onClose={() => setChoice(null)} />}
    </HoldContext.Provider>
  );
}

function Choices({
  row,
  pin,
  busy,
  onClose,
}: Choice & { busy: boolean; onClose: () => void }): React.ReactElement {
  const [step, setStep] = useState<"choices" | "rename" | "ask">("choices");
  const { rename, remove } = row;
  const now = useNow();
  return (
    <Sheet label={`More about ${row.title}`} title={row.title} onClose={onClose}>
      {(close) =>
        step === "rename" && rename ? (
          <RenameField rename={rename} label={`New name for ${row.title}`} onDone={close} />
        ) : step === "ask" && remove?.ask ? (
          <RemoveAsk remove={{ ...remove, ask: remove.ask }} busy={busy} onNo={close} />
        ) : (
          <>
            <div className="rf-sheet-note">
              <LastSaid last={row.last} />
              <p>{row.facts}</p>
              <p>{lastActive(row, now)}</p>
            </div>
            <ul className="rf-sheet-rows">
              {pin && (
                <SheetRow
                  name={pin.on ? "Unpin" : "Pin to the top"}
                  art={<PushPinIcon size={19} weight={pin.on ? "fill" : "regular"} aria-hidden />}
                  onClick={() => {
                    close();
                    pin.toggle();
                  }}
                />
              )}
              {rename && (
                <SheetRow
                  name="Rename"
                  disabled={busy}
                  art={<PencilSimpleIcon size={19} aria-hidden />}
                  onClick={() => setStep("rename")}
                />
              )}
              {remove && (
                <SheetRow
                  you
                  name={remove.act}
                  aria-label={remove.name}
                  disabled={busy}
                  art={<TrashIcon size={19} aria-hidden />}
                  onClick={() => {
                    if (remove.ask) return setStep("ask");
                    close();
                    remove.run();
                  }}
                />
              )}
            </ul>
          </>
        )
      }
    </Sheet>
  );
}

/** Slides over its choices, and opens them when it is held. */
export function useRowHold<T extends HTMLElement>(
  choice: Choice,
  acts: number,
): { ref: React.RefObject<T | null>; open: boolean; shut: () => void; hold: Hold } {
  const hold = useContext(HoldContext);
  if (!hold) throw new Error("useRowHold needs PocketRows around it");
  const ref = useRef<T>(null);
  const [open, setOpen] = useState(false);
  const latest = useRef({ choice, hold, open });
  useEffect(() => {
    latest.current = { choice, hold, open };
  }, [choice, hold, open]);

  const slide = useCallback((x: number, soft: boolean): void => {
    ref.current?.classList.toggle("is-soft", soft);
    ref.current?.style.setProperty("--x", `${x}px`);
  }, []);
  const shut = useCallback((): void => {
    slide(0, true);
    setOpen(false);
  }, [slide]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const most = -ACT_PX * acts;
    let timer = 0;
    let at = { x: 0, y: 0 };
    const mine = (event: PointerEvent): boolean =>
      event.clientX > EDGE_PX &&
      !(event.target instanceof Element && event.target.closest(".rf-prow-acts, .rf-prow-dots"));
    const stopDrag = followDrag(el, {
      along: "x",
      from: mine,
      move: (x) => {
        window.clearTimeout(timer);
        latest.current.hold.only(shut);
        slide(Math.max(most - 20, Math.min(0, x + (latest.current.open ? most : 0))), false);
      },
      drop: (x, speed) => {
        const stay = latest.current.open ? x < 30 : x < -50 || speed < -0.5;
        slide(stay ? most : 0, true);
        setOpen(stay);
        latest.current.hold.only(stay ? shut : null);
      },
    });
    const press = (event: PointerEvent): void => {
      window.clearTimeout(timer);
      if (!mine(event) || event.button !== 0) return;
      at = { x: event.clientX, y: event.clientY };
      timer = window.setTimeout(() => {
        // Lifting the finger would press what is under it now.
        window.addEventListener("pointerup", swallowClick, { once: true });
        latest.current.hold.choose(latest.current.choice);
      }, HOLD_MS);
    };
    const drift = (event: PointerEvent): void => {
      if (Math.hypot(event.clientX - at.x, event.clientY - at.y) > 8) window.clearTimeout(timer);
    };
    const lift = (): void => window.clearTimeout(timer);
    const menu = (event: MouseEvent): void => {
      event.preventDefault();
      window.clearTimeout(timer);
      latest.current.hold.choose(latest.current.choice);
    };
    el.addEventListener("pointerdown", press);
    el.addEventListener("pointermove", drift);
    el.addEventListener("pointerup", lift);
    el.addEventListener("pointercancel", lift);
    el.addEventListener("contextmenu", menu);
    return () => {
      stopDrag();
      window.clearTimeout(timer);
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("pointermove", drift);
      el.removeEventListener("pointerup", lift);
      el.removeEventListener("pointercancel", lift);
      el.removeEventListener("contextmenu", menu);
    };
  }, [acts, slide, shut]);

  return { ref, open, shut, hold };
}

function PocketRow({
  row,
  now,
  pin,
}: {
  row: RoomRow;
  now: number;
  pin?: Choice["pin"];
}): React.ReactElement {
  const choice: Choice = { row, ...(pin ? { pin } : {}) };
  const { ref, open, shut, hold } = useRowHold<HTMLLIElement>(choice, pin ? 2 : 1);
  const { note } = row;
  const said = note && (
    <span className={`rf-row-note${note.tone ? ` is-${note.tone}` : ""}`}>{note.text}</span>
  );
  const when = <span className="rf-when">{whenWords(row, now, true)}</span>;
  return (
    <li
      ref={ref}
      className={`rf-prow${row.current ? " is-on" : ""}${open ? " is-open" : ""}${
        row.leaving ? " is-leaving" : ""
      }`}
    >
      <button
        type="button"
        className={`rf-prow-open${row.sub === undefined ? "" : " is-tale"}`}
        aria-current={row.current ? "true" : undefined}
        disabled={hold.busy || row.leaving === true}
        onClick={row.open}
      >
        {row.art && (
          <span className="rf-prow-art" aria-hidden="true">
            {row.art}
          </span>
        )}
        <span className="rf-prow-name">{row.title}</span>
        {row.current && <span className="rf-sr">Current session</span>}
        {row.sub === undefined ? (
          <>
            {said}
            {when}
          </>
        ) : (
          <>
            <span className="rf-prow-end">{said ?? when}</span>
            <span className="rf-prow-sub">{row.sub}</span>
          </>
        )}
      </button>
      <div className="rf-prow-acts" inert={!open}>
        {pin && (
          <button
            type="button"
            onClick={() => {
              shut();
              pin.toggle();
            }}
          >
            <PushPinIcon size={18} weight={pin.on ? "fill" : "regular"} aria-hidden="true" />
            {pin.on ? "Unpin" : "Pin"}
          </button>
        )}
        <MoreAct onClick={() => hold.choose(choice)} />
      </div>
      {hold.editing && <Dots title={row.title} onClick={() => hold.choose(choice)} />}
    </li>
  );
}

/** Behind a swiped row. */
export function MoreAct({ onClick }: { onClick: () => void }): React.ReactElement {
  return (
    <button type="button" className="is-more" onClick={onClick}>
      <DotsThreeIcon size={20} weight="bold" aria-hidden="true" />
      More
    </button>
  );
}

/** On every row while the list is being edited. */
export function Dots({
  title,
  onClick,
}: {
  title: string;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      className="rf-icon-btn rf-prow-dots"
      aria-label={`More about ${title}`}
      onClick={onClick}
    >
      <DotsThreeIcon size={20} weight="bold" aria-hidden="true" />
    </button>
  );
}

export function PocketGroup({
  name,
  rows,
  pins,
}: {
  name?: string;
  rows: readonly RoomRow[];
  pins?: ReturnType<typeof usePins>;
}): React.ReactElement | null {
  if (rows.length === 0) return null;
  return (
    <section className="rf-pgroup" aria-label={name}>
      {name && <h2>{name}</h2>}
      <PocketItems rows={rows} {...(pins ? { pins } : {})} />
    </section>
  );
}

export function PocketItems({
  rows,
  pins,
}: {
  rows: readonly RoomRow[];
  pins?: ReturnType<typeof usePins>;
}): React.ReactElement {
  const now = useNow();
  return (
    <ul>
      {rows.map((row) => (
        <PocketRow
          key={row.key}
          row={row}
          now={now}
          {...(pins ? { pin: { on: pins[0].has(row.key), toggle: () => pins[1](row.key) } } : {})}
        />
      ))}
    </ul>
  );
}

/** One section's rows: pinned, today and earlier, or in one run without a `room` to pin in. */
export function PocketList({
  rows,
  query,
  none = "Nothing matches that.",
  room,
}: {
  rows: readonly RoomRow[];
  query: string;
  none?: string;
  room?: PinRoom;
}): React.ReactElement {
  const now = useNow();
  const pins = usePins(room ?? "chat");
  const found = findRows(rows, query);
  if (found.length === 0)
    return (
      <p className="rf-none" role="status">
        {none}
      </p>
    );
  if (!room) return <PocketGroup rows={found} />;
  const pinned = found.filter((row) => pins[0].has(row.key));
  const rest = found.filter((row) => !pins[0].has(row.key));
  const today = rest.filter((row) => isToday(row, now));
  const earlier = rest.filter((row) => !isToday(row, now));
  return (
    <>
      <PocketGroup name="Pinned" rows={pinned} pins={pins} />
      <PocketGroup name="Today" rows={today} pins={pins} />
      <PocketGroup
        {...(pinned.length + today.length > 0 ? { name: "Earlier" } : {})}
        rows={earlier}
        pins={pins}
      />
    </>
  );
}
