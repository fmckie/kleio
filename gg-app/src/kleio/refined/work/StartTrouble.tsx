// What an empty page says when its session didn't open. When only the host was missing, the
// session opens by itself once the host answers.

import { useEffect } from "react";
import { hostWasSilent } from "../../../transcript-status";
import { hostHealth } from "../../kleioApi";
import "./page.css";

/** How long it waits before asking again, by how many starts failed in a row; then the last. */
const WAITS_MS = [2_000, 5_000, 10_000, 30_000];
const ASK_TIMEOUT_MS = 6_000;

export function StartTrouble({
  reason,
  fails,
  onRetry,
}: {
  reason: string;
  /** Starts that failed in a row, this one counted. */
  fails: number;
  onRetry: () => void;
}): React.ReactElement {
  const silent = hostWasSilent(reason);
  useEffect(() => {
    if (!silent) return;
    let gone = false;
    let timer = 0;
    let asked = fails - 1;
    const ask = (): void => {
      void hostHealth(ASK_TIMEOUT_MS)
        .then((host) => host.sidecar === "up")
        .catch(() => false)
        .then((up) => {
          if (gone) return;
          if (up) onRetry();
          else wait();
        });
    };
    const wait = (): void => {
      timer = window.setTimeout(ask, WAITS_MS[Math.min(asked, WAITS_MS.length - 1)]);
      asked += 1;
    };
    wait();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [fails, onRetry, silent]);
  return (
    <div className="rf-start-trouble" role="status">
      <p>
        {silent
          ? "Your host isn't answering. This opens by itself once it does."
          : `This didn't open: ${reason}`}
      </p>
      <button type="button" className="rf-text" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
