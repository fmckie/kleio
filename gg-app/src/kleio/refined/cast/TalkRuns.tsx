// A schedule's runs in a specialist's chat: a dated line above what each one said, and the
// ones that found nothing folded together.

import type { HistoryEntry } from "../../../agent";
import { scheduledPrompt } from "../../blobFormat";
import type { Run } from "../../kleioApi";
import { Fold } from "../Fold";
import { ranOn, TalkRan } from "./TalkRan";

type Asked = NonNullable<ReturnType<typeof scheduledPrompt>>;

/** A run that found nothing, with what it was asked and what it said. */
export interface QuietCheck {
  run: Run;
  asked: Asked;
  said: readonly HistoryEntry[];
}

/** One thing to draw: the message at `at`, or the quiet runs that start there. */
export interface TalkBlock {
  at: number;
  quiet?: QuietCheck[];
}

/** The conversation in order, with neighbouring quiet runs as one block. The newest run stays
 *  as it is, so its reply can be read without opening anything. */
export function blocksOf(
  history: readonly HistoryEntry[],
  runs: ReadonlyMap<number, Run>,
): TalkBlock[] {
  const blocks: TalkBlock[] = [];
  let i = 0;
  while (i < history.length) {
    let end = i + 1;
    while (end < history.length && history[end]?.role === "assistant") end++;
    const run = runs.get(i);
    const asked = scheduledPrompt(history[i]?.text ?? "");
    const said = history.slice(i + 1, end);
    if (run?.quiet && asked && end < history.length && !said.some((m) => m.compacted)) {
      const check = { run, asked, said };
      const before = blocks[blocks.length - 1];
      if (before?.quiet) before.quiet.push(check);
      else blocks.push({ at: i, quiet: [check] });
      i = end;
    } else for (; i < end; i++) blocks.push({ at: i });
  }
  return blocks;
}

function Sent({ asked }: { asked: Asked }): React.ReactElement {
  return (
    <div className="rf-talk-sent">
      <strong>{asked.label || "Scheduled"}</strong>
      <p>{asked.prompt}</p>
    </div>
  );
}

/** When a run started, over a hairline; opens to its schedule and what it was asked. */
export function RunLine({
  asked,
  run,
  now,
}: {
  asked: Asked;
  /** Missing when the host's list doesn't have it. */
  run?: Run | undefined;
  now: boolean;
}): React.ReactElement {
  const label = asked.label || "Scheduled";
  const when = now ? "Now" : run ? ranOn(run.startedAt) : "";
  return (
    <div className="rf-talk-run">
      <Fold
        className={`rf-talk-when${now ? " is-now" : ""}`}
        name={when ? `${when}, ${label}` : label}
        label={
          <>
            {run && when && !now ? <TalkRan at={run.startedAt} /> : <span>{when || label}</span>}
            <span className="rf-talk-rule" aria-hidden="true" />
          </>
        }
      >
        <Sent asked={asked} />
      </Fold>
    </div>
  );
}

/** Runs that found nothing: one line that opens to their times, each to what it said. */
export function QuietChecks({
  checks,
  read,
}: {
  checks: readonly QuietCheck[];
  /** Draws one of its replies. */
  read: (message: HistoryEntry) => React.ReactNode;
}): React.ReactElement {
  const count = `${checks.length} ${checks.length === 1 ? "check" : "checks"}`;
  return (
    <div className="rf-talk-quiet">
      <Fold className="rf-talk-more" label={`${count} with nothing to report`}>
        <ul>
          {checks.map(({ run, asked, said }) => (
            <li key={run.id}>
              <Fold
                className="rf-talk-more"
                name={`${ranOn(run.startedAt)}, ${asked.label || "Scheduled"}`}
                label={<TalkRan at={run.startedAt} />}
              >
                {said.map((m, i) => (
                  <div key={i}>{read(m)}</div>
                ))}
                <Sent asked={asked} />
              </Fold>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  );
}
