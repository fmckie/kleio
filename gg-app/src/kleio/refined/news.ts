// What happened in a section since it was last open on this device, for its window
// (welcome/Welcome.tsx). Every line comes from what the host reports; with nothing to
// tell, no window opens.

import { useCallback, useEffect, useRef, useState } from "react";
import type { DiscoveredProject, GoalSummary, RecentSession } from "../../agent";
import { readableSessionTitle } from "../../session-title";
import { formatClock, plainSummary } from "../blobFormat";
import type { Blob, ProjectSummary } from "../kleioApi";
import { openWindow } from "../welcomeSeen";
import { awaySince, markVisit, type VisitedSection } from "./visits";

export interface NewsItem {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  /** What pressing it does, in a word or two. */
  readonly act: string;
  readonly open: () => void;
}
export interface SectionNews {
  readonly title: string;
  readonly body: string;
  /** Never empty. The first is what the main button opens. */
  readonly items: readonly NewsItem[];
  /** How many more there are. */
  readonly more: number;
  readonly go: string;
}

const SHOWN = 3;
/** The host's clock and this one may differ by a moment. */
const SLACK_MS = 5000;
const CLIP = 90;

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const count = (n: number, one: string, many: string): string =>
  `${NUMBERS[n] ?? n} ${n === 1 ? one : many}`;
const clip = (text: string): string =>
  text.length > CLIP ? `${text.slice(0, CLIP - 1).trimEnd()}…` : text;

/** "at 14:10", "yesterday at 14:10", "on Tue 3 Oct at 14:10". */
export function momentOf(ms: number, now = new Date()): string {
  const then = new Date(ms);
  const time = `at ${formatClock(then.toISOString())}`;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= midnight) return time;
  if (ms >= midnight - 86_400_000) return `yesterday ${time}`;
  const day = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `on ${day.format(then)} ${time}`;
}

function tell(
  words: Omit<SectionNews, "items" | "more">,
  items: readonly NewsItem[],
): SectionNews | null {
  if (items.length === 0) return null;
  return { ...words, items: items.slice(0, SHOWN), more: Math.max(0, items.length - SHOWN) };
}

/** Chats, or Motion's videos, with a reply that came after `since`. */
export function sessionNews(
  kind: "chat" | "motion",
  sessions: readonly RecentSession[],
  since: number,
  open: (session: RecentSession) => void,
): SectionNews | null {
  const items = sessions.flatMap((session) => {
    const at = session.lastActiveMs ?? 0;
    if (at <= since + SLACK_MS || session.lastFrom !== "assistant") return [];
    return [
      {
        key: session.path,
        title: readableSessionTitle(session.preview) || "(no preview)",
        detail: `Replied ${momentOf(at)}`,
        act: kind === "chat" ? "Read it" : "Look",
        open: () => open(session),
      },
    ];
  });
  const one = items.length === 1;
  return tell(
    kind === "chat"
      ? {
          title: one ? "Your answer is ready" : "Your answers are ready",
          body: `${count(items.length, "chat has a new reply", "chats have new replies")}.`,
          go: one ? "Read it" : "Read the newest",
        }
      : {
          title: one ? "Your video moved on" : "Your videos moved on",
          body: `${count(items.length, "video has a new reply", "videos have new replies")}.`,
          go: one ? "Open it" : "Open the newest",
        },
    items,
  );
}

/** Projects Kleio worked in after `since`, the ones with a question first. */
export function codeNews(
  projects: readonly DiscoveredProject[],
  working: readonly ProjectSummary[],
  since: number,
  open: (project: DiscoveredProject) => void,
): SectionNews | null {
  const found = working.flatMap((summary) => {
    const project = projects.find((one) => one.name === summary.name);
    const at = Date.parse(summary.lastActivity) || 0;
    return project && at > since + SLACK_MS ? [{ project, at, now: summary.now }] : [];
  });
  const asks = found.filter((one) => one.now?.state === "needs_you");
  const items = [...asks, ...found.filter((one) => !asks.includes(one))].map((one) => ({
    key: one.project.path,
    title: one.project.name,
    detail: clip(
      one.now?.state === "needs_you"
        ? `Asks: ${one.now.doing}`
        : one.now
          ? `Working now: ${one.now.doing}`
          : `Last worked on ${momentOf(one.at)}`,
    ),
    act: one.now?.state === "needs_you" ? "Answer" : "Look",
    open: () => open(one.project),
  }));
  const first = items[0]?.title ?? "";
  return tell(
    {
      title: asks.length ? "I have a question for you" : "The code has moved on",
      body: `${count(items.length, "project has", "projects have")} new work.${
        asks.length ? ` ${count(asks.length, "is", "are")} waiting for your answer.` : ""
      }`,
      go: `Open ${first}`,
    },
    items,
  );
}

