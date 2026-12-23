// The call's laurel wreath round the Kleio mark: WebGL2 where it runs, and the same wreath
// drawn flat where it doesn't.

import { useEffect, useRef, useState } from "react";
import markUrl from "../assets/kleio-mark.png";
import type { OrbLevels, OrbMood } from "../VoiceOrb";
import { MARK_H, MARK_W } from "./chisel";
import { createWreath, type Wreath } from "./engine";
import { WreathPlain } from "./WreathPlain";
import "./wreath.css";

export interface WreathOrbProps {
  readonly mood: OrbMood;
  /** Read once a frame while someone listens or talks; the flat wreath never reads it. */
  readonly levels?: () => OrbLevels;
  readonly reducedMotion?: boolean;
  readonly className?: string;
}

export function WreathOrb({
  mood,
  levels,
  reducedMotion = false,
  className = "",
}: WreathOrbProps): React.ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const logo = useRef<HTMLImageElement>(null);
  const engine = useRef<Wreath | null>(null);
  const latest = useRef({ mood, levels, reducedMotion });
  const [plain, setPlain] = useState(false);

  useEffect(() => {
    latest.current = { mood, levels, reducedMotion };
    engine.current?.setState(mood, reducedMotion);
  }, [mood, levels, reducedMotion]);

  useEffect(() => {
    const box = host.current;
    const mark = logo.current;
    if (!box || !mark) return;
    // Told to the log, not the person: the flat wreath still shows every mood.
    const fail = (reason: unknown): void => {
      console.warn("[voice] the wreath can't use WebGL2; drawing it flat:", reason);
      engine.current = null;
      setPlain(true);
    };
    const start = (): void => {
      try {
        const made = createWreath(box, mark, fail, () => latest.current.levels?.());
        engine.current = made;
        made.setState(latest.current.mood, latest.current.reducedMotion);
      } catch (e) {
        fail(e);
      }
    };
    const missing = (): void => fail(new Error("the mark's picture didn't load"));
    // The wreath's mark is cut from the picture, so the picture has to be there first.
    if (mark.complete && mark.naturalWidth) start();
    else {
      mark.addEventListener("load", start, { once: true });
      mark.addEventListener("error", missing, { once: true });
    }
    return () => {
      mark.removeEventListener("load", start);
      mark.removeEventListener("error", missing);
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  return (
    <div ref={host} className={`rf-wreath ${className}`.trim()} aria-hidden="true">
      {plain ? <WreathPlain mood={mood} /> : null}
      <img
        ref={logo}
        className="rf-wreath-mark"
        src={markUrl}
        width={MARK_W}
        height={MARK_H}
        alt=""
        draggable={false}
      />
    </div>
  );
}
