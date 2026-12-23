// The Specialists page: up to seven stand in the temple, the chosen one has a card
// under it, and everyone else is in a plain list below that.

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  ArrowRightIcon,
  CheckIcon,
  CloudIcon,
  LockSimpleIcon,
  MagnifyingGlassIcon,
  PlayIcon,
  PlusIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { isPhone } from "../../../platform";
import { ListSkeleton } from "../../../Skeleton";
import { buildSummaryLineParts } from "../../../tool-format";
import { whereItRunsShort } from "../../BlobForm";
import { describeSchedule, formatClock, formatWhen, nextRun, plainSummary } from "../../blobFormat";
import { lookOf } from "../../blobLook";
import { castKind, castOffer } from "../../castLayout";
import { ClampText } from "../../ClampText";
import { LIVE_TOOL_ROWS, ToolCallRow } from "../../LiveToolFeed";
import {
  errorText,
  getBlobActivity,
  listModels,
  listRuns,
  runScheduleNow,
  updateSchedule,
  type Blob,
  type ModelList,
  type Run,
  type ToolActivityEntry,
} from "../../kleioApi";
import { Fold } from "../Fold";
import { God } from "./God";
import { TeamFoot } from "./TeamFoot";
import { TeamHead } from "./TeamHead";
import { Temple } from "./Temple";
import { MOST } from "./templeArt";
import "../refined.css";
import "./team.css";

const RUNS_SHOWN = 5;
/** How often "today" and "tomorrow" are read again. */
const CLOCK_MS = 30_000;
/** How long the card says a run has started. */
const STARTED_MS = 2500;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const needsYou = (b: Blob): boolean => Boolean(b.waiting) || castKind(b) === "failed";

/** The time now, read again every `everyMs`; `pinned` holds it still. */
function useClock(pinned: Date | undefined, everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (pinned) return;
    const id = window.setInterval(() => setNow(new Date()), everyMs);
    return () => window.clearInterval(id);
  }, [pinned, everyMs]);
  return pinned ?? now;
}

interface Read<T> {
  id: string;
  value?: T;
  error?: string;
}

