// What the project's views are made of: titles, rows that open in place, and one
// question before anything that changes the project.

import { useEffect, useId, useRef, useState } from "react";
import { MagnifyingGlassIcon, PlusIcon } from "@phosphor-icons/react";
import { Fold } from "../../Fold";
import "../../refined.css";
import "./project.css";

/** "3 files changed", with a line under it and anything that belongs at its end. */
export function ViewTitle({
  title,
  under,
  children,
}: {
  title: string;
  under?: React.ReactNode;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="rf-view-title">
      <div>
        <h3>{title}</h3>
        {under && <p>{under}</p>}
      </div>
      {children}
    </div>
  );
}

export function Sub({ children }: { children: React.ReactNode }): React.ReactElement {
  return <h4 className="rf-view-sub">{children}</h4>;
}

/** A name, and a quieter line under it. */
export function Two({
  name,
  under,
}: {
  name: React.ReactNode;
  under?: React.ReactNode;
}): React.ReactElement {
  return (
    <span className="rf-item-two">
      <span className="rf-item-name">{name}</span>
      {under && <span className="rf-item-under">{under}</span>}
    </span>
  );
}

/** One line of a list that opens to show more. What it holds isn't built until then. */
export function OpenRow({
  front,
  children,
  className,
}: {
  front: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}): React.ReactElement {
  return (
    <li>
      <Fold className={`rf-item${className ? ` ${className}` : ""}`} label={front}>
        <div className="rf-item-body">{children}</div>
      </Fold>
    </li>
  );
}

export function PlusMinus({
  added,
  removed,
}: {
  added: number | null;
  removed: number | null;
}): React.ReactElement | null {
  if (added === null && removed === null) return null;
  return (
    <>
      <span className="rf-plus" aria-label={`${added ?? 0} lines added`}>
        +{added ?? 0}
      </span>
      <span className="rf-minus" aria-label={`${removed ?? 0} lines removed`}>
        −{removed ?? 0}
      </span>
    </>
  );
}

/** A quiet "add one" under a list. */
export function AddLine({
  children,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button type="button" className="rf-text rf-add" disabled={disabled} onClick={onClick}>
      <PlusIcon size={14} aria-hidden="true" />
      {children}
    </button>
  );
}

export function FindLine({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <label className="rf-view-find">
      <MagnifyingGlassIcon size={14} aria-hidden="true" />
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </label>
  );
}

/** Nothing to do here: a title, a line, and at most one thing to press. */
export function Calm({
  art,
  title,
  children,
  action,
}: {
  art?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="rf-calm">
      {art && (
        <span className="rf-calm-art" aria-hidden="true">
          {art}
        </span>
      )}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** What went wrong, and a way to try again. What was read before stays under it. */
export function Trouble({
  words,
  again,
}: {
  words: string;
  again?: () => void;
}): React.ReactElement {
  return (
    <div className="rf-trouble" role="alert">
      <p>{words}</p>
      {again && (
        <button type="button" className="rf-text" onClick={again}>
          Try again
        </button>
      )}
    </div>
  );
}

export interface Question {
  readonly words: string;
  readonly yes: string;
  /** What the first button does. Its answer, if any, is why it was refused. */
  readonly run: () => Promise<string | null>;
}

/**
 * One question, asked once, where the button was. Escape or "Keep it as it is" takes it back.
 * A refusal stays on screen until it is read.
 */
export function Ask({
  question,
  no = "Cancel",
  onDone,
}: {
  question: Question;
  no?: string;
  /** Called when it was answered: true when the change was made. */
  onDone: (made: boolean) => void;
}): React.ReactElement {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus({ preventScroll: true }), []);
  return (
    <div
      className="rf-ask"
      role="group"
      aria-labelledby={id}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.preventDefault();
        event.stopPropagation();
        onDone(false);
      }}
    >
      <p id={id}>{question.words}</p>
      {refused && (
        <p className="rf-ask-no" role="alert">
          {refused}
        </p>
      )}
      <div className="rf-acts">
        <button
          type="button"
          className="rf-go"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setRefused(null);
            void question.run().then((why) => {
              setBusy(false);
              if (why === null) onDone(true);
              else setRefused(why);
            });
          }}
        >
          {busy ? "Working" : question.yes}
        </button>
        <button
          ref={cancel}
          type="button"
          className="rf-text"
          disabled={busy}
          onClick={() => onDone(false)}
        >
          {no}
        </button>
      </div>
    </div>
  );
}
