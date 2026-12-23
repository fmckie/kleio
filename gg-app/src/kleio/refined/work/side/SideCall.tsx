// The voice agent, beside the work. Calls aren't kept, so there are none to list.

import type { RoomNav } from "../../Places";
import "./left.css";
import "./side-crew.css";

const WAVE = [0.4, 0.7, 1, 0.55, 0.85, 0.5, 0.95, 0.6, 0.35] as const;
const TALL = 30;

export function SideCall({ nav }: { nav: RoomNav }): React.ReactElement {
  return (
    <>
      <div className="rf-side-room">
        <h2>Voice agent</h2>
      </div>
      <div className="rf-side-call">
        <span className="rf-side-wave" aria-hidden="true">
          {WAVE.map((part, i) => (
            <span
              key={i}
              style={{ height: Math.round(part * TALL), animationDelay: `${i * -370}ms` }}
            />
          ))}
        </span>
        <p>
          Talk with Kleio out loud. It hears you, answers, and can show you things while you talk.
        </p>
        <button type="button" className="rf-go" onClick={() => nav.go("voice")}>
          Start a call
        </button>
      </div>
    </>
  );
}
