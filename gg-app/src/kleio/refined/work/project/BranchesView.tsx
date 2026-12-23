// The project's branches: move to one, or start one.

import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, GitBranchIcon } from "@phosphor-icons/react";
import { useNow, whenWords } from "../../rows";
import { useGitRead, type Branch, type Branches, type GitDesk, type NoRepo } from "./git";
import { History } from "./History";
import { AddLine, Ask, Calm, FindLine, Trouble, Two } from "./view";
import "./github.css";

const SWITCH = "/git/switch";
const MAKE = "/git/branch";

/** Why nothing can be changed just now. `mine` are the changes that speak for themselves. */
export function heldWords(desk: GitDesk, mine: readonly string[]): string | null {
  if (desk.running) return "Kleio is working. You can do this when it finishes.";
  if (desk.changing && !mine.includes(desk.changing))
    return "A change is being made. You can do this when it finishes.";
  return null;
}

function tagOf(branch: Branch): string | null {
  if (branch.worktree) return "In use elsewhere";
  if (branch.merged) return "Merged";
  return branch.gone ? "Deleted on GitHub" : null;
}

function BranchRow({
  branch,
  desk,
  unsaved,
  asked,
  now,
  onAsk,
  onMoved,
}: {
  branch: Branch;
  desk: GitDesk;
  /** Something isn't committed, so the host won't switch. */
  unsaved: boolean;
  asked: boolean;
  now: number;
  onAsk: (open: boolean) => void;
  onMoved: () => void;
}): React.ReactElement {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const { name } = branch;
  const tag = tagOf(branch);
  const when = branch.at === null ? "" : whenWords({ at: branch.at, ago: "" }, now, true);
  const switching = desk.changing === SWITCH;
  const open = asked && (switching || (!desk.running && !desk.changing));
  const stuck = branch.worktree
    ? `${name} is open in another folder, so it can't be opened here too.`
    : unsaved
      ? "Some changes aren't committed yet. Commit or undo them first, then switch."
      : null;
  return (
    <li>
      <button
        ref={button}
        type="button"
        className="rf-item"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={desk.running || desk.changing !== null}
        onClick={() => onAsk(!asked)}
      >
        <GitBranchIcon size={16} aria-hidden="true" />
        <Two name={name} under={branch.subject} />
        {tag ? (
          <span className="rf-tag rf-branch-tag">{tag}</span>
        ) : (
          when && <span className="rf-when">{when}</span>
        )}
      </button>
      {open && (
        <div id={id}>
          {stuck && !switching ? (
            <p className="rf-view-note" role="status">
              {stuck}
            </p>
          ) : (
            <Ask
              question={{
                words: `Switch to ${name}? The files in this project change to the ones on that branch.`,
                yes: "Switch",
                run: async () => {
                  const reply = await desk.change(SWITCH, { branch: name });
                  return reply.ok ? null : reply.error;
                },
              }}
              onDone={(made) => {
                onAsk(false);
                if (made) onMoved();
                else button.current?.focus();
              }}
            />
          )}
        </div>
      )}
    </li>
  );
}

function NewBranch({
  desk,
  unsaved,
  onDone,
}: {
  desk: GitDesk;
  unsaved: boolean;
  onDone: (made: string | null) => void;
}): React.ReactElement {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  // A space typed at either end is a dash by now, and no branch may start with one.
  const wanted = name.replace(/\s+/g, "-").replace(/^-+|-+$/g, "");
  const held = desk.running || desk.changing !== null;
  const cancel = (): void => {
    if (!busy) onDone(null);
  };
  return (
    <form
      className="rf-branch-new"
      aria-label="New branch"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || held || !wanted) return;
        setBusy(true);
        setRefused(null);
        void desk.change(MAKE, { name: wanted }).then((reply) => {
          setBusy(false);
          if (reply.ok) onDone(wanted);
          else setRefused(reply.error);
        });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }}
    >
      <div className="rf-branch-line">
        <input
          ref={field}
          type="text"
          aria-label="Branch name"
          aria-invalid={refused !== null}
          aria-describedby={refused ? `${id}-no ${id}-note` : `${id}-note`}
          placeholder="Name it"
          value={name}
          maxLength={200}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          readOnly={busy}
          onChange={(event) => {
            const input = event.currentTarget;
            const typed = input.value;
            if (/\s/.test(typed) && !(event.nativeEvent as InputEvent).isComposing) {
              // Set here, not by React, so the cursor stays where it was.
              const at = input.selectionStart;
              input.value = typed.replace(/\s/g, "-");
              input.setSelectionRange(at, at);
            }
            setName(input.value);
          }}
        />
        <button type="submit" className="rf-go" disabled={busy || held || !wanted}>
          {busy ? "Working" : "Make it"}
        </button>
        <button type="button" className="rf-text" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
      {refused && (
        <p id={`${id}-no`} className="rf-branch-no" role="alert">
          {refused}
        </p>
      )}
      <p id={`${id}-note`} className="rf-branch-note">
        {unsaved
          ? "It starts from where you are now. Your uncommitted changes come along."
          : "It starts from where you are now."}
      </p>
    </form>
  );
}

