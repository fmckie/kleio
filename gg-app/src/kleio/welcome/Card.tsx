// The card a section's welcome (Welcome.tsx) and the update's notes (WhatsNew.tsx) share: a
// pixel scene, a nameplate set into its floor, and a few words under it.

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "../../dialog-focus";
import { withViewTransition } from "../../view-transition";
import { paintPlate, plateSpring, PLATE_H, PLATE_W } from "../KleioPlate";
import { prefersStill } from "../refined/rise";
import { Scene } from "./Scene";
import type { SceneName } from "./scenes";
import "../refined/refined.css";
import "./welcome.css";

/** The time a plate takes to travel here from the page before (welcome.css). */
const FLIGHT_MS = 420;

/** Home's plate (KleioPlate.tsx) as a sign. It arrives from Home, or falls into its socket. */
function Nameplate({ id, label }: { id: string; label: string }): React.ReactElement {
  const back = useRef<HTMLCanvasElement>(null);
  const plate = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const face = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    paintPlate(back.current, plate.current, front.current, label.length);
    if (!face.current) return;
    const spring = plateSpring(face.current, -PLATE_H);
    // Only where pages travel does the plate come from somewhere.
    const flown = typeof document.startViewTransition === "function" && !prefersStill();
    if (!flown) spring.jump(-PLATE_H);
    const land = window.setTimeout(() => spring.move(0, flown ? 90 : 120), flown ? FLIGHT_MS : 0);
    return () => {
      window.clearTimeout(land);
      spring.stop();
    };
  }, [label]);

  const layer = { className: "kleio-plate-layer", width: PLATE_W, height: PLATE_H };
  return (
    <div className="kleio-plate welcome-name">
      <canvas ref={back} {...layer} aria-hidden="true" />
      <span ref={face} className="kleio-plate-face">
        <canvas ref={plate} {...layer} aria-hidden="true" />
        <span id={id} className="kleio-plate-word">
          {label}
        </span>
      </span>
      <canvas ref={front} {...layer} aria-hidden="true" />
    </div>
  );
}

// A 7x7 pixel cross on an ink edge, so it reads over any scene.
const CROSS = Array.from({ length: 7 }, (_, i) => [
  [i + 1, i + 1],
  [7 - i, i + 1],
]).flat();
const cells = (grow: number): string =>
  CROSS.map(([x = 0, y = 0]) => {
    const side = 1 + grow * 2;
    return `M${x - grow} ${y - grow}h${side}v${side}h${-side}z`;
  }).join("");

interface Props {
  scene: SceneName;
  /** Begin where the scene's story ends. */
  settled?: boolean;
  plate: string;
  title: string;
  body: string;
  onClose: () => void;
  /** What Escape does, when that isn't closing. */
  onEscape?: (() => void) | undefined;
  children: React.ReactNode;
}

export function Card({
  scene,
  settled = false,
  plate,
  title,
  body,
  onClose,
  onEscape,
  children,
}: Props): React.ReactElement {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // As Modal.tsx: leaving animates out, while starting something is instant.
  const dismiss = (): void => withViewTransition(onClose);
  useDialogFocus(dialogRef, onEscape ?? dismiss);

  return createPortal(
    <div
      className="modal-backdrop welcome-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className="welcome-lift">
        <div
          ref={dialogRef}
          className="welcome"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-name ${id}-title`}
          aria-describedby={`${id}-body`}
          tabIndex={-1}
        >
          <Scene section={scene} settled={settled} />
          <button
            type="button"
            className="welcome-close"
            aria-label="Close"
            title="Close"
            onClick={dismiss}
          >
            <svg
              width="22"
              height="22"
              viewBox="-1 -1 11 11"
              shapeRendering="crispEdges"
              aria-hidden="true"
            >
              <path className="welcome-close-edge" d={cells(1)} />
              <path fill="currentColor" d={cells(0)} />
            </svg>
          </button>
          <Nameplate id={`${id}-name`} label={plate} />
          <div className="welcome-body">
            <h2 id={`${id}-title`}>{title}</h2>
            <p id={`${id}-body`} className="welcome-say">
              {body}
            </p>
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
