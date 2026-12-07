// "on mac-mini-1" pill in the titlebar strip. Only rendered when this window
// booted against a remote host; local mode shows nothing at all. Its dot goes
// red, with the reason on hover, while the link check says the host is silent:
// the state a chat's headline comes from (hostAway).

import { hostAway } from "./connectionDiagnosis";
import { atStart, shortHost, THIS_MAC, YOUR_HOST } from "./host-name";
import { useHostReachWords } from "./hostReach";
import type { ActiveRemote } from "./useKleioRemote";

export function KleioBadge({
  active,
  onClick,
}: {
  active: ActiveRemote | null;
  onClick: () => void;
}): React.ReactElement | null {
  const away = hostAway(useHostReachWords());
  if (!active) return null;
  const name = shortHost(active.host);
  const named = name === THIS_MAC || name === YOUR_HOST ? name : `Kleio host ${name}`;
  return (
    <button
      type="button"
      className={`kleio-badge${away ? " is-away" : ""}`}
      onClick={onClick}
      title={
        away
          ? away.detail
          : `Sessions run on ${name} as “${active.label}”${active.admin ? " (admin)" : ""} · ⌘⇧K`
      }
      aria-label={away ? `${atStart(named)}: ${away.label}` : `Connected to ${named}`}
    >
      <span className="kleio-badge-dot" aria-hidden="true" />
      on {name}
    </button>
  );
}
