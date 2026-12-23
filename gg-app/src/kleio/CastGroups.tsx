// The Groups page: up to five groups stand in the temple, the chosen one has a card
// under it, and the others are in a plain list below that. The specialists' page
// (refined/cast/TeamPage.tsx) is laid out the same way.

import { useEffect, useMemo, useRef, useState } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import { ListSkeleton } from "../Skeleton";
import { formatWhen, plainSummary } from "./blobFormat";
import { lookOf } from "./blobLook";
import { groupRowState } from "./groupParts";
import type { Blob } from "./kleioApi";
import { GroupHall, type PurposeGroup } from "./refined/cast/GroupHall";
import { GroupRow } from "./refined/cast/GroupRow";
import { TeamFoot } from "./refined/cast/TeamFoot";
import { TeamHead } from "./refined/cast/TeamHead";
import { groupMembers, plural } from "./useGroupChat";
import "./refined/refined.css";
import "./refined/cast/team.css";
import "./refined/cast/group-form.css";

/** How often "2 h ago" is read again. */
const CLOCK_MS = 30_000;
/** As many groups as stand side by side and still read. */
const SEATS = 5;

const listed = (all: readonly string[]): string =>
  all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : (all[0] ?? "");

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

const stateOf = (g: PurposeGroup, now: Date): string =>
  g.waiting ? "Needs you" : groupRowState(g, now.getTime()).text;
const isLive = (g: PurposeGroup): boolean => Boolean(g.waiting) || g.typing.length > 0;
const lastSaid = (g: PurposeGroup): string =>
  g.lastMessage
    ? `${g.lastMessage.authorName}: ${plainSummary(g.lastMessage.text)}`
    : "No messages yet";

/** Who stands in the temple: the chosen group, any that need you or are replying, the ones
 *  you looked at last, then the first in the list. They keep the list's order. */
function seatsFor(
  groups: readonly PurposeGroup[],
  chosen: string | null,
  looked: readonly string[],
): PurposeGroup[] {
  const rank = (g: PurposeGroup): number => {
    if (g.id === chosen) return 0;
    if (g.waiting) return 1;
    if (g.typing.length > 0) return 2;
    const at = looked.indexOf(g.id);
    return at < 0 ? Infinity : 3 + at;
  };
  const order = groups.map((g, i) => ({ g, i, at: rank(g) }));
  order.sort((a, b) => (a.at === b.at ? a.i - b.i : a.at - b.at));
  const seated = new Set(order.slice(0, SEATS).map((o) => o.g));
  return groups.filter((g) => seated.has(g));
}

