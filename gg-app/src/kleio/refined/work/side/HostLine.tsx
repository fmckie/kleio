import { hostAway } from "../../../connectionDiagnosis";
import { atStart, shortHost, THIS_MAC, YOUR_HOST } from "../../../host-name";
import { useHostReachWords } from "../../../hostReach";
import type { ActiveRemote } from "../../../useKleioRemote";
import "./host-line.css";

/** Where the work runs, and whether that machine is answering. */
export function HostLine({
  remote,
  onHost,
}: {
  remote: ActiveRemote | null;
  onHost: () => void;
}): React.ReactElement {
  const away = hostAway(useHostReachWords());
  if (!remote)
    return (
      <span className="rf-side-host" title="Kleio runs on this Mac">
        <span className="rf-side-host-dot" aria-hidden="true" />
        This Mac
      </span>
    );
  const name = shortHost(remote.host);
  const named = name === THIS_MAC || name === YOUR_HOST ? name : `Kleio host ${name}`;
  return (
    <button
      type="button"
      className={`rf-side-host${away ? " is-away" : ""}`}
      onClick={onHost}
      title={
        away
          ? away.detail
          : `Sessions run on ${name} as “${remote.label}”${remote.admin ? " (admin)" : ""} · ⌘⇧K`
      }
      aria-label={away ? `${atStart(named)}: ${away.label}` : `Connected to ${named}`}
    >
      <span className="rf-side-host-dot" aria-hidden="true" />
      <span>{name}</span>
    </button>
  );
}
