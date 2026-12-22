// A section's welcome: Kleio introduces it the first time it is opened
// (welcomeSeen.ts). A pixel scene acts out what the section does, the plate just
// pressed on Home drops in as its nameplate, and each example starts real work:
// it fills the composer or form it leads to and is never sent.

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { useDialogFocus } from "../../dialog-focus";
import { withViewTransition } from "../../view-transition";
import { paintPlate, plateSpring, PLATE_H, PLATE_W } from "../KleioPlate";
import type { WelcomeSection } from "../welcomeSeen";
import { SCENE_H, Stage } from "./art";
import { WELCOMES, type WelcomeExample } from "./content";
import { drawIcon, ICON_SIZE } from "./icons";
import { SCENES, SETTLED } from "./scenes";
import "./welcome.css";

/** CSS pixels to one art pixel (welcome.css). */
const SCALE = 2;
/** The scenes are drawn about 30 times a second: they are pixel art, not film. */
const FRAME_MS = 31;

function Scene({ section }: { section: WelcomeSection }): React.ReactElement {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const box = canvas?.parentElement;
    if (!canvas || !box) return;
    const draw = SCENES[section];
    const settled = SETTLED[section];
    const still =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stage: Stage | null = null;
    let seconds = still ? settled : 0;
    let last = performance.now();
    let raf = 0;

    // Scenes are composed around their centre: width only adds or trims the sides.
    const fit = (): void => {
      const wide = Math.ceil(box.clientWidth / SCALE / 2) * 2;
      if (!wide || stage?.w === wide) return;
      stage = Stage.on(canvas, wide, SCENE_H);
      canvas.style.width = `${wide * SCALE}px`;
      if (stage) draw(stage, seconds);
    };
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      const passed = now - last;
      if (passed < FRAME_MS) return;
      last = now;
      // Its story plays out in any window; the idling after it only in the one in use.
      if (!stage || (seconds > settled && !document.hasFocus())) return;
      seconds += Math.min(passed, 100) / 1000;
      draw(stage, seconds);
    };

    fit();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watch?.observe(box);
    if (!still && stage) raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      watch?.disconnect();
    };
  }, [section]);

  return (
    <div className="welcome-scene" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}

/** Home's plate (KleioPlate.tsx) as a sign: it falls into its socket and bounces. */
function Nameplate({ id, label }: { id: string; label: string }): React.ReactElement {
  const back = useRef<HTMLCanvasElement>(null);
  const plate = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const face = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    paintPlate(back.current, plate.current, front.current, label.length);
    if (!face.current) return;
    const spring = plateSpring(face.current, -PLATE_H);
    spring.jump(-PLATE_H);
    spring.move(0, 120);
    return spring.stop;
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

function ExampleIcon({ section, index }: { section: WelcomeSection; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawIcon(ref.current, section, index);
  }, [section, index]);
  return (
    <canvas
      ref={ref}
      className="welcome-icon"
      width={ICON_SIZE}
      height={ICON_SIZE}
      aria-hidden="true"
    />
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

export interface WelcomeProps {
  section: WelcomeSection;
  /** The main button's words, when they aren't the section's own. */
  startLabel?: string;
  /** Close it and begin: the section's own way to start something new. */
  onStart: () => void;
  /** Close it and begin from an example. Spoken examples can't be picked. */
  onPick?: (example: WelcomeExample) => void;
  onClose: () => void;
}

export function Welcome({
  section,
  startLabel,
  onStart,
  onPick,
  onClose,
}: WelcomeProps): React.ReactElement {
  const copy = WELCOMES[section];
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // As Modal.tsx: leaving animates out, while starting something is instant.
  const dismiss = (): void => withViewTransition(onClose);
  useDialogFocus(dialogRef, dismiss);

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
          <Scene section={section} />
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
          <Nameplate id={`${id}-name`} label={copy.plate} />
          <div className="welcome-body">
            <h2 id={`${id}-title`}>{copy.title}</h2>
            <p id={`${id}-body`} className="welcome-say">
              {copy.body}
            </p>
            <h3 className="welcome-try">
              {copy.spoken ? "Things to say" : "Start with one of these"}
            </h3>
            <ul className="welcome-list">
              {copy.examples.map((example, index) => (
                <li key={example.say}>
                  {copy.spoken ? (
                    <div className="welcome-row">
                      <ExampleIcon section={section} index={index} />
                      <q>{example.say}</q>
                    </div>
                  ) : (
                    <button type="button" className="welcome-row" onClick={() => onPick?.(example)}>
                      <ExampleIcon section={section} index={index} />
                      <span>{example.say}</span>
                      <ArrowRightIcon size={16} aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {copy.note && <p className="welcome-note">{copy.note}</p>}
            <div className="welcome-foot">
              <button
                type="button"
                className="welcome-start"
                data-modal-initial-focus
                onClick={onStart}
              >
                {startLabel ?? copy.start}
              </button>
              <button type="button" className="welcome-later" onClick={dismiss}>
                {copy.spoken ? "Not now" : "Look around first"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