export function CastGroups({
  groups,
  blobs,
  error,
  onClose,
  onCreate,
  onOpen,
  onEdit,
  onOpenApps,
  onSpecialists,
  first,
  now,
}: {
  groups: PurposeGroup[] | null;
  blobs: Blob[];
  error: string | null;
  onClose: () => void;
  onCreate: () => void;
  /** Open this group's room. */
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onOpenApps?: () => void;
  /** Go to Specialists. Without it there is no switch at the top. */
  onSpecialists?: () => void;
  /** The one to start on: whoever's chat you come back from. */
  first?: string | undefined;
  /** Hold the clock and the temple still (tests). */
  now?: Date;
}): React.ReactElement {
  // The ones you chose, newest first.
  const [looked, setLooked] = useState<readonly string[]>(first ? [first] : []);
  const cardRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const clock = useClock(now, CLOCK_MS);
  const byId = useMemo(() => new Map(blobs.map((b) => [b.id, b])), [blobs]);

  const all = groups ?? [];
  const some = all.length > 0;
  const noAgents = groups !== null && blobs.length === 0;
  // It starts on one that needs you, then on one that is replying.
  const chosen =
    all.find((g) => g.id === looked[0]) ??
    all.find((g) => g.waiting) ??
    all.find((g) => g.typing.length > 0) ??
    all[0] ??
    null;
  const seated = seatsFor(all, chosen?.id ?? null, looked);
  const rest = all.filter((g) => !seated.includes(g));
  const stuck = all.filter((g) => g.waiting);
  const replying = all.filter((g) => g.typing.length > 0 && !g.waiting).length;
  // With no group yet and someone to put in one, the card's own button offers it.
  const welcome = groups !== null && !some && !noAgents;

  const pick = (id: string): void => setLooked((was) => [id, ...was.filter((x) => x !== id)]);
  /** From the list: its row goes, so the card takes the focus and comes into view. */
  const pickFromList = (id: string): void => {
    pick(id);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    cardRef.current?.focus({ preventScroll: true });
  };
  const nextStuck = (): void => {
    const at = stuck.findIndex((g) => g.id === chosen?.id);
    const next = stuck[(at + 1) % stuck.length];
    if (next) pick(next.id);
  };

  return (
    <>
      <TeamHead
        here="groups"
        onBack={onClose}
        onSwitch={onSpecialists}
        {...(some ? { count: `${all.length} in all` } : {})}
        {...(replying ? { doing: `${replying} replying` } : {})}
        needs={stuck.length}
        onNeeds={nextStuck}
        onOpenApps={onOpenApps}
      >
        {!welcome && (
          <button
            type="button"
            className="rf-quiet"
            disabled={noAgents}
            title={noAgents ? "Create a specialist first" : undefined}
            onClick={onCreate}
          >
            <PlusIcon size={14} aria-hidden="true" />
            New group
          </button>
        )}
      </TeamHead>

      <div className="rf-team" ref={bodyRef}>
        {error && (
          <p className="kleio-error rf-team-error" role="alert">
            {error}
          </p>
        )}
        {groups === null && !error && <ListSkeleton rows={3} />}
        {groups !== null && !some && (
          <>
            <div className="rf-team-stage">
              <GroupHall groups={[]} still={now !== undefined} />
            </div>
            <section className="rf-team-card is-first" aria-label="No groups yet">
              <h2>No groups yet</h2>
              <p className="rf-team-job">
                {noAgents
                  ? "A group brings specialists together on one piece of work. Create a specialist first, then add it to a group."
                  : "A group brings specialists together on one piece of work. Ask them all, or write @ and a name to ask just one."}
              </p>
              {!noAgents && (
                <div className="rf-team-acts">
                  <button type="button" className="rf-go" onClick={onCreate}>
                    New group
                  </button>
                </div>
              )}
            </section>
          </>
        )}
        {chosen && (
          <>
            <div className="rf-team-stage">
              <GroupHall
                groups={seated.map((g) => ({
                  id: g.id,
                  name: g.name,
                  crew: groupMembers(g, byId).map((b) => ({
                    id: b.id,
                    look: lookOf(b),
                    working: g.typing.includes(b.id) && !g.waiting,
                  })),
                  waiting: Boolean(g.waiting),
                  working: g.typing.length > 0,
                  line: stateOf(g, clock),
                  label: `${g.name}. ${stateOf(g, clock)}. ${lastSaid(g)}`,
                }))}
                chosen={chosen.id}
                onPick={pick}
                {...(noAgents ? {} : { onCreate })}
                still={now !== undefined}
              />
            </div>
            <GroupCard
              ref={cardRef}
              group={chosen}
              members={groupMembers(chosen, byId)}
              clock={clock}
              onOpen={() => onOpen(chosen.id)}
              onEdit={() => onEdit(chosen.id)}
            />
          </>
        )}
        {rest.length > 0 && (
          <section className="rf-team-rest" aria-label="More groups">
            <ul>
              {rest.map((g) => (
                <GroupRow
                  key={g.id}
                  name={g.name}
                  members={groupMembers(g, byId)}
                  sub={lastSaid(g)}
                  state={stateOf(g, clock)}
                  live={isLive(g)}
                  onPick={() => pickFromList(g.id)}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
      <TeamFoot list={bodyRef}>
        {some && (
          <button
            type="button"
            className="rf-dock-find is-new"
            disabled={noAgents}
            title={noAgents ? "Create a specialist first" : undefined}
            onClick={onCreate}
          >
            <PlusIcon size={18} aria-hidden="true" />
            New group
          </button>
        )}
      </TeamFoot>
    </>
  );
}

// ─── the chosen group's card ──────────────────────────────────────────────

function GroupCard({
  ref,
  group,
  members,
  clock,
  onOpen,
  onEdit,
}: {
  ref: React.Ref<HTMLElement>;
  group: PurposeGroup;
  /** Its members that still exist. */
  members: readonly Blob[];
  clock: Date;
  onOpen: () => void;
  onEdit: () => void;
}): React.ReactElement {
  const last = group.lastMessage;
  const typing = members.filter((b) => group.typing.includes(b.id));
  const gone = group.members.length - members.length;
  return (
    <section ref={ref} className="rf-team-card" aria-label={group.name} tabIndex={-1}>
      <h2>{group.name}</h2>
      {members.length > 0 && (
        <p className="rf-team-job rf-band-who">{listed(members.map((b) => b.name))}</p>
      )}
      {group.aim !== undefined && (
        <p className="rf-team-job">{group.aim ?? "Nothing written about what it is for."}</p>
      )}
      <div className="rf-team-acts">
        <button type="button" className="rf-go" onClick={onOpen}>
          Open chat
        </button>
        <button type="button" className="rf-text" onClick={onEdit}>
          Edit
        </button>
      </div>
      <p className={`rf-team-now${group.waiting ? " is-you" : ""}`}>
        {isLive(group) && (
          <span className={`rf-team-dot${group.waiting ? "" : " is-live"}`} aria-hidden="true" />
        )}
        {group.waiting
          ? "Needs you"
          : group.typing.length > 0
            ? typing.length > 0
              ? `${listed(typing.map((b) => b.name))} is replying…`
              : "Replying…"
            : plural(group.members.length, "member")}
      </p>
      <p className="rf-team-last rf-band-last">
        {last ? (
          <>
            {last.authorName}, <time dateTime={last.at}>{formatWhen(last.at, clock)}</time>
            {`: ${plainSummary(last.text)}`}
          </>
        ) : (
          "No messages yet. Say hello."
        )}
      </p>
      {gone > 0 && (
        <p className="rf-team-tip">
          {`${plural(gone, "deleted specialist")}. Edit the group to remove ${gone === 1 ? "it" : "them"}.`}
        </p>
      )}
    </section>
  );
}
