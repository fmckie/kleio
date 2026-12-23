// What has changed in the project and isn't committed yet, and the ways to commit it or
// put it back.

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckIcon, MagicWandIcon } from "@phosphor-icons/react";
import { Fold } from "../../Fold";
import { keep, readKept } from "../../kept";
import { changeGit, useGitRead } from "./git";
import type { ChangedFile, Changes, FileDiff, GitDesk } from "./git";
import { History } from "./History";
import { Ask, Calm, OpenRow, PlusMinus, Trouble, Two, ViewTitle } from "./view";
import type { Question } from "./view";
import "./changes.css";

type Way = "commit" | "push" | "pull";

const KEPT = "kleio.commit";
const LONGEST_NOTE = 5000;
const WAYS: Record<Way, { name: string; why: string }> = {
  commit: { name: "Commit", why: "Keep it in this project" },
  push: { name: "Commit and push", why: "Send it to GitHub too" },
  pull: { name: "Commit and open a pull request", why: "Send it, and ask for a review" },
};
const HALF: Record<Exclude<Changes["state"], "clean">, string> = {
  merging: "A merge is half finished",
  rebasing: "A rebase is half finished",
  "cherry-picking": "A cherry-pick is half finished",
  reverting: "A revert is half finished",
};
const COPY = "Kleio keeps a copy, so you can bring it back.";
const OLDER = "No branch: you're looking at an older version";

interface Committed {
  readonly hash: string;
  readonly way: Way;
  readonly note: string;
  readonly pushed: boolean;
  readonly pull: { readonly number: number; readonly url: string } | null;
  readonly warning: string | null;
  /** What was on screen then, until the project is read again. */
  readonly over: Changes;
}
interface Undone {
  readonly saved: string;
  readonly files: number;
}

const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const count = (data: Changes): number => data.files.length + data.more;
/** Where a push goes, in the words people know it by. */
const placeOf = (data: Changes): string =>
  data.github || !data.upstream ? "GitHub" : data.upstream;
const aheadWords = (n: number, place: string): string =>
  `${many(n, "commit")} ${n === 1 ? "isn't" : "aren't"} on ${place} yet.`;
const behindWords = (n: number, place: string): string =>
  `${place} has ${many(n, "commit")} you don't have here.`;

function waysFor(data: Changes): readonly Way[] {
  if (!data.branch || !(data.github || data.upstream)) return ["commit"];
  return /^(main|master)$/.test(data.branch) ? ["commit", "push"] : ["commit", "push", "pull"];
}

function keptWay(): Way {
  const { way } = readKept(KEPT);
  return way === "push" || way === "pull" ? way : "commit";
}

// ── The note ────────────────────────────────────────────────────────────────

interface Note {
  readonly words: string;
  readonly writing: boolean;
  readonly trouble: string | null;
  readonly put: (words: string) => void;
  readonly write: () => Promise<void>;
  /** Empties it, and lets go of any words still being written. */
  readonly clear: () => void;
}

function useNote(): Note {
  const [words, setWords] = useState("");
  const [writing, setWriting] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const latest = useRef({ words: "", turn: 0, writing: false });
  const put = useCallback((next: string): void => {
    latest.current.words = next;
    setWords(next);
    setTrouble(null);
  }, []);
  const settle = useCallback((): void => {
    latest.current.writing = false;
    setWriting(false);
  }, []);
  const write = useCallback(async (): Promise<void> => {
    if (latest.current.writing) return;
    latest.current.writing = true;
    const turn = ++latest.current.turn;
    const before = latest.current.words;
    setWriting(true);
    setTrouble(null);
    const reply = await changeGit<{ message: string }>("/git/message", {});
    if (turn !== latest.current.turn) return;
    settle();
    if (!reply.ok) setTrouble(reply.error);
    // Words typed meanwhile are the person's own: they stay.
    else if (latest.current.words === before)
      put((reply.data.message.trim().split(/\r?\n/)[0] ?? "").slice(0, LONGEST_NOTE));
  }, [put, settle]);
  const clear = useCallback((): void => {
    latest.current.turn++;
    settle();
    put("");
  }, [put, settle]);
  return { words, writing, trouble, put, write, clear };
}

// ── Asking ──────────────────────────────────────────────────────────────────