/** One read for the chosen specialist, again whenever the list refreshes. */
function useRead<T>(
  id: string | null,
  refresh: unknown,
  load: (id: string) => Promise<T>,
): Read<T> | null {
  const [read, setRead] = useState<Read<T> | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    load(id).then(
      (value) => {
        if (live) setRead({ id, value });
      },
      (e: unknown) => {
        if (live) setRead({ id, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [id, refresh, load]);
  return read && read.id === id ? read : null;
}

/** Who stands in the temple: the chosen one, anyone waiting on you or working, the ones you
 *  looked at last, then the most recently busy. They keep the list's order, so nobody moves. */
export function seatsFor(
  blobs: readonly Blob[],
  chosen: string | null,
  looked: readonly string[] = [],
): Blob[] {
  const rank = (b: Blob): number => {
    if (b.id === chosen) return 0;
    if (b.waiting) return 1;
    if (b.running) return 2;
    if (needsYou(b)) return 3;
    const at = looked.indexOf(b.id);
    return at < 0 ? 1000 : 4 + at;
  };
  const last = (b: Blob): number => Date.parse(b.lastRun?.startedAt ?? b.updatedAt) || 0;
  const seated = new Set(
    [...blobs].sort((a, b) => rank(a) - rank(b) || last(b) - last(a)).slice(0, MOST),
  );
  return blobs.filter((b) => seated.has(b));
}

/** What someone who is neither working nor waiting on you is up to. */
function dueLine(blob: Blob, now: Date): string {
  const next = nextRun(blob.schedules);
  if (next) return capital(formatWhen(next, now));
  return blob.schedules.length > 0 ? "Paused" : "On call";
}

export interface TeamPageProps {
  blobs: Blob[] | null;
  error: string | null;
  /** The host's short name, for the first run's "I’ll do it on …". */
  hostLabel: string;
  onClose: () => void;
  onCreate: () => void;
  /** The card ran or switched on a schedule: read the specialists again. */
  onChanged: () => Promise<void>;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onOpenApps?: () => void;
  /** Go to Groups. Without it there is no switch at the top. */
  onGroups?: () => void;
  /** The one to start on: whoever's chat you come back from. */
  first?: string | undefined;
  /** Hold the clock and the temple still (tests). */
  now?: Date;
}

export function TeamPage({
  blobs,
  error,
  hostLabel,
  onClose,
  onCreate,
  onChanged,
  onOpen,
  onEdit,
  onOpenApps,
  onGroups,
  first,
  now,
}: TeamPageProps): React.ReactElement {
  // The ones you chose, newest first.
  const [looked, setLooked] = useState<readonly string[]>(first ? [first] : []);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [models, setModels] = useState<ModelList | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const clock = useClock(now, CLOCK_MS);
  const phone = isPhone();

  const all = blobs ?? [];
  const some = all.length > 0;
  const chosen =
    all.find((b) => b.id === looked[0]) ?? all.find((b) => b.running) ?? all[0] ?? null;
  const seated = seatsFor(all, chosen?.id ?? null, looked);
  const stuck = all.filter(needsYou);
  const working = all.filter((b) => b.running).length;
  const q = query.trim().toLowerCase();
  const listed = q
    ? all.filter((b) => b.name.toLowerCase().includes(q) || b.job.toLowerCase().includes(q))
    : all.filter((b) => !seated.includes(b));
  // The iPhone has no room for both: what it finds takes the temple's place.
  const finding = phone && q !== "";
  const canFind = some && (phone || searching || all.length > MOST);

  useEffect(() => {
    if (!some) return;
    let live = true;
    listModels().then(
      (m) => {
        if (live) setModels(m);
      },
      // The card just leaves the model line out.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [some]);

  useEffect(() => {
    if (searching) findRef.current?.focus();
  }, [searching]);

  const pick = (id: string): void => setLooked((was) => [id, ...was.filter((x) => x !== id)]);
  /** From the list: its row goes, so the card takes the focus and comes into view. */
  const pickFromList = (id: string): void => {
    // The card has to be back on the page before it can take the focus.
    flushSync(() => {
      pick(id);
      setQuery("");
    });
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    cardRef.current?.focus({ preventScroll: true });
  };
  const nextStuck = (): void => {
    const at = stuck.findIndex((b) => b.id === chosen?.id);
    const next = stuck[(at + 1) % stuck.length];
    if (next) pick(next.id);
  };
  const find = (): void => {
    setSearching(true);
    findRef.current?.focus();
  };

  const findBox = (
    <label className={phone ? "rf-dock-find" : undefined}>
      <MagnifyingGlassIcon size={16} aria-hidden="true" />
      <input
        ref={findRef}
        type="search"
        placeholder={`Find one of ${all.length}`}
        aria-label="Find a specialist by name or job"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          setQuery("");
          setSearching(false);
        }}
      />
      {phone && query && (
        <button
          type="button"
          className="rf-dock-clear"
          aria-label="Clear search"
          onClick={() => setQuery("")}
        >
          <XIcon size={14} aria-hidden="true" />
        </button>
      )}
    </label>
  );

  return (
    <>
      <TeamHead
        here="specialists"
        onBack={onClose}
        onSwitch={onGroups}
        noGroups={blobs !== null && !some}
        {...(some ? { count: `${all.length} in all` } : {})}
        {...(working ? { doing: `${working} working` } : {})}
        needs={stuck.length}
        onNeeds={nextStuck}
        onOpenApps={onOpenApps}
      >
        {some && (
          <button
            type="button"
            className="rf-icon-btn"
            aria-label="Search specialists"
            title="Search specialists"
            onClick={find}
          >
            <MagnifyingGlassIcon size={18} aria-hidden="true" />
          </button>
        )}
        {(some || blobs === null) && (
          <button type="button" className="rf-quiet" onClick={onCreate}>
            <PlusIcon size={14} aria-hidden="true" />
            New specialist
          </button>
        )}
      </TeamHead>

      <div className="rf-team" ref={bodyRef}>
        {error && (
          <p className="kleio-error rf-team-error" role="alert">
            {error}
          </p>
        )}
        {blobs === null && !error && <ListSkeleton rows={4} />}
        {blobs !== null && !some && <FirstOne hostLabel={hostLabel} onCreate={onCreate} />}
        {chosen && (
          <>
            {!finding && (
              <div className="rf-team-stage">
                <Temple
                  crew={seated.map((b) => ({
                    id: b.id,
                    name: b.name,
                    job: b.job,
                    look: lookOf(b),
                    waiting: needsYou(b),
                    working: b.running,
                    resting: castKind(b) === "paused",
                    line: dueLine(b, clock),
                  }))}
                  chosen={chosen.id}
                  onPick={pick}
                  still={now !== undefined}
                />
              </div>
            )}
            <Card
              ref={cardRef}
              hidden={finding}
              blob={chosen}
              refresh={blobs}
              models={models}
              clock={clock}
              now={now}
              onOpen={() => onOpen(chosen.id)}
              onEdit={() => onEdit(chosen.id)}
              onChanged={onChanged}
              onOpenApps={onOpenApps}
            />
            {all.length === 1 && !finding && (
              <button type="button" className="rf-text rf-team-next" onClick={onCreate}>
                <PlusIcon size={14} aria-hidden="true" />
                Give another one a job
              </button>
            )}
          </>
        )}
        {some && ((canFind && !phone) || q || listed.length > 0) && (
          <section className="rf-team-rest" aria-label={q ? "Found" : "More specialists"}>
            {canFind && !phone && <div className="rf-team-find">{findBox}</div>}
            {q && listed.length === 0 && (
              <p className="rf-team-none">{`No specialists match “${query.trim()}”.`}</p>
            )}
            {listed.length > 0 && (
              <ul>
                {listed.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      aria-current={b.id === chosen?.id}
                      onClick={() => pickFromList(b.id)}
                    >
                      <God look={lookOf(b)} size={34} resting={castKind(b) === "paused"} still />
                      <span className="rf-two">
                        <strong>{b.name}</strong>
                        <span>{b.job}</span>
                      </span>
                      <span className={`rf-team-when${needsYou(b) || b.running ? " is-you" : ""}`}>
                        {needsYou(b) ? "Needs you" : b.running ? "Working now" : dueLine(b, clock)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
      <TeamFoot list={bodyRef}>
        {canFind && (
          <>
            {findBox}
            <button
              type="button"
              className="rf-dock-new"
              aria-label="New specialist"
              onClick={onCreate}
            >
              <PlusIcon size={21} aria-hidden="true" />
            </button>
          </>
        )}
      </TeamFoot>
    </>
  );
}

// ─── the chosen one's card ────────────────────────────────────────────────

const ENDED = { ok: "Done", error: "Failed", skipped: "Skipped" } as const;

function RunLine({
  run,
  clock,
  named = false,
}: {
  run: Run;
  clock: Date;
  /** Say that it is the last run. */
  named?: boolean;
}): React.ReactElement {
  const when = formatWhen(run.startedAt, clock);
  const Icon =
    run.outcome === "error"
      ? WarningCircleIcon
      : run.outcome === "skipped"
        ? ArrowRightIcon
        : CheckIcon;
  const said = run.outcome !== "error" && run.summary ? plainSummary(run.summary) : run.error;
  return (
    <span className={`rf-team-run${run.outcome === "error" ? " is-you" : ""}`}>
      <Icon size={14} weight="bold" aria-hidden="true" />
      <span>
        <time dateTime={run.startedAt}>{named ? `Last run ${when}` : capital(when)}</time>
        {`. ${run.quiet ? "Nothing to report" : ENDED[run.outcome]}`}
        {said ? `: ${said}` : ""}
      </span>
    </span>
  );
}

/** The calls of the turn under way, with their seconds counting. */
function RightNow({
  name,
  calls,
  now,
}: {
  name: string;
  calls: readonly ToolActivityEntry[];
  now: Date | undefined;
}): React.ReactElement {
  const clock = useClock(now, 1000);
  return (
    <ol aria-label={`${name}’s steps, oldest first`}>
      {calls.slice(-LIVE_TOOL_ROWS).map((entry) => (
        <ToolCallRow key={entry.id} as="li" entry={entry} nowMs={clock.getTime()} />
      ))}
    </ol>
  );
}

interface CardProps {
  ref: React.Ref<HTMLElement>;
  /** Out of view, but still holding what was pressed on it. */
  hidden: boolean;
  blob: Blob;
  /** Changes whenever the list was read again. */
  refresh: unknown;
  models: ModelList | null;
  clock: Date;
  now: Date | undefined;
  onOpen: () => void;
  onEdit: () => void;
  onChanged: () => Promise<void>;
  onOpenApps: (() => void) | undefined;
}

function Card({
  ref,
  hidden,
  blob,
  refresh,
  models,
  clock,
  now,
  onOpen,
  onEdit,
  onChanged,
  onOpenApps,
}: CardProps): React.ReactElement {
  const kind = castKind(blob);
  // Kept with the one it was pressed on: the card stays while the choice moves.
  const [act, setAct] = useState<{
    id: string;
    busy?: boolean;
    started?: boolean;
    error?: string;
  } | null>(null);
  const mine = act?.id === blob.id ? act : null;
  const busy = Boolean(mine?.busy);
  const runs = useRead(kind === "oncall" ? null : blob.id, refresh, listRuns);
  const activity = useRead(kind === "working" ? blob.id : null, refresh, getBlobActivity);

  useEffect(() => {
    if (!act?.started) return;
    const id = window.setTimeout(() => setAct(null), STARTED_MS);
    return () => window.clearTimeout(id);
  }, [act]);

  async function press(work: () => Promise<unknown>, started: boolean): Promise<void> {
    const id = blob.id;
    setAct({ id, busy: true });
    try {
      await work();
      await onChanged();
      setAct(started ? { id, started } : null);
    } catch (e) {
      setAct({ id, error: errorText(e) });
    }
  }

  const ended = (runs?.value ?? []).filter((r) => r.endedAt);
  const last = blob.lastRun?.endedAt ? blob.lastRun : ended[0];
  const calls = activity?.value ?? [];
  const live = [...calls].reverse().find((e) => e.status === "running");
  const verb = live ? buildSummaryLineParts(live.name, "", false)[0]?.text : "";
  const model = models?.models.find((m) => m.id === (blob.model ?? models.defaultBlobModel));
  const next = nextRun(blob.schedules);
  const { waiting } = blob;

  const since =
    blob.lastRun && !blob.lastRun.endedAt ? ` since ${formatClock(blob.lastRun.startedAt)}` : "";
  const doing = waiting
    ? waiting.kind === "app"
      ? `${waiting.name} needs signing in`
      : `Asks you: ${waiting.text}`
    : kind === "working"
      ? `${verb ? `${verb}, working` : "Working"}${since || " now"}`
      : kind === "failed"
        ? "Last run failed"
        : next
          ? `Next ${formatWhen(next, clock)}`
          : kind === "paused"
            ? "Paused. Its schedules are off."
            : "On call. It works when you ask.";

  const offer = castOffer(blob);
  const signIn = waiting?.kind === "app" ? onOpenApps : undefined;
  const main = signIn
    ? "apps"
    : waiting
      ? "chat"
      : offer?.kind === "resume"
        ? "resume"
        : offer?.kind === "run" && offer.lead
          ? "run"
          : "chat";
  const look = (name: string): string => (name === main ? "rf-go" : "rf-text");
  const buttons: Record<string, React.ReactNode> = {
    apps: signIn && (
      <button key="apps" type="button" className={look("apps")} onClick={signIn}>
        Open Apps
      </button>
    ),
    resume: offer?.kind === "resume" && (
      <button
        key="resume"
        type="button"
        className={look("resume")}
        disabled={busy}
        onClick={() =>
          void press(
            () =>
              Promise.all(
                offer.schedules.map((s) => updateSchedule(blob.id, s.id, { enabled: true })),
              ),
            false,
          )
        }
      >
        {busy
          ? "Turning on…"
          : offer.schedules.length === 1
            ? "Turn schedule on"
            : "Turn schedules on"}
      </button>
    ),
    chat: (
      <button key="chat" type="button" className={look("chat")} onClick={onOpen}>
        Open chat
      </button>
    ),
    run: offer?.kind === "run" && (
      <button
        key="run"
        type="button"
        className={look("run")}
        title={`Run “${offer.schedule.label}” now`}
        disabled={busy}
        onClick={() => void press(() => runScheduleNow(blob.id, offer.schedule.id), true)}
      >
        <PlayIcon size={12} weight="fill" aria-hidden="true" />
        {busy ? "Starting…" : "Run now"}
      </button>
    ),
  };

  return (
    <section
      ref={ref}
      className="rf-team-card"
      aria-label={blob.name}
      tabIndex={-1}
      hidden={hidden}
    >
      <h2>{blob.name}</h2>
      <ClampText key={blob.id} className="rf-team-job">
        {blob.job}
      </ClampText>
      <div className="rf-team-acts">
        {buttons[main]}
        {Object.keys(buttons)
          .filter((name) => name !== main)
          .map((name) => buttons[name])}
        <button type="button" className="rf-text" onClick={onEdit}>
          Edit
        </button>
      </div>
      {mine?.error && (
        <p className="kleio-error" role="alert">
          {mine.error}
        </p>
      )}
      {mine?.started && (
        <p className="rf-team-started" role="status">
          Started. The result will show in past runs.
        </p>
      )}
      <p className={`rf-team-now${needsYou(blob) ? " is-you" : ""}`}>
        {(needsYou(blob) || kind === "working") && (
          <span className={`rf-team-dot${kind === "working" ? " is-live" : ""}`} />
        )}
        {doing}
      </p>
      {last && (
        <p className="rf-team-last">
          <RunLine run={last} clock={clock} named={kind !== "failed"} />
        </p>
      )}
      {runs?.error && (
        <p className="kleio-error" role="alert">
          {`Past runs couldn’t be read. ${runs.error}`}
        </p>
      )}
      <Fold label="Schedule and past runs" className="rf-text rf-team-more">
        <div className="rf-team-details">
          {kind === "working" && calls.length > 0 && (
            <>
              <h3>Right now</h3>
              <RightNow name={blob.name} calls={calls} now={now} />
            </>
          )}
          <h3>{blob.schedules.length === 1 ? "Schedule" : "Schedules"}</h3>
          {blob.schedules.length === 0 ? (
            <p>No schedules. Mention timing in the job (“every weekday at 7:30”) or add one.</p>
          ) : (
            <ul>
              {blob.schedules.map((s) => (
                <li key={s.id}>
                  <strong>{s.label}</strong>
                  {s.source === "auto" && <span className="rf-team-tag">From the job</span>}
                  <span>
                    {describeSchedule(s)}
                    {!s.enabled
                      ? ", off"
                      : s.nextRunAt
                        ? `, next ${formatWhen(s.nextRunAt, clock)}`
                        : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {kind === "oncall" ? (
            <>
              <h3>How to use it</h3>
              <p>Ask it anything about its job. This chat is shared with your phone.</p>
            </>
          ) : (
            <>
              <h3>Past runs</h3>
              {runs?.error ? (
                <p>They couldn’t be read.</p>
              ) : !runs ? (
                <p>Loading…</p>
              ) : ended.length === 0 ? (
                <p>Nothing has run yet.</p>
              ) : (
                <ol>
                  {ended.slice(0, RUNS_SHOWN).map((r) => (
                    <li key={r.id}>
                      <RunLine run={r} clock={clock} />
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
          {model && (
            <p className="rf-team-model">
              {model.private ? (
                <LockSimpleIcon size={14} aria-hidden="true" />
              ) : (
                <CloudIcon size={14} aria-hidden="true" />
              )}
              {`${blob.model === null ? "Default: " : ""}${model.label}. ${whereItRunsShort(model)}`}
            </p>
          )}
        </div>
      </Fold>
    </section>
  );
}

// ─── nobody yet ───────────────────────────────────────────────────────────

const nobody = (): void => undefined;

function FirstOne({
  hostLabel,
  onCreate,
}: {
  hostLabel: string;
  onCreate: () => void;
}): React.ReactElement {
  return (
    <>
      <div className="rf-team-stage">
        <Temple crew={[]} onPick={nobody} />
      </div>
      <section className="rf-team-card is-first" aria-label="No specialists yet">
        <h2>No specialists yet</h2>
        <p className="rf-team-job">
          A specialist does one job for you on {hostLabel}, on a schedule or when you ask, and
          shares Kleio’s memory of you.
        </p>
        <div className="rf-team-acts">
          <button type="button" className="rf-go" onClick={onCreate}>
            Create your first specialist
          </button>
        </div>
        {!isPhone() && (
          <p className="rf-team-tip">
            Open Specialists from anywhere with <kbd>⌘⇧L</kbd>
          </p>
        )}
      </section>
    </>
  );
}
