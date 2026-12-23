// A section's list on the Mac: one line a row, the rest a press away.

import { useState } from "react";
import { Fold } from "./Fold";
import { LastSaid, RemoveAsk, RenameField } from "./RowActs";
import { findRows, splitEarlier, useNow, whenWords, type RoomRow } from "./rows";

function Row({ row, now, busy }: { row: RoomRow; now: number; busy: boolean }): React.ReactElement {
  const [renaming, setRenaming] = useState(false);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const { note, remove, rename } = row;
  const off = busy || row.leaving === true;
  return (
    <li className={`rf-row${row.leaving ? " is-leaving" : ""}`}>
      <Fold
        className="rf-icon-btn rf-row-more"
        name={`More about ${row.title}`}
        open={open}
        onOpenChange={(on) => {
          setOpen(on);
          setAsking(false);
        }}
        row={(more) => (
          <div className="rf-row-line">
            {renaming && rename ? (
              <RenameField
                rename={rename}
                label={`New name for ${row.title}`}
                onDone={() => setRenaming(false)}
              />
            ) : (
              <button
                type="button"
                className="rf-row-open"
                aria-current={row.current ? "true" : undefined}
                title={row.tip}
                disabled={off}
                onClick={row.open}
              >
                <span className="rf-row-title">{row.title}</span>
                {row.current && <span className="rf-row-note">Current session</span>}
                {note && (
                  <span
                    className={`rf-row-note${note.tone ? ` is-${note.tone}` : ""}`}
                    title={note.tip}
                  >
                    {note.text}
                  </span>
                )}
                <span className="rf-when">{whenWords(row, now)}</span>
              </button>
            )}
            {more}
          </div>
        )}
      >
        <div className="rf-peek">
          <LastSaid last={row.last} />
          {asking && remove?.ask ? (
            <RemoveAsk
              remove={{ ...remove, ask: remove.ask }}
              busy={busy}
              onNo={() => setAsking(false)}
            />
          ) : (
            <div className="rf-peek-foot">
              <span>{row.facts}</span>
              <span className="rf-peek-acts">
                {rename && !renaming && (
                  <button
                    type="button"
                    className="rf-text"
                    aria-label={`Rename ${row.title}`}
                    disabled={off}
                    onClick={() => setRenaming(true)}
                  >
                    Rename
                  </button>
                )}
                {remove && !renaming && (
                  <button
                    type="button"
                    className="rf-text"
                    aria-label={remove.name}
                    disabled={off}
                    onClick={() => (remove.ask ? setAsking(true) : remove.run())}
                  >
                    {remove.act}
                  </button>
                )}
              </span>
            </div>
          )}
        </div>
      </Fold>
    </li>
  );
}

export function DeskRows({
  rows,
  query,
  busy = false,
  none = "Nothing matches that.",
}: {
  rows: readonly RoomRow[];
  query: string;
  /** Something is opening: nothing else can be pressed. */
  busy?: boolean;
  none?: string;
}): React.ReactElement {
  const now = useNow();
  const [older, setOlder] = useState(false);
  const searching = query.trim() !== "";
  const found = findRows(rows, query);
  const [recent, earlier] = searching ? [found, []] : splitEarlier(found, now);
  const draw = (row: RoomRow): React.ReactElement => (
    <Row key={row.key} row={row} now={now} busy={busy} />
  );
  if (searching && found.length === 0)
    return (
      <p className="rf-none" role="status">
        {none}
      </p>
    );
  return (
    <>
      <ul className="rf-rows">{recent.map(draw)}</ul>
      {earlier.length > 0 && (
        <Fold
          className="rf-text rf-older"
          label={older ? `Hide ${earlier.length} earlier` : `Show ${earlier.length} earlier`}
          open={older}
          onOpenChange={setOlder}
        >
          <ul className="rf-rows">{earlier.map(draw)}</ul>
        </Fold>
      )}
    </>
  );
}