export function BranchesView({ desk }: { desk: GitDesk }): React.ReactElement | null {
  const read = useGitRead<Branches | NoRepo>("/git/branches", true, desk.stamp);
  const now = useNow();
  const [query, setQuery] = useState("");
  /** The branch being asked about. */
  const [asked, setAsked] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const here = useRef<HTMLLIElement>(null);
  const adder = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes once the list has caught up. */
  const next = useRef<string | null>(null);

  const list = read.data?.repo ? read.data.branches : null;
  const current = list?.find((branch) => branch.current)?.name ?? null;
  useEffect(() => {
    if (next.current === null || next.current !== current) return;
    next.current = null;
    // Unless something else was picked up in the meantime.
    if (document.activeElement === document.body) here.current?.focus({ preventScroll: true });
  }, [current]);

  const trouble = read.error && <Trouble words={read.error} again={() => void read.again()} />;
  if (!read.data) {
    if (trouble) return trouble;
    if (read.missing) return null;
    return (
      <p className="rf-none" role="status">
        Reading the branches
      </p>
    );
  }
  if (!read.data.repo || !list)
    return <Calm title="No branches here">This folder doesn't use Git yet.</Calm>;

  const changes = desk.changes.data?.repo ? desk.changes.data : null;
  const unsaved = changes !== null && changes.files.length > 0;
  const held = heldWords(desk, [SWITCH, MAKE]);
  const needle = query.trim().toLowerCase();
  const found = needle
    ? list.filter((branch) => `${branch.name} ${branch.subject}`.toLowerCase().includes(needle))
    : list;
  const { more } = read.data;
  return (
    <>
      {trouble}
      <FindLine label="Find a branch" value={query} onChange={setQuery} />
      {held && (
        <p className="rf-view-note" role="status">
          {held}
        </p>
      )}
      <ul aria-label="Branches">
        {found.map((branch) =>
          branch.current ? (
            <li
              key={branch.name}
              ref={here}
              className="rf-item rf-branch-here"
              aria-current="true"
              tabIndex={-1}
            >
              <GitBranchIcon size={16} aria-hidden="true" />
              <Two name={branch.name} under={branch.subject} />
              <CheckIcon size={15} aria-hidden="true" />
            </li>
          ) : (
            <BranchRow
              key={branch.name}
              branch={branch}
              desk={desk}
              unsaved={unsaved}
              asked={asked === branch.name}
              now={now}
              onAsk={(open) => {
                setAsked(open ? branch.name : null);
                if (open) setMaking(false);
              }}
              onMoved={() => {
                next.current = branch.name;
              }}
            />
          ),
        )}
      </ul>
      {!found.length && (
        <p className="rf-none" role="status">
          {needle ? "Nothing matches that." : "No branches yet."}
        </p>
      )}
      {more > 0 && (
        <p className="rf-view-note">
          {more === 1 ? "1 older branch isn't shown." : `${more} older branches aren't shown.`}
        </p>
      )}
      <div ref={adder}>
        {making ? (
          <NewBranch
            desk={desk}
            unsaved={unsaved}
            onDone={(made) => {
              next.current = made;
              setMaking(false);
              if (made === null)
                requestAnimationFrame(() => adder.current?.querySelector("button")?.focus());
            }}
          />
        ) : (
          <AddLine
            disabled={desk.running || desk.changing !== null}
            onClick={() => {
              setAsked(null);
              setMaking(true);
            }}
          >
            New branch
          </AddLine>
        )}
      </div>
      {changes && <History changes={changes} />}
    </>
  );
}