/** Goals that worked after `since`, the ones cut short first. */
export function goalNews(
  goals: readonly GoalSummary[],
  since: number,
  open: (goal: GoalSummary) => void,
): SectionNews | null {
  const moved = goals.filter(
    (goal) =>
      goal.lastActiveMs > since + SLACK_MS &&
      goal.status !== "briefing" &&
      goal.status !== "paused",
  );
  const cut = moved.filter((goal) => goal.status === "interrupted");
  const items = [...cut, ...moved.filter((goal) => !cut.includes(goal))].map((goal) => ({
    key: goal.id,
    title: goal.name,
    detail:
      goal.status === "interrupted"
        ? `Stopped before it finished, ${momentOf(goal.lastActiveMs)}`
        : goal.status === "running"
          ? "Working now"
          : `Last worked ${momentOf(goal.lastActiveMs)}`,
    act: "Look",
    open: () => open(goal),
  }));
  return tell(
    {
      title: cut.length ? "A goal needs you" : "Good progress",
      body: `${count(items.length, "goal has", "goals have")} moved on.${
        cut.length ? ` ${count(cut.length, "was", "were")} cut short.` : ""
      }`,
      go: `Open ${items[0]?.title ?? ""}`,
    },
    items,
  );
}

/** Specialists that ran after `since`, the ones that failed first. */
export function specialistNews(
  blobs: readonly Blob[],
  since: number,
  open: (blob: Blob) => void,
): SectionNews | null {
  const ran = blobs.flatMap((blob) => {
    const run = blob.lastRun;
    const at = Date.parse(run?.endedAt ?? "") || 0;
    return run && run.outcome !== "skipped" && at > since + SLACK_MS ? [{ blob, run, at }] : [];
  });
  const failed = ran.filter((one) => one.run.outcome === "error");
  const items = [...failed, ...ran.filter((one) => !failed.includes(one))].map(
    ({ blob, run, at }) => ({
      key: blob.id,
      title: blob.name,
      detail: clip(
        run.outcome === "error"
          ? `Couldn’t finish: ${plainSummary(run.error ?? "") || "the run failed"}`
          : plainSummary(run.summary ?? "") || `Finished ${momentOf(at)}`,
      ),
      act: "Look",
      open: () => open(blob),
    }),
  );
  return tell(
    {
      title: failed.length ? "The team needs a hand" : "The team’s been busy",
      body: `${count(items.length, "specialist has", "specialists have")} been at work.${
        failed.length ? ` ${count(failed.length, "couldn’t finish", "couldn’t finish")}.` : ""
      }`,
      go: `Open ${items[0]?.title ?? ""}`,
    },
    items,
  );
}

/**
 * The section's news for this visit, and how to close it. `read` is null until the
 * section's list is here; the first answer decides, and is told once.
 */
export function useNews(
  section: VisitedSection,
  read: ((since: number) => SectionNews | null) | null,
): readonly [news: SectionNews | null, close: () => void] {
  const [news, setNews] = useState<SectionNews | null>(null);
  const [since] = useState(() => awaySince(section));
  const decided = useRef(since === null);
  const close = useCallback(() => setNews(null), []);
  useEffect(() => {
    if (!read || since === null || decided.current) return;
    decided.current = true;
    const told = read(since);
    markVisit(section);
    if (!told) return;
    const items = told.items.map((item) => ({
      ...item,
      open: () => {
        close();
        item.open();
      },
    }));
    void openWindow(() => setNews({ ...told, items }));
  }, [read, since, section, close]);
  return [news, close];
}
