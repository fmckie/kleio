// What is open on GitHub: read one, hand it to Kleio, or go and see it there.

import { useState } from "react";
import { RecordIcon } from "@phosphor-icons/react";
import { plainSummary } from "../../../blobFormat";
import { useNow, whenWords } from "../../rows";
import {
  NO_GITHUB,
  type GitDesk,
  type Issue,
  type Issues,
  type Load,
  type Unavailable,
} from "./git";
import { AddLine, Calm, FindLine, OpenRow, Trouble, Two } from "./view";
import "./github.css";

/** "3d ago" */
export function agoWords(at: number, now: number): string {
  const when = whenWords({ at, ago: "" }, now, true);
  return when === "now" ? "just now" : `${when} ago`;
}

/** GitHub's Markdown as plain paragraphs. Each heading and list item is its own. */
export function plainParagraphs(text: string): readonly string[] {
  return text
    .replace(/\r/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(?:img|details|summary|br|p|div|sub|sup|picture|source|kbd)\b[^>\n]*>/gi, " ")
    .replace(/^\s*(?:```|~~~).*$/gm, "")
    .replace(/^ {0,3}#{1,6}\s.*$/gm, "\n$&\n")
    .replace(/^[ \t]*(?:[-*+]|\d+\.)\s/gm, "\n$&")
    .split(/\n\s*\n/)
    .map((part) => plainSummary(part.trim()).replace(/^\[[ xX]\]\s+/, ""))
    .filter((part) => part && !/^[-*_\s]+$/.test(part));
}

export function PlainWords({ parts }: { parts: readonly string[] }): React.ReactElement {
  return (
    <div className="rf-plain">
      {parts.map((part, index) => (
        <p key={index}>{part}</p>
      ))}
    </div>
  );
}

type Listed<T> = Unavailable | { readonly available: true; readonly items: readonly T[] };

/**
 * GitHub's list, or what to show in its place. When GitHub drops out for a moment, what
 * it last said stays, with a line saying so.
 */
export function useGitHubList<T>(
  load: Load<Listed<T>>,
  reading: string,
): {
  readonly items: readonly T[] | null;
  readonly trouble: React.ReactNode;
  readonly instead: React.ReactNode;
} {
  const { data } = load;
  const [kept, setKept] = useState<readonly T[] | null>(null);
  if (data?.available && data.items !== kept) setKept(data.items);
  const again = (): void => void load.again();
  const trouble = load.error && <Trouble words={load.error} again={again} />;
  if (!data) {
    const wait = !trouble && !load.missing && (
      <p className="rf-none" role="status">
        {reading}
      </p>
    );
    return { items: null, trouble, instead: wait || null };
  }
  if (data.available) return { items: data.items, trouble, instead: null };
  const why = NO_GITHUB[data.reason];
  if (kept && (data.reason === "offline" || data.reason === "failed"))
    return {
      items: kept,
      trouble: trouble || <Trouble words={`${why.title}. ${why.words}`} again={again} />,
      instead: null,
    };
  return {
    items: null,
    trouble,
    instead: (
      <Calm
        title={why.title}
        action={
          // Linking the project isn't something another try can do.
          data.reason !== "no-remote" &&
          !trouble && (
            <button type="button" className="rf-quiet" onClick={again}>
              Try again
            </button>
          )
        }
      >
        {why.words}
      </Calm>
    ),
  };
}

function IssueRow({
  issue,
  desk,
  now,
}: {
  issue: Issue;
  desk: GitDesk;
  now: number;
}): React.ReactElement {
  const label = issue.labels[0];
  return (
    <OpenRow
      front={
        <>
          <RecordIcon size={16} aria-hidden="true" />
          <Two name={issue.title} under={`#${issue.number}, ${agoWords(issue.at, now)}`} />
          {label && (
            <span className={`rf-tag${label.toLowerCase() === "bug" ? " is-you" : ""}`}>
              {label}
            </span>
          )}
        </>
      }
    >
      <IssueBody issue={issue} desk={desk} />
    </OpenRow>
  );
}

function IssueBody({ issue, desk }: { issue: Issue; desk: GitDesk }): React.ReactElement {
  const parts = plainParagraphs(issue.body);
  return (
    <>
      <PlainWords parts={parts.length ? parts : ["Nothing more was written."]} />
      <div className="rf-acts">
        <button
          type="button"
          className="rf-quiet"
          onClick={() => desk.fill(`Fix "${issue.title}" (#${issue.number})`)}
        >
          Work on this
        </button>
        <button type="button" className="rf-text" onClick={() => desk.open(issue.url)}>
          Open on GitHub
        </button>
      </div>
    </>
  );
}

export function IssuesView({
  desk,
  issues,
  repo,
}: {
  desk: GitDesk;
  issues: Load<Issues>;
  /** "owner/name" on GitHub. */
  repo: string | null;
}): React.ReactElement {
  const now = useNow();
  const [query, setQuery] = useState("");
  const { items, trouble, instead } = useGitHubList<Issue>(issues, "Reading the issues");
  if (!items)
    return (
      <>
        {trouble}
        {instead}
      </>
    );
  const needle = query.trim().toLowerCase();
  const found = needle
    ? items.filter((issue) =>
        `${issue.title} #${issue.number} ${issue.labels.join(" ")}`.toLowerCase().includes(needle),
      )
    : items;
  return (
    <>
      {trouble}
      {items.length ? (
        <>
          <FindLine label="Find an issue" value={query} onChange={setQuery} />
          <ul aria-label="Issues">
            {found.map((issue) => (
              <IssueRow key={issue.number} issue={issue} desk={desk} now={now} />
            ))}
          </ul>
          {!found.length && (
            <p className="rf-none" role="status">
              Nothing matches that.
            </p>
          )}
        </>
      ) : (
        <Calm title="No open issues" />
      )}
      {repo && (
        <AddLine onClick={() => desk.open(`https://github.com/${repo}/issues/new`)}>
          New issue
        </AddLine>
      )}
    </>
  );
}
