// A member's question, waiting on you: who asks, then its answers as quiet buttons. It sends
// once every question has an answer. Words of your own go in the message box (useGroupChat.ts).

import { useEffect, useState } from "react";
import { CheckIcon } from "@phosphor-icons/react";
import {
  allowsText,
  mergeAskAnswers,
  type AskAnswers,
  type AskOption,
  type AskQuestion,
  type AskUserPrompt,
} from "../../../ask-user";
import { isPhone } from "../../../platform";
import { errorText, type Blob } from "../../kleioApi";
import { RoomBy } from "./RoomTalk";

const valueOf = (option: AskOption): string => option.value ?? option.label;

function hintOf(open: AskQuestion | undefined, own: boolean): string {
  const count = open && open.kind !== "multi" ? Math.min(open.options?.length ?? 0, 9) : 0;
  if (count === 0 || isPhone()) return own ? "Or type your own answer below." : "";
  const keys = count === 1 ? "Press 1" : `Press 1 ${count === 2 ? "or" : "to"} ${count}`;
  return own ? `${keys}, or type your own answer below.` : `${keys} to choose.`;
}

function Typed({
  label,
  saved,
  onAnswer,
}: {
  label: string;
  saved: string;
  onAnswer: (value: string) => void;
}): React.ReactElement {
  const [draft, setDraft] = useState(saved);
  const value = draft.trim();
  const same = value === saved;
  return (
    <form
      className="rf-room-typed"
      onSubmit={(e) => {
        e.preventDefault();
        if (value && !same) onAnswer(value);
      }}
    >
      <input
        aria-label={label}
        placeholder="Type your answer"
        value={draft}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button type="submit" className="rf-quiet" disabled={!value || same}>
        {saved && same ? "Answered" : "Answer"}
      </button>
    </form>
  );
}

function Question({
  question,
  number,
  answer,
  onAnswer,
}: {
  question: AskQuestion;
  /** Its place among several; null when it is the only one. */
  number: number | null;
  answer: string | string[] | undefined;
  onAnswer: (value: string | string[]) => void;
}): React.ReactElement {
  const options = question.options ?? [];
  const multi = question.kind === "multi";
  const given = answer === undefined ? [] : Array.isArray(answer) ? answer : [answer];
  // Several picks are an answer only once you say so; until then they are kept here.
  const [draft, setDraft] = useState<string[] | null>(null);
  const picked = multi ? (draft ?? given) : given;

  function press(value: string): void {
    if (!multi) return onAnswer(value);
    const next = picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value];
    setDraft(next);
    // Already confirmed: a change on screen has to change what is sent too.
    if (answer !== undefined && next.length > 0) onAnswer(next);
  }

  return (
    <div className="rf-room-question">
      <p className="rf-room-asked">
        {number !== null && `${number}. `}
        {question.question}
      </p>
      {question.detail && <p className="rf-room-detail">{question.detail}</p>}
      {options.length > 0 && (
        <div className="rf-room-options" role="group" aria-label={question.question}>
          {options.map((option, i) => {
            const on = picked.includes(valueOf(option));
            return (
              <button
                key={option.label}
                type="button"
                className="rf-quiet"
                aria-pressed={on}
                onClick={() => press(valueOf(option))}
              >
                {!multi && i < 9 && !isPhone() && (
                  <span className="rf-room-key" aria-hidden="true">
                    {i + 1}
                  </span>
                )}
                <span className="rf-room-option">
                  {option.label}
                  {option.hint && <small>{option.hint}</small>}
                </span>
                {option.recommended && <small>Recommended</small>}
                {on && <CheckIcon size={16} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
      {question.kind === "text" && (
        <Typed
          label={question.question}
          saved={typeof answer === "string" ? answer : ""}
          onAnswer={onAnswer}
        />
      )}
      {multi && (
        <button
          type="button"
          className="rf-go"
          disabled={picked.length === 0}
          onClick={() => onAnswer(picked)}
        >
          {picked.length === 0 ? "Choose at least one" : `Confirm ${picked.length} selected`}
        </button>
      )}
    </div>
  );
}

export function RoomAsk({
  blob,
  name,
  prompt,
  typed,
  onSend,
  onTypeInstead,
}: {
  /** Undefined once the specialist is deleted. */
  blob: Blob | undefined;
  name: string;
  prompt: AskUserPrompt;
  /** What you type in the message box answers this one. */
  typed: boolean;
  /** Sends every answer; rejects when they didn't arrive. */
  onSend: (answers: AskAnswers) => Promise<void>;
  /** They started typing their own answer: on to the message box with it. */
  onTypeInstead: (seed: string) => void;
}): React.ReactElement {
  const { questions } = prompt;
  const [answers, setAnswers] = useState<AskAnswers>({});
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = questions.find((q) => answers[q.id] === undefined);

  async function answer(delta: AskAnswers): Promise<void> {
    const merged = mergeAskAnswers(answers, delta, questions);
    setAnswers(merged.answers);
    if (!merged.complete) return;
    setSent(true);
    setError(null);
    try {
      await onSend(merged.answers);
    } catch (e) {
      // Not delivered: let them pick again.
      setSent(false);
      setError(errorText(e));
    }
  }

  // The number keys pick, and any other letter starts an answer of your own. With two questions
  // up, the first takes the key.
  useEffect(() => {
    if (sent || !open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        e.target instanceof Element &&
        e.target.closest("input, textarea, [contenteditable='true']")
      )
        return;
      if (/^[1-9]$/.test(e.key)) {
        const option = open.kind === "multi" ? undefined : open.options?.[Number(e.key) - 1];
        if (!option) return;
        e.preventDefault();
        void answer({ [open.id]: valueOf(option) });
      } else if (typed && e.key.length === 1 && e.key !== " " && allowsText(open)) {
        e.preventDefault();
        onTypeInstead(e.key);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const hint = hintOf(open, typed && questions.some((q) => q.kind !== "text" && allowsText(q)));
  return (
    <div className="cast-msg rf-room-ask" role="group" aria-label={`${name} needs your answer`}>
      <RoomBy blob={blob} name={name} word="asks" />
      {sent ? (
        <div className="rf-room-yours" aria-live="polite">
          <p className="user-msg cast-bub">
            {questions.map((q) => [answers[q.id] ?? []].flat().join(", ")).join(" · ")}
          </p>
        </div>
      ) : (
        <>
          {questions.map((q, i) => (
            <Question
              key={q.id}
              question={q}
              number={questions.length > 1 ? i + 1 : null}
              answer={answers[q.id]}
              onAnswer={(value) => void answer({ [q.id]: value })}
            />
          ))}
          {hint && <p className="rf-room-hint">{hint}</p>}
        </>
      )}
      {error && (
        <p className="rf-talk-error" role="alert">
          Your answer didn’t send: {error}
        </p>
      )}
    </div>
  );
}
