// Which host Home is talking to, quiet in a corner while all is well: a press says the
// rest. When something is wrong it says so in words, and a press goes to the fix.

import { useState } from "react";

export interface HostState {
  state: "is-up" | "is-checking" | "is-down";
  /** The whole of it, in words. */
  text: string;
  /** More, on hover. */
  title: string;
}

export function HomeStatus({
  host,
  name,
  version,
  onConnection,
}: {
  host: HostState;
  /** The host's short name. */
  name: string;
  /** This app's version, once read. */
  version: string | null;
  onConnection: () => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const up = host.state === "is-up";
  const words = open ? `${host.text}.${version ? ` This is Kleio ${version}.` : ""}` : name;
  return (
    <div className="rf-status-row">
      <button
        type="button"
        className={`rf-status ${host.state}`}
        title={host.title}
        {...(up ? { "aria-expanded": open, ...(open ? {} : { "aria-label": host.text }) } : {})}
        onClick={up ? () => setOpen((on) => !on) : onConnection}
      >
        <span className="rf-status-dot" aria-hidden="true" />
        <span className="rf-status-text">{up ? words : host.text}</span>
      </button>
      {up && open && (
        <button type="button" className="rf-text" onClick={onConnection}>
          Connection
        </button>
      )}
    </div>
  );
}
