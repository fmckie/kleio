// Pull requests: what each one is, how its checks went, and merging it.

import { useRef, useState } from "react";
import { GitMergeIcon, GitPullRequestIcon } from "@phosphor-icons/react";
import { useNow } from "../../rows";
import { heldWords } from "./BranchesView";
import type { CheckCounts, GitDesk, Load, Pull, Pulls } from "./git";
import { agoWords, plainParagraphs, PlainWords, useGitHubList } from "./IssuesView";
import { Ask, Calm, OpenRow, PlusMinus, Sub, Two, ViewTitle } from "./view";
import "./github.css";

const MERGE = "/git/merge-pull";
/** A description longer than this is shortened until it is asked for. */
const SHORT = 280;

function checkWords(checks: CheckCounts | null): string {
  if (!checks || checks.total === 0) return "No checks";
  const { failed, running, passed, total } = checks;
  if (failed > 0) return total === 1 ? "The check failed" : `${failed} of ${total} checks failed`;
  if (running > 0) return total === 1 ? "The check is running" : "Checks are running";
  if (passed < total) return `${passed} of ${total} checks pass`;
  return total === 1 ? "The check passes" : `All ${total} checks pass`;
}

function underWords(pull: Pull, now: number): string {
  const said = {
    wanted: "waiting for your review",
    approved: "approved",
    changes: "changes asked for",
    none: `opened ${agoWords(pull.at, now)}`,
  }[pull.review];
  return `#${pull.number}, ${said}`;
}

/** Why it can't be merged, or null when it can. */
function whyNot(pull: Pull): string | null {
  if (pull.draft) return "It's still a draft, so it can't be merged yet.";
  if (pull.mergeable === "no")
    return `It clashes with ${pull.base}. That has to be sorted out before it can be merged.`;
  if (pull.checks && pull.checks.failed > 0)
    return "It can't be merged until its failed checks pass.";
  if (pull.checks && pull.checks.running > 0) return "It can be merged once its checks finish.";
  if (pull.review === "changes") return "Changes were asked for, so it can't be merged yet.";
  return null;
}

/** As many whole words as fit, over as many paragraphs as that takes. */
function shorten(parts: readonly string[]): readonly string[] {
  const out: string[] = [];
  let left = SHORT;
  for (const part of parts) {
    if (part.length > left) {
      const cut = part.slice(0, left).replace(/\s+\S*$/, "");
      if (left > 40 || !out.length) out.push(`${cut}…`);
      break;
    }
    out.push(part);
    left -= part.length;
  }
  return out;
}

