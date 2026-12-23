// The right side of a group's chat: who is in it, what they made together, and how it is set up.

import { ChatCircleIcon, GlobeIcon } from "@phosphor-icons/react";
import { useAssetOpen, type Asset } from "../../AssetsPanel";
import { lookOf } from "../../blobLook";
import type { Room, RoomMember } from "../../castLayout";
import { KindIcon } from "../../FileCard";
import type { Blob } from "../../kleioApi";
import { ownerKey } from "../../kleioFiles";
import { AddLine, Ask, Two } from "../work/project/view";
import { God } from "./God";
import type { GroupAnswers, PurposeGroup } from "./GroupHall";
import { useTabError } from "./useTabError";
import "./about.css";
import "./about-group.css";

/** The same words as the group's form (CastGroupForm.tsx). */
const ANSWERS: Readonly<Record<GroupAnswers, string>> = {
  best: "Whoever fits best",
  everyone: "Everyone",
};
const WORK_IT_OUT = "They work it out";

// ─── who's in ─────────────────────────────────────────────────────────────

function doing({ blob, tone, state, reason }: RoomMember): string {
  if (tone !== "live" && tone !== "failed" && tone !== "warn") return blob.job;
  return reason ? `${state}: ${reason}` : state;
}

export function WhosIn({
  group,
  room,
  asking,
  gone,
  onCall,
  onOpen,
  onEdit,
}: {
  group: PurposeGroup;
  room: Room;
  /** Blob ids with a question open. */
  asking: readonly string[];
  /** Deleted specialists still in it. */
  gone: number;
  onCall: (blob: Blob) => void;
  /** Opens its own chat. */
  onOpen?: (blobId: string) => void;
  onEdit: () => void;
}): React.ReactElement {
  return (
    <>
      {room.members.length > 0 && (
        <ul className="rf-items" aria-label={`Who’s in ${group.name}`}>
          {room.members.map((member) => {
            const { blob } = member;
            const waiting = asking.includes(blob.id);
            const state = waiting ? "Waiting for you" : doing(member);
            const own = `Open ${blob.name}’s own chat`;
            return (
              <li key={blob.id} className="rf-about-mate">
                <button
                  type="button"
                  className="rf-item"
                  aria-label={`Call on ${blob.name}. ${state}`}
                  onClick={() => onCall(blob)}
                >
                  <span className="rf-about-god">
                    <God look={lookOf(blob)} size={30} still />
                  </span>
                  <Two
                    name={blob.name}
                    under={waiting ? <span className="rf-about-you">{state}</span> : state}
                  />
                </button>
                {onOpen && (
                  <button
                    type="button"
                    className="rf-icon-btn"
                    aria-label={own}
                    title={own}
                    onClick={() => onOpen(blob.id)}
                  >
                    <ChatCircleIcon size={15} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <AddLine onClick={onEdit}>Change who’s in</AddLine>
      {gone > 0 && (
        <p className="rf-view-note">
          {gone === 1
            ? "1 deleted specialist. Edit the group to remove it."
            : `${gone} deleted specialists. Edit the group to remove them.`}
        </p>
      )}
    </>
  );
}

// ─── what they made ───────────────────────────────────────────────────────

function FileRow({
  asset,
  maker,
  onTry,
  onError,
}: {
  asset: Asset;
  onTry: () => void;
  /** Who shared it, while it still exists. */
  maker: Blob | undefined;
  onError: (words: string) => void;
}): React.ReactElement {
  const { opening, open, site, name } = useAssetOpen(asset, onError);
  return (
    <li>
      <button
        type="button"
        className="rf-item"
        disabled={opening}
        title={asset.path}
        aria-label={`Open ${asset.label}, from ${asset.by}`}
        onClick={() => {
          onTry();
          void open();
        }}
      >
        {site ? (
          <GlobeIcon size={18} weight="duotone" aria-hidden="true" />
        ) : (
          <KindIcon name={name} size={18} />
        )}
        <Two name={asset.label} under={opening ? "Opening…" : `From ${asset.by}`} />
        {maker && (
          <span className="rf-about-god">
            <God look={lookOf(maker)} size={17} still />
          </span>
        )}
      </button>
    </li>
  );
}

export function GroupFiles({
  assets,
  byId,
  onError,
}: {
  assets: readonly Asset[];
  byId: ReadonlyMap<string, Blob>;
  onError: (words: string) => void;
}): React.ReactElement {
  const { failed, clear, say } = useTabError(onError);
  if (assets.length === 0)
    return <p className="rf-none">Nothing yet. What they make together is kept here.</p>;
  return (
    <>
      {failed && (
        <p className="kleio-error" role="alert">
          {failed}
        </p>
      )}
      <ul className="rf-items" aria-label="Files, newest first">
        {assets.map((a) => (
          <FileRow
            onTry={clear}
            key={`${ownerKey(a.owner)}\u0000${a.path}`}
            asset={a}
            maker={a.owner.kind === "group" ? byId.get(a.owner.blobId) : undefined}
            onError={say}
          />
        ))}
      </ul>
    </>
  );
}

// ─── how it is set up ─────────────────────────────────────────────────────

export function GroupSetup({
  group,
  onEdit,
  onDelete,
  asking,
  onAsking,
}: {
  group: PurposeGroup;
  onEdit: () => void;
  /** Its answer, if any, is why it was refused. */
  onDelete: () => Promise<string | null>;
  asking: boolean;
  onAsking: (asking: boolean) => void;
}): React.ReactElement {
  // Older hosts send neither, and a newer one may send an answer this build has no words for.
  const answers =
    group.answers === undefined
      ? undefined
      : group.answers === null
        ? WORK_IT_OUT
        : ANSWERS[group.answers];
  return (
    <>
      <dl className="rf-facts">
        {group.aim !== undefined && (
          <div>
            <dt>For</dt>
            <dd>{group.aim || "Nothing written yet"}</dd>
          </div>
        )}
        {answers && (
          <div>
            <dt>Who answers</dt>
            <dd>{answers}</dd>
          </div>
        )}
        <div>
          <dt>Handing over</dt>
          <dd>They can call on each other with @</dd>
        </div>
      </dl>
      {asking ? (
        <Ask
          question={{
            words: `Delete ${group.name} and this chat? Its specialists stay.`,
            yes: "Delete",
            run: onDelete,
          }}
          no="Keep"
          onDone={() => onAsking(false)}
        />
      ) : (
        <div className="rf-acts">
          <button type="button" className="rf-quiet" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="rf-text" onClick={() => onAsking(true)}>
            Delete
          </button>
        </div>
      )}
    </>
  );
}
