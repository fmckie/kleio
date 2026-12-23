// One group in the list under the temple: its first members, its name and how it is doing.

import { lookOf } from "../../blobLook";
import type { Blob } from "../../kleioApi";
import { God } from "./God";
import "./team.css";
import "./group-form.css";

const HEADS = 3;

export function GroupRow({
  name,
  members,
  sub,
  state,
  live,
  onPick,
}: {
  name: string;
  members: readonly Blob[];
  sub: string;
  state: string;
  /** It needs you, or someone is replying. */
  live: boolean;
  onPick: () => void;
}): React.ReactElement {
  return (
    <li>
      <button type="button" onClick={onPick}>
        <span className="rf-band-heads" aria-hidden="true">
          {members.length === 0 && <span className="rf-band-gone" />}
          {members.slice(0, HEADS).map((b) => (
            <God key={b.id} look={lookOf(b)} size={34} still />
          ))}
        </span>
        <span className="rf-two">
          <strong>{name}</strong>
          <span>{sub}</span>
        </span>
        <span className={`rf-team-when${live ? " is-you" : ""}`}>{state}</span>
      </button>
    </li>
  );
}
