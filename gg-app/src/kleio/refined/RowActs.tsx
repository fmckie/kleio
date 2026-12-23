// What a row says and does once it is opened: the last words, a few facts, a new
// name, and one question before anything goes.

import { useEffect, useId, useRef, useState } from "react";
import type { RoomRow, RowRemove, RowRename } from "./rows";

/** The last thing said. Read when the row opens, once. */
export function LastSaid({ last }: { last: RoomRow["last"] }): React.ReactElement | null {
  const [said, setSaid] = useState<string | null | undefined>(() =>
    typeof last === "function" ? undefined : (last ?? null),
  );
  const first = useRef(last);
  useEffect(() => {
    if (typeof first.current !== "function") return;
    let gone = false;
    void first
      .current()
      .catch(() => null)
      .then((words) => {
        if (!gone) setSaid(words);
      });
    return () => {
      gone = true;
    };
  }, []);
  if (said === undefined) return <p className="rf-peek-wait" aria-hidden="true" />;
  return said ? <p className="rf-peek-said">{said}</p> : null;
}

/** A new name, in place of the old one. */
export function RenameField({
  rename,
  label,
  onDone,
}: {
  rename: RowRename;
  label: string;
  onDone: () => void;
}): React.ReactElement {
  const [value, setValue] = useState(rename.value);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);
  const clean = value.replace(/\s+/g, " ").trim();
  const blocked = saving || (!clean && rename.own === undefined);
  async function save(): Promise<void> {
    if (blocked) return;
    if (clean === rename.value.trim()) return onDone();
    setSaving(true);
    setProblem(null);
    const refused = await rename.save(clean);
    if (refused === null) return onDone();
    setSaving(false);
    setProblem(refused);
    field.current?.focus({ preventScroll: true });
  }
  return (
    <form
      className="rf-rename"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onDone();
      }}
    >
      <input
        ref={field}
        type="text"
        value={value}
        maxLength={rename.max}
        placeholder={rename.own}
        aria-label={label}
        aria-invalid={problem !== null || undefined}
        aria-describedby={problem ? id : undefined}
        enterKeyHint="done"
        autoComplete="off"
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" className="rf-text" disabled={blocked}>
        {saving ? "Saving…" : "Save"}
      </button>
      <button type="button" className="rf-text" onClick={onDone}>
        Cancel
      </button>
      {problem && (
        <p id={id} className="rf-problem" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

/** Asked once, where it was pressed. Focus starts on the way out. */
export function RemoveAsk({
  remove,
  busy,
  onNo,
}: {
  remove: RowRemove & { ask: NonNullable<RowRemove["ask"]> };
  busy: boolean;
  onNo: () => void;
}): React.ReactElement {
  const no = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => no.current?.focus({ preventScroll: true }), []);
  return (
    <div
      className="rf-ask-once"
      role="alertdialog"
      aria-labelledby={id}
      onBlur={(event) => {
        // Going on to something else is a no. Pressing a button in WebKit focuses the page around it.
        const to = event.relatedTarget;
        const here = event.currentTarget;
        if (to instanceof Node && !here.contains(to) && !to.contains(here)) onNo();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onNo();
      }}
    >
      <p id={id}>{remove.ask.words}</p>
      <span className="rf-peek-acts">
        <button ref={no} type="button" className="rf-text" onClick={onNo}>
          {remove.ask.no}
        </button>
        <button
          type="button"
          className="rf-text is-you"
          disabled={busy}
          aria-label={`${remove.ask.yes}: ${remove.name}`}
          onClick={() => {
            onNo();
            remove.run();
          }}
        >
          {remove.ask.yes}
        </button>
      </span>
    </div>
  );
}
