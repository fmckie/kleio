// A section's welcome: Kleio introduces it the first time it is opened
// (welcomeSeen.ts). A pixel scene acts out what the section does, the plate just
// pressed on Home lands as its nameplate, and each example starts real work: it
// opens for editing here, then fills the composer or form it leads to, unsent.
// The same window comes back with news (refined/news.ts) when there is some.

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { useDialogFocus } from "../../dialog-focus";
import { isPhone } from "../../platform";
import { withViewTransition } from "../../view-transition";
import { paintPlate, plateSpring, PLATE_H, PLATE_W } from "../KleioPlate";
import type { SectionNews } from "../refined/news";
import { prefersStill } from "../refined/rise";
import type { WelcomeSection } from "../welcomeSeen";
import { WELCOMES, type WelcomeExample } from "./content";
import { drawIcon, ICON_SIZE } from "./icons";
import { Scene } from "./Scene";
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

/** The person's own words, begun from an example. Grows with them. */
function Words({
  value,
  onChange,
  onStart,
}: {
  value: string;
  onChange: (value: string) => void;
  onStart: () => void;
}): React.ReactElement {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);
  useEffect(() => {
    const field = ref.current;
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
    // The iPhone's keyboard takes a moment to rise, then shortens the window.
    const show = (): void => field?.scrollIntoView({ block: "nearest" });
    window.visualViewport?.addEventListener("resize", show);
    return () => window.visualViewport?.removeEventListener("resize", show);
  }, []);
  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label="Your words"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        // Return makes a new line on the iPhone, as in the composer.
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || isPhone())
          return;
        event.preventDefault();
        onStart();
      }}
    />
  );
}

export interface WelcomeProps {
  section: WelcomeSection;
  /** What happened since the last visit, in place of the introduction. */
  news?: SectionNews;
  /** The main button's words, when they aren't the section's own. */
  startLabel?: string;
  /** Close it and begin: the section's own way to start something new. */
  onStart: () => void;
  /** Close it and begin from an example, in the person's own words. Spoken ones can't be picked. */
  onPick?: (words: string, example: WelcomeExample) => void;
  onClose: () => void;
}

export function Welcome({
  section,
  news,
  startLabel,
  onStart,
  onPick,
  onClose,
}: WelcomeProps): React.ReactElement {
  const copy = WELCOMES[section];
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [edits, setEdits] = useState<Readonly<Record<number, string>>>({});
  const example = picked === null ? undefined : copy.examples[picked];
  const words = picked === null || !example ? "" : (edits[picked] ?? example.fill ?? example.say);
  // As Modal.tsx: leaving animates out, while starting something is instant.
  const dismiss = (): void => withViewTransition(onClose);
  const putBack = (): void => {
    const row = list.current?.children[picked ?? 0]?.querySelector("button");
    setPicked(null);
    window.requestAnimationFrame(() => row?.focus({ preventScroll: true }));
  };
  const begin = (): void => {
    if (!example) return onStart();
    if (words.trim()) onPick?.(words.trim(), example);
  };
  useDialogFocus(dialogRef, example ? putBack : dismiss);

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
          <Scene section={section} settled={Boolean(news)} />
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
            <h2 id={`${id}-title`}>{news?.title ?? copy.title}</h2>
            <p id={`${id}-body`} className="welcome-say">
              {news?.body ?? copy.body}
            </p>
            <h3 className="welcome-try">
              {news
                ? "Since you were last here"
                : example
                  ? "Change the words if you like"
                  : copy.spoken
                    ? "Things to say"
                    : "Start with one of these"}
            </h3>
            <ul ref={list} className={`welcome-list${example ? " has-pick" : ""}`}>
              {news
                ? news.items.map((item) => (
                    <li key={item.key} className="welcome-idea">
                      <button type="button" className="welcome-row" onClick={item.open}>
                        <span className="welcome-news">
                          <strong>{item.title}</strong>
                          <span>{item.detail}</span>
                        </span>
                        <span className="welcome-act">{item.act}</span>
                      </button>
                    </li>
                  ))
                : copy.examples.map((one, index) => (
                    <li
                      key={one.say}
                      className={`welcome-idea${picked === index ? " is-picked" : ""}`}
                      inert={example !== undefined && picked !== index}
                    >
                      <div className="welcome-idea-in">
                        {copy.spoken ? (
                          <div className="welcome-row">
                            <ExampleIcon section={section} index={index} />
                            <q>{one.say}</q>
                          </div>
                        ) : picked === index ? (
                          <div className="welcome-edit">
                            <ExampleIcon section={section} index={index} />
                            <Words
                              value={words}
                              onChange={(value) => setEdits((was) => ({ ...was, [index]: value }))}
                              onStart={begin}
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="welcome-row"
                            onClick={() => setPicked(index)}
                          >
                            <ExampleIcon section={section} index={index} />
                            <span>{one.say}</span>
                            <ArrowRightIcon size={16} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
            </ul>
            {news && news.more > 0 && (
              <p className="welcome-note">{`And ${news.more} more, in the list behind this.`}</p>
            )}
            {!news && copy.note && <p className="welcome-note">{copy.note}</p>}
            <div className="welcome-foot">
              <button
                type="button"
                className="welcome-start"
                data-modal-initial-focus
                disabled={example !== undefined && !words.trim()}
                onClick={begin}
              >
                {news?.go ?? (example ? "Start with this" : (startLabel ?? copy.start))}
              </button>
              <button type="button" className="welcome-later" onClick={example ? putBack : dismiss}>
                {example ? "Other ideas" : news || copy.spoken ? "Not now" : "Look around first"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
