// A section's welcome: Kleio introduces it the first time it is opened
// (welcomeSeen.ts). A pixel scene acts out what the section does, the plate just
// pressed on Home lands as its nameplate, and each example starts real work: it
// opens for editing here, then fills the composer or form it leads to, unsent.
// The same window comes back with news (refined/news.ts) when there is some.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { isPhone } from "../../platform";
import { withViewTransition } from "../../view-transition";
import type { SectionNews } from "../refined/news";
import type { WelcomeSection } from "../welcomeSeen";
import { Card } from "./Card";
import { WELCOMES, type WelcomeExample } from "./content";
import { drawIcon, ICON_SIZE } from "./icons";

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
  const list = useRef<HTMLUListElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [edits, setEdits] = useState<Readonly<Record<number, string>>>({});
  const example = picked === null ? undefined : copy.examples[picked];
  const words = picked === null || !example ? "" : (edits[picked] ?? example.fill ?? example.say);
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

  return (
    <Card
      scene={section}
      settled={Boolean(news)}
      plate={copy.plate}
      title={news?.title ?? copy.title}
      body={news?.body ?? copy.body}
      onClose={onClose}
      onEscape={example ? putBack : undefined}
    >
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
                    <button type="button" className="welcome-row" onClick={() => setPicked(index)}>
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
    </Card>
  );
}