/** Whether a question is open. When it is taken back, the button that asked has focus again. */
function useAsking(
  desk: GitDesk,
): [boolean, () => void, (made: boolean) => void, React.RefObject<HTMLButtonElement | null>] {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  // A run that starts now would make the question out of date.
  if (asking && desk.running && desk.changing === null) setAsking(false);
  useEffect(() => {
    if (asking || !back.current) return;
    back.current = false;
    button.current?.focus();
  }, [asking]);
  const ask = useCallback((): void => setAsking(true), []);
  const done = useCallback((made: boolean): void => {
    back.current = !made;
    setAsking(false);
  }, []);
  return [asking, ask, done, button];
}

/** A button that asks once, in its own place, before it changes anything. */
function AskButton({
  desk,
  className = "rf-text",
  disabled = false,
  question,
  children,
}: {
  desk: GitDesk;
  className?: string;
  disabled?: boolean;
  question: Question;
  children: React.ReactNode;
}): React.ReactElement {
  const [asking, ask, done, button] = useAsking(desk);
  if (asking) return <Ask question={question} onDone={done} />;
  return (
    <button
      ref={button}
      type="button"
      className={className}
      disabled={disabled || desk.running || desk.changing !== null}
      onClick={ask}
    >
      {children}
    </button>
  );
}

// ── One file ────────────────────────────────────────────────────────────────

const SIGN = { same: " ", added: "+", removed: "-" } as const;

function Lines({ file, name, desk }: { file: ChangedFile; name: string; desk: GitDesk }) {
  // While Kleio works only the list is read again, so a file that moved on asks for itself.
  const mark = `${file.status} ${file.added} ${file.removed}`;
  const [seen, setSeen] = useState({ mark, turn: 0 });
  if (seen.mark !== mark) setSeen({ mark, turn: seen.turn + 1 });
  const { data, error, missing, again } = useGitRead<FileDiff>(
    `/git/diff?path=${encodeURIComponent(file.path)}`,
    true,
    desk.stamp + seen.turn,
  );
  const wrong = error ?? (missing ? "Kleio can't show this file's changes." : null);
  return (
    <>
      {wrong && <Trouble words={wrong} again={() => void again()} />}
      {!data && !wrong && (
        <p className="rf-diff-say" role="status">
          Reading the changes
        </p>
      )}
      {data?.binary && (
        <p className="rf-diff-say">This isn't a text file, so there are no lines.</p>
      )}
      {data && !data.binary && !data.lines.length && (
        <p className="rf-diff-say">No lines changed in this file.</p>
      )}
      {data && !data.binary && data.lines.length > 0 && (
        <pre className="rf-diff" role="group" tabIndex={0} aria-label={`Changes in ${name}`}>
          {data.lines.map((line, i) =>
            line.kind === "hunk" ? (
              <span key={i} className="is-hunk" data-n="">
                {line.text.replace(/^@@.*?@@ ?/, "") || "…"}
              </span>
            ) : (
              <span
                key={i}
                className={line.kind === "same" ? undefined : `is-${line.kind}`}
                data-n={line.kind === "removed" ? "" : (line.n ?? "")}
              >
                {SIGN[line.kind]}
                {line.text}
              </span>
            ),
          )}
        </pre>
      )}
      {data?.cut && (
        <p className="rf-diff-say">This is only the start. The file has more changes.</p>
      )}
    </>
  );
}

function underFile(file: ChangedFile, folder: string): string {
  const from = file.from ?? "";
  const cut = from.lastIndexOf("/");
  const old = from.slice(0, Math.max(cut, 0)) === folder ? from.slice(cut + 1) : from;
  const word = {
    added: "new",
    untracked: "new",
    deleted: "deleted",
    renamed: old && `was ${old}`,
    conflict: "needs merging",
    changed: "",
  }[file.status];
  return [folder, word].filter(Boolean).join(", ");
}

function FileRow({
  file,
  desk,
  canUndo,
  undo,
}: {
  file: ChangedFile;
  desk: GitDesk;
  canUndo: boolean;
  undo: (paths?: readonly string[]) => Promise<string | null>;
}): React.ReactElement {
  const cut = file.path.lastIndexOf("/");
  const name = file.path.slice(cut + 1);
  const isNew = file.status === "added" || file.status === "untracked";
  return (
    <OpenRow
      front={
        <>
          <Two name={name} under={underFile(file, file.path.slice(0, Math.max(cut, 0)))} />
          <PlusMinus added={file.added} removed={file.removed} />
        </>
      }
    >
      <Lines file={file} name={name} desk={desk} />
      {canUndo && (
        <div className="rf-acts">
          <AskButton
            desk={desk}
            question={{
              words: isNew
                ? `Remove ${name}? It's a new file. ${COPY}`
                : `Put ${name} back as it was? ${COPY}`,
              yes: "Undo this file",
              run: () => undo([file.path]),
            }}
          >
            Undo this file
          </AskButton>
        </div>
      )}
    </OpenRow>
  );
}

