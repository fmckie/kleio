// What an update brought, in the same card as a section's welcome: the few things people will
// notice, and a word about the host only when it is behind.

import { useEffect, useRef, useState } from "react";
import { isNewer, type KleioRelease } from "../../kleio-changelog";
import { withViewTransition } from "../../view-transition";
import { getHostInfo } from "../kleioApi";
import { Fold } from "../refined/Fold";
import { Card } from "./Card";

function Changes({ release }: { release: KleioRelease }): React.ReactElement {
  return (
    <ul className="welcome-list welcome-changes">
      {release.changes.map((change) => (
        <li key={change.name} className="welcome-idea">
          <div className="welcome-row">
            <span className="welcome-news">
              <strong>{change.name}</strong>
              <span>{change.text}</span>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  /** The version now running. */
  version: string;
  /** The release to lead with, then any others skipped on the way here. */
  releases: readonly [KleioRelease, ...KleioRelease[]];
  onClose: () => void;
}

export function WhatsNew({ version, releases, onClose }: Props): React.ReactElement {
  const [lead, ...skipped] = releases;
  const [behind, setBehind] = useState<string | null>(null);
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // It opens by itself: Return closes it, but nothing is ringed until the keyboard is used.
    done.current?.blur();
    const quietly: FocusOptions & { focusVisible: boolean } = { focusVisible: false };
    done.current?.focus(quietly);
  }, []);
  useEffect(() => {
    let live = true;
    void getHostInfo()
      .then((host) => {
        if (live && host.version && isNewer(version, host.version)) setBehind(host.version);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [version]);

  return (
    <Card scene="update" plate="What's new" title={lead.title} body={lead.body} onClose={onClose}>
      <h3 className="welcome-try">
        {`New in ${lead.version}`}
        {behind && (
          <span className="welcome-behind">
            {`. Some of it waits for your host, which still has ${behind}.`}
          </span>
        )}
      </h3>
      <Changes release={lead} />
      {skipped.map((release) => (
        <Fold
          key={release.version}
          className="welcome-row welcome-skipped"
          label={<span>{`Also new, from ${release.version}`}</span>}
        >
          <Changes release={release} />
        </Fold>
      ))}
      <div className="welcome-foot">
        <button
          type="button"
          ref={done}
          className="welcome-start"
          data-modal-initial-focus
          onClick={() => withViewTransition(onClose)}
        >
          Got it
        </button>
      </div>
    </Card>
  );
}
