// A few choices side by side, with a mark that slides to the one in use.

import { useLayoutEffect, useRef } from "react";
import "./refined.css";

export interface Segment<T extends string> {
  value: T;
  label: React.ReactNode;
  /** The choice's name, when its label is only a picture. */
  name?: string;
  disabled?: boolean;
}

interface Props<T extends string> {
  label: string;
  options: readonly Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  /** `line` marks the choice with a crimson underline instead of a filled pill. */
  look?: "pill" | "line";
  className?: string;
}

const STEPS: Record<string, (at: number, last: number) => number> = {
  ArrowLeft: (at) => Math.max(0, at - 1),
  ArrowRight: (at, last) => Math.min(last, at + 1),
  Home: () => 0,
  End: (_, last) => last,
};

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  look = "pill",
  className,
}: Props<T>): React.ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const el = box.current;
    const pill = mark.current;
    if (!el || !pill) return;
    const place = (): void => {
      const on = el.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!on) {
        pill.style.opacity = "0";
        placed.current = false;
        return;
      }
      // The first time it is simply there: it only slides between choices.
      if (!placed.current) pill.style.transition = "none";
      pill.style.opacity = "1";
      pill.style.width = `${on.offsetWidth}px`;
      pill.style.height = `${on.offsetHeight}px`;
      pill.style.translate = `${on.offsetLeft}px ${on.offsetTop}px`;
      if (!placed.current) {
        void pill.offsetWidth;
        pill.style.transition = "";
        placed.current = true;
      }
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [value, options]);

  const choose = (next: T): void => {
    if (next !== value) onChange(next);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const open = options.filter((option) => !option.disabled);
    const buttons = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
    const at = buttons.findIndex((b) => b === e.target);
    const to = at < 0 ? undefined : STEPS[e.key]?.(at, buttons.length - 1);
    if (to === undefined) return;
    e.preventDefault();
    buttons[to]?.focus();
    const next = open[to];
    if (next) choose(next.value);
  };

  return (
    <div
      ref={box}
      className={`rf-seg is-${look}${className ? ` ${className}` : ""}`}
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      <span ref={mark} className="rf-seg-mark" aria-hidden="true" />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          aria-label={option.name}
          title={option.name}
          disabled={option.disabled}
          onClick={() => choose(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