// ── The commit form ─────────────────────────────────────────────────────────

function commitQuestion(data: Changes, way: Way): string {
  const files = many(count(data), "file");
  const them = count(data) === 1 ? "it" : "them";
  const where = data.branch ? `on ${data.branch}` : "without a branch";
  const place = data.github ? `${data.github} on GitHub` : placeOf(data);
  if (way === "push") return `Commit ${files} ${where} and push ${them} to ${place}?`;
  if (way === "pull")
    return `Commit ${files} ${where}, push ${them} to ${place} and open a pull request?`;
  return `Commit ${files} ${where}? This stays in the project and isn't sent anywhere.`;
}

function CommitForm({
  data,
  desk,
  note,
  commit,
  onReview,
}: {
  data: Changes;
  desk: GitDesk;
  note: Note;
  commit: (way: Way) => Promise<string | null>;
  onReview?: () => void;
}): React.ReactElement {
  const why = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const split = useRef<HTMLSpanElement>(null);
  const [asking, ask, done, button] = useAsking(desk);
  const [picked, setPicked] = useState<Way>(keptWay);
  const [open, setOpen] = useState(false);
  const [empty, setEmpty] = useState(false);
  const ways = waysFor(data);
  const way = ways.includes(picked) ? picked : "commit";
  const busy = desk.running || desk.changing !== null;
  const bare = empty && !note.words.trim();
  const main = (
    <button ref={button} type="submit" className="rf-go" disabled={busy}>
      {WAYS[way].name}
    </button>
  );
  const review = (
    <button
      type="button"
      className="rf-text"
      onClick={() => {
        desk.fill("Review these changes before I commit them.");
        onReview?.();
      }}
    >
      Review first
    </button>
  );
  return (
    <form
      className="rf-commit"
      aria-label="Commit"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || asking) return;
        if (note.words.trim()) {
          setOpen(false);
          ask();
        } else {
          setEmpty(true);
          field.current?.focus();
        }
      }}
    >
      <div className="rf-commit-note">
        {/* As tall as its words, so a long message is read before it is kept. */}
        <span className="rf-commit-words" data-words={note.words}>
          <textarea
            ref={field}
            rows={1}
            placeholder="What changed"
            aria-label="What changed"
            aria-invalid={bare || undefined}
            aria-describedby={bare ? why : undefined}
            maxLength={LONGEST_NOTE}
            autoComplete="off"
            readOnly={asking}
            value={note.words}
            onChange={(event) => note.put(event.target.value.replace(/\s*\n\s*/g, " "))}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
          />
        </span>
        <button
          type="button"
          className="rf-icon-btn"
          aria-label="Write it for me"
          title="Write it for me"
          disabled={busy || asking || note.writing}
          onClick={() => void note.write()}
        >
          <MagicWandIcon size={16} aria-hidden="true" />
        </button>
      </div>
      {note.writing && (
        <p className="rf-commit-say" role="status">
          Writing it for you
        </p>
      )}
      {note.trouble && (
        <p className="rf-commit-no" role="alert">
          {note.trouble}
        </p>
      )}
      {bare && (
        <p id={why} className="rf-commit-no" role="alert">
          Say what changed first. Every commit needs a note.
        </p>
      )}
      {asking ? (
        <Ask
          question={{
            words: commitQuestion(data, way),
            yes: WAYS[way].name,
            run: () => commit(way),
          }}
          onDone={done}
        />
      ) : ways.length === 1 ? (
        <div className="rf-acts">
          {main}
          {review}
        </div>
      ) : (
        <Fold
          name="Other ways to commit"
          className="rf-go rf-ways-btn"
          open={open}
          onOpenChange={setOpen}
          row={(arrow) => (
            <div className="rf-acts">
              <span ref={split} className="rf-split">
                {main}
                {arrow}
              </span>
              {review}
            </div>
          )}
        >
          <ul className="rf-ways">
            {ways.map((one) => (
              <li key={one}>
                <button
                  type="button"
                  className="rf-way"
                  aria-pressed={one === way}
                  onClick={() => {
                    setPicked(one);
                    keep(KEPT, { way: one });
                    setOpen(false);
                    split.current?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
                  }}
                >
                  <span>
                    {WAYS[one].name}
                    <small>
                      {one === "push" ? `Send it to ${placeOf(data)} too` : WAYS[one].why}
                    </small>
                  </span>
                  <CheckIcon size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </form>
  );
}

// ── The view ────────────────────────────────────────────────────────────────

const DRAWN_CHECK = (
  <svg
    className="rf-drawn"
    width="44"
    height="44"
    viewBox="0 0 44 44"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="22" cy="22" r="20" pathLength="1" />
    <path d="M14 22.5l5.5 5.5L30.5 17" pathLength="1" />
  </svg>
);

/** What to say under the title of a list of changes. */
function standing(data: Changes): string | null {
  if (data.state !== "clean") return `${HALF[data.state]}. Finish it first, then commit here.`;
  if (data.detached) return OLDER;
  const place = placeOf(data);
  const words = [
    data.ahead > 0 && aheadWords(data.ahead, place),
    data.behind > 0 && behindWords(data.behind, place),
  ].filter(Boolean);
  return words.length ? words.join(" ") : null;
}

export function ChangesView({
  desk,
  onReview,
  start,
}: {
  desk: GitDesk;
  onReview?: () => void;
  /** What to press when the project has no Git yet. */
  start?: React.ReactNode;
}): React.ReactElement | null {
  const { data, error, missing, again } = desk.changes;
  const note = useNote();
  const [made, setMade] = useState<Committed | null>(null);
  const [undone, setUndone] = useState<Undone | null>(null);
  const trouble = error && <Trouble words={error} again={() => void again()} />;

  if (!data) {
    if (trouble) return trouble;
    if (missing) return null;
    return (
      <p className="rf-none" role="status">
        Looking for changes
      </p>
    );
  }
  if (!data.repo)
    return (
      <>
        {trouble}
        <Calm title="No Git here yet" action={start}>
          Git keeps every version of your files.
        </Calm>
      </>
    );

  const commit = async (way: Way): Promise<string | null> => {
    const message = note.words.trim();
    const reply = await desk.change<{
      hash: string;
      pushed: boolean;
      pull?: { number: number; url: string };
      warning?: string;
    }>("/git/commit", { message, push: way !== "commit", pull: way === "pull" });
    if (!reply.ok) return reply.error;
    const { hash, pushed, pull = null, warning = null } = reply.data;
    setMade({ hash, way, note: message, pushed, pull, warning, over: data });
    setUndone(null);
    note.clear();
    return null;
  };
  const uncommit = async (one: Committed): Promise<string | null> => {
    const reply = await desk.change("/git/uncommit", { hash: one.hash });
    if (!reply.ok) return reply.error;
    setMade(null);
    setUndone(null);
    if (!note.words.trim()) note.put(one.note);
    return null;
  };
  const push = async (): Promise<string | null> => {
    const reply = await desk.change("/git/push");
    if (!reply.ok) return reply.error;
    setMade(null);
    setUndone(null);
    return null;
  };
  const undo = async (paths?: readonly string[]): Promise<string | null> => {
    const reply = await desk.change<Undone>("/git/undo", paths ? { paths } : {});
    if (!reply.ok) return reply.error;
    setUndone({ saved: reply.data.saved, files: reply.data.files });
    return null;
  };
  const restore = async (saved: string): Promise<string | null> => {
    const reply = await desk.change("/git/undo/restore", { saved });
    if (!reply.ok) return reply.error;
    setUndone(null);
    return null;
  };

  const stale = made !== null && made.over === data;
  // What was said about a commit holds only while it is still the latest one.
  const latest = made && (stale || made.hash === data.head) ? made : null;
  const total = count(data);
  const place = placeOf(data);
  const calm = stale || total === 0;
  const half = data.state !== "clean";
  const ahead = stale ? (made.pushed || !data.upstream ? 0 : data.ahead + 1) : data.ahead;
  // The first push of a branch can fail before there is anything to be ahead of.
  const retry = latest !== null && latest.way !== "commit" && !latest.pushed;
  const canPush = !half && !data.detached && (ahead > 0 || retry);
  const canUncommit = !half && latest !== null && latest.way === "commit" && !latest.pushed;

  const pushButton = canPush && (
    <AskButton
      desk={desk}
      className="rf-quiet"
      disabled={stale}
      question={{
        words: `Push ${many(Math.max(ahead, 1), "commit")} on ${data.branch ?? "this branch"} to ${
          data.github ? `${data.github} on GitHub` : place
        }?`,
        yes: "Push",
        run: push,
      }}
    >
      Push
    </AskButton>
  );
  const uncommitButton = canUncommit && (
    <AskButton
      desk={desk}
      disabled={stale}
      question={{
        words: "Take back this commit? Your changes stay in the project, not committed.",
        yes: "Undo the commit",
        run: () => uncommit(latest),
      }}
    >
      Undo
    </AskButton>
  );
  const pull = latest?.pull;
  const openButton = pull && (
    <button type="button" className="rf-quiet" onClick={() => desk.open(pull.url)}>
      Open
    </button>
  );
  const waits = desk.running && (!calm || canPush || canUncommit || undone !== null) && (
    <p className="rf-view-note">Kleio is working. You can do this when it finishes.</p>
  );
  const back = undone && !half && (
    <div className="rf-changed">
      <p role="status">
        {undone.files === 1
          ? "1 file is back as it was."
          : `${undone.files} files are back as they were.`}
      </p>
      <AskButton
        desk={desk}
        question={{
          words: `Put your changes to ${many(undone.files, "file")} back?`,
          yes: undone.files === 1 ? "Bring it back" : "Bring them back",
          run: () => restore(undone.saved),
        }}
      >
        {undone.files === 1 ? "Bring it back" : "Bring them back"}
      </AskButton>
    </div>
  );
  const shared = pull
    ? "The pull request is open."
    : ahead > 0
      ? aheadWords(ahead, place)
      : latest?.pushed || (data.upstream && !stale)
        ? `It's on ${place} too.`
        : "It's saved in this project.";

  if (calm) {
    const title = half
      ? HALF[data.state as keyof typeof HALF]
      : data.head || latest
        ? "All committed"
        : "Nothing here yet";
    const words = half
      ? "Finish it first, then you can commit here."
      : data.detached
        ? `${OLDER}.`
        : data.head || latest
          ? [shared, !stale && data.behind > 0 && behindWords(data.behind, place)]
              .filter(Boolean)
              .join(" ")
          : "New files will show up here.";
    return (
      <>
        {trouble}
        {back}
        <Calm
          art={!half && (data.head || latest) ? DRAWN_CHECK : undefined}
          title={title}
          action={
            <>
              {latest?.warning && (
                <div className="rf-changed" role="alert">
                  <p className="rf-changed-warn">{latest.warning}</p>
                </div>
              )}
              {(openButton || pushButton || uncommitButton) && (
                <div className="rf-acts">
                  {openButton}
                  {pushButton}
                  {uncommitButton}
                </div>
              )}
              {waits}
            </>
          }
        >
          {words}
        </Calm>
        <History changes={data} />
      </>
    );
  }

  return (
    <>
      {trouble}
      {back}
      {latest && (
        <div className="rf-changed">
          <p role="status">Committed. {shared}</p>
          {openButton}
          {uncommitButton}
          {latest.warning && (
            <p className="rf-changed-warn" role="alert">
              {latest.warning}
            </p>
          )}
        </div>
      )}
      <ViewTitle title={`${many(total, "file")} changed`} under={standing(data)}>
        <PlusMinus added={data.added} removed={data.removed} />
      </ViewTitle>
      {!half && waits}
      <ul>
        {data.files.map((file) => (
          <FileRow key={file.path} file={file} desk={desk} canUndo={!half} undo={undo} />
        ))}
      </ul>
      {data.more > 0 && (
        <p className="rf-view-note">
          {data.more === 1 ? "1 more file isn't" : `${data.more} more files aren't`} listed here.
        </p>
      )}
      {!half && (
        <>
          <CommitForm data={data} desk={desk} note={note} commit={commit} onReview={onReview} />
          <div className="rf-undo-all">
            <AskButton
              desk={desk}
              question={{
                words: `Undo all changes in ${many(total, "file")}? New files are removed. ${COPY}`,
                yes: "Undo all changes",
                run: () => undo(),
              }}
            >
              Undo all changes
            </AskButton>
          </div>
        </>
      )}
    </>
  );
}