function PullWords({ body }: { body: string }): React.ReactElement | null {
  const [all, setAll] = useState(false);
  const parts = plainParagraphs(body);
  if (!parts.length) return null;
  const long = parts.reduce((sum, part) => sum + part.length, 0) > SHORT;
  return (
    <>
      <PlainWords parts={long && !all ? shorten(parts) : parts} />
      {long && (
        <button
          type="button"
          className="rf-text rf-pull-all"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

/** The one being asked about, as it was when the question was put. */
interface Asked {
  readonly number: number;
  readonly head: string;
}

interface Merging {
  readonly asked: Asked | null;
  readonly ask: (asked: Asked | null) => void;
  /** Merged from here, though the list may not say so yet. */
  readonly sent: ReadonlySet<number>;
  readonly onSent: (pull: Pull, warning: string | undefined) => void;
}

function PullDetail({
  pull,
  desk,
  merging,
}: {
  pull: Pull;
  desk: GitDesk;
  merging: Merging;
}): React.ReactElement {
  const back = useRef(false);
  const { asked, ask, sent, onSent } = merging;
  const gone = sent.has(pull.number);
  const why = whyNot(pull);
  const busy = desk.changing === MERGE;
  // New commits since the question was put would be merged unseen, so it is put again.
  const asking =
    asked?.number === pull.number &&
    asked.head === pull.head &&
    (busy || (!gone && !why && !desk.running && !desk.changing));
  return (
    <div className="rf-pull">
      <PullWords body={pull.body} />
      <p className={`rf-pull-checks${pull.checks?.failed ? " is-warn" : ""}`}>
        {checkWords(pull.checks)}
      </p>
      {!gone && why && <p className="rf-pull-why">{why}</p>}
      {asking && (
        <Ask
          question={{
            words: `Merge "${pull.title}" into ${pull.base}? It is merged on GitHub, for everyone.`,
            yes: "Merge it",
            run: async () => {
              const reply = await desk.change<{ warning?: string }>(MERGE, {
                number: pull.number,
                head: pull.head,
              });
              if (!reply.ok) return reply.error;
              onSent(pull, reply.data.warning);
              return null;
            },
          }}
          onDone={(made) => {
            back.current = !made;
            ask(null);
          }}
        />
      )}
      <div className="rf-acts">
        {!asking && !gone && !why && (
          <button
            ref={(button) => {
              if (!button || !back.current) return;
              back.current = false;
              button.focus();
            }}
            type="button"
            className="rf-go"
            disabled={desk.running || desk.changing !== null}
            onClick={() => ask({ number: pull.number, head: pull.head })}
          >
            Merge it
          </button>
        )}
        <button
          type="button"
          className="rf-text"
          onClick={() => desk.fill(`Changes for #${pull.number}: `)}
        >
          Ask for changes
        </button>
        <button type="button" className="rf-text" onClick={() => desk.open(pull.url)}>
          Open on GitHub
        </button>
      </div>
    </div>
  );
}

function Size({ pull }: { pull: Pull }): React.ReactElement {
  return (
    <>
      {pull.draft && <span className="rf-tag">Draft</span>}
      <PlusMinus added={pull.added} removed={pull.removed} />
    </>
  );
}

export function PullsView({
  desk,
  pulls,
}: {
  desk: GitDesk;
  pulls: Load<Pulls>;
  /** "owner/name" on GitHub. */
  repo: string | null;
}): React.ReactElement {
  const now = useNow();
  const { items, trouble, instead } = useGitHubList<Pull>(pulls, "Reading the pull requests");
  const [asked, setAsked] = useState<Asked | null>(null);
  const [sent, setSent] = useState<ReadonlySet<number>>(new Set());
  const [told, setTold] = useState<{ words: string; warn: boolean } | null>(null);
  if (!items)
    return (
      <>
        {trouble}
        {instead}
      </>
    );
  const open = items.filter((pull) => pull.state === "open");
  const merged = items.filter((pull) => pull.state === "merged");
  const [first, ...others] = open;
  const held = open.some((pull) => !sent.has(pull.number) && !whyNot(pull))
    ? heldWords(desk, [MERGE])
    : null;
  const merging: Merging = {
    asked,
    ask: (one) => {
      setAsked(one);
      if (one) setTold(null);
    },
    sent,
    onSent: (pull, warning) => {
      setSent((was) => new Set(was).add(pull.number));
      setTold({ words: warning || `#${pull.number} is merged.`, warn: Boolean(warning) });
    },
  };
  return (
    <>
      {trouble}
      <div role="status">
        {told && <p className={`rf-view-note${told.warn ? " is-warn" : ""}`}>{told.words}</p>}
        {held && <p className="rf-view-note">{held}</p>}
      </div>
      {first ? (
        <section key={first.number} aria-label={first.title}>
          <ViewTitle title={first.title} under={underWords(first, now)}>
            <Size pull={first} />
          </ViewTitle>
          <PullDetail pull={first} desk={desk} merging={merging} />
        </section>
      ) : (
        <Calm title="No open pull requests" />
      )}
      {others.length > 0 && (
        <>
          <Sub>Also open</Sub>
          <ul aria-label="Also open">
            {others.map((pull) => (
              <OpenRow
                key={pull.number}
                front={
                  <>
                    <GitPullRequestIcon size={16} aria-hidden="true" />
                    <Two name={pull.title} under={underWords(pull, now)} />
                    <Size pull={pull} />
                  </>
                }
              >
                <PullDetail pull={pull} desk={desk} merging={merging} />
              </OpenRow>
            ))}
          </ul>
        </>
      )}
      {merged.length > 0 && (
        <>
          <Sub>Merged</Sub>
          <ul aria-label="Merged">
            {merged.map((pull) => (
              <li key={pull.number}>
                <button
                  type="button"
                  className="rf-item"
                  title="Open on GitHub"
                  onClick={() => desk.open(pull.url)}
                >
                  <GitMergeIcon size={16} aria-hidden="true" />
                  <Two
                    name={pull.title}
                    under={`#${pull.number}, ${agoWords(pull.mergedAt ?? pull.at, now)}`}
                  />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
