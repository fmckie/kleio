// "Need an idea?": the welcome's examples, or Motion's starting points, one tap from the message box.

import { useEffect, useRef } from "react";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { MOTION_STARTERS } from "../../../motion-starters";
import { WELCOMES } from "../../welcome/content";
import { drawIcon, ICON_SIZE } from "../../welcome/icons";
import "./thread.css";

export type IdeasFor = "chat" | "code" | "motion";

function IdeaIcon({ kind, index }: { kind: IdeasFor; index: number }): React.ReactElement {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawIcon(ref.current, kind, index);
  }, [kind, index]);
  return (
    <canvas
      ref={ref}
      className="rf-idea-icon"
      width={ICON_SIZE}
      height={ICON_SIZE}
      aria-hidden="true"
    />
  );
}

const ideasFor = (kind: IdeasFor): { say: string; hint?: string; fill: string }[] =>
  kind === "motion"
    ? MOTION_STARTERS.map(({ label, hint, prompt }) => ({ say: label, hint, fill: prompt }))
    : WELCOMES[kind].examples.map(({ say, fill }) => ({ say, fill: fill ?? say }));

export function Ideas({
  kind,
  onPick,
}: {
  kind: IdeasFor;
  onPick: (words: string) => void;
}): React.ReactElement {
  return (
    <ul
      className="rf-ideas"
      aria-label={kind === "motion" ? "Video ideas to start from" : "Ideas to start from"}
    >
      {ideasFor(kind).map((idea, i) => (
        <li key={idea.say}>
          <button type="button" className="rf-idea" onClick={() => onPick(idea.fill)}>
            {kind !== "motion" && <IdeaIcon kind={kind} index={i} />}
            <span className="rf-idea-say">
              {idea.say}
              {idea.hint && <small>{idea.hint}</small>}
            </span>
            <ArrowRightIcon size={16} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
