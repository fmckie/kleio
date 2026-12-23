// What has been said in a group: who spoke, your own words, and how each turn ended.

import { formatClock } from "../../blobFormat";
import { lookOf } from "../../blobLook";
import type { Blob, GroupMessage, GroupTurnOutcome } from "../../kleioApi";
import { God } from "./God";
import { callsIn, listed } from "./RoomCrew";

export function RoomBy({
  blob,
  name,
  at,
  word,
}: {
  /** Undefined once the specialist is deleted: its name stays. */
  blob: Blob | undefined;
  name: string;
  at?: string;
  word?: string;
}): React.ReactElement {
  return (
    <p className="rf-talk-by cast-msg-who">
      {blob ? (
        <God look={lookOf(blob)} size={24} still />
      ) : (
        <span className="kleio-member-gone" aria-hidden="true" />
      )}
      {name}
      {word && <span className="rf-room-word"> {word}</span>}
      {at && <time dateTime={at}>{formatClock(at)}</time>}
    </p>
  );
}

/** Code, links and addresses in a reply: an @Name in one is not someone being called. */
const NOT_WORDS =
  /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|(`+)[^`][\s\S]*?\1|\n[ \t]*\n(?: {4}|\t).*(?:\n(?: {4}|\t).*)*|\]\([^)]*\)|(?:https?:\/\/|www\.)\S+|<[^>\n]*>/g;

/** A reply's Markdown with everyone it calls on in bold. */
export function boldCalls(text: string, members: readonly Blob[]): string {
  const words = text.replace(NOT_WORDS, (hit) => " ".repeat(hit.length));
  return callsIn(words, members)
    .filter(({ start }) => !/[\p{L}\p{N}\\]$/u.test(words.slice(0, start)))
    .reverse()
    .reduce(
      (t, { start, end }) => `${t.slice(0, start)}**${t.slice(start, end)}**${t.slice(end)}`,
      text,
    );
}

/** Your words as you typed them, with anyone you called on marked. */
export function RoomYours({
  message,
  members,
}: {
  message: GroupMessage;
  members: readonly Blob[];
}): React.ReactElement {
  const { text, at } = message;
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const { start, end } of callsIn(text, members)) {
    parts.push(
      text.slice(from, start),
      <span key={start} className="rf-room-called">
        {text.slice(start, end)}
      </span>,
    );
    from = end;
  }
  return (
    <div className="cast-msg is-you rf-room-yours">
      <time dateTime={at}>{formatClock(at)}</time>
      <p className="user-msg cast-bub">
        {parts}
        {text.slice(from)}
      </p>
    </div>
  );
}

function endingOf(name: string, { kind, reason }: GroupTurnOutcome): string {
  const why = reason ? `: ${reason}` : "";
  switch (kind) {
    case "timed_out":
      return `${name} stopped${why}`;
    case "failed":
      return reason === "you stopped it" ? `You stopped ${name}` : `${name} couldn’t finish${why}`;
    case "unavailable":
      return `${name} couldn’t start${why}`;
    case "budget_exhausted":
      return `${name} didn’t get a turn${why}`;
    default:
      return `${name}’s turn ended${why}`;
  }
}

/** Those with nothing to add share one line; a turn that went wrong says why on its own. */
export function RoomEndings({
  members,
  outcomes,
}: {
  members: readonly Blob[];
  outcomes: Readonly<Record<string, GroupTurnOutcome>>;
}): React.ReactElement | null {
  const quiet = members.filter((b) => outcomes[b.id]?.kind === "passed");
  const rest = members.flatMap((b) => {
    const outcome = outcomes[b.id];
    if (!outcome || outcome.kind === "passed" || outcome.kind === "replied") return [];
    return [{ id: b.id, words: endingOf(b.name, outcome) }];
  });
  if (quiet.length + rest.length === 0) return null;
  return (
    <div className="rf-room-endings">
      {quiet.length > 0 && <p>{listed(quiet.map((b) => b.name))} had nothing to add</p>}
      {rest.map(({ id, words }) => (
        <p key={id}>{words}</p>
      ))}
    </div>
  );
}
