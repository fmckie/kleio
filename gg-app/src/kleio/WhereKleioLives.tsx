// Where Kleio lives, on a Mac that isn't paired (KleioGate): on this Mac,
// chosen by default, or on a host the person already has, which opens the
// pairing window. "This Mac" installs the host the app carries, starts it and
// pairs this Mac with it as admin (thisMac.ts), one row for each step, then
// reopens the app by itself. Cancel stops it wherever it is, and backing out
// leaves nothing behind. What a failure offers depends on its kind. A Mac to
// buy for Kleio, or a server, aren't offered yet.

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRightIcon, LaptopIcon, DesktopIcon, WarningCircleIcon } from "@phosphor-icons/react";
import mark from "./assets/kleio-mark.png";
import { relaunch } from "@tauri-apps/plugin-process";
import { pairingNetworkFailure } from "./kleioLink";
import { StepBadge } from "./StepBadge";
import {
  newRun,
  OFFLINE,
  setupError,
  thisMac,
  type MacKind,
  type SetupError,
  type SetupStep,
} from "./thisMac";

type Choice = "this-mac" | "elsewhere";
type Phase =
  | { readonly kind: "choose" }
  | { readonly kind: "working"; readonly step: SetupStep; readonly cancelling: boolean }
  | {
      readonly kind: "failed";
      readonly step: SetupStep;
      readonly error: SetupError;
      readonly leaving: boolean;
    }
  // `stuck`: the app didn't reopen by itself.
  | { readonly kind: "done"; readonly stuck: boolean };

/** One row for each thing setup does, in order. */
const STEPS: readonly { readonly step: SetupStep; readonly text: string }[] = [
  { step: "copying", text: "Copying Kleio onto this Mac" },
  { step: "starting", text: "Starting it" },
  { step: "checking", text: "Checking it answers" },
  { step: "connecting", text: "Connecting this Mac" },
];

/** How long the app gets to reopen by itself before Open Kleio is offered. */
export const REOPEN_WAIT_MS = 8000;

const DESKTOP_LINE = "Other devices can reach Kleio while this Mac is on and awake.";

// Sleep only matters here for access from another device.
export function thisMacLines(kind: MacKind | null): readonly string[] {
  if (kind === null) return [];
  if (kind === "laptop") {
    return [
      "If you connect another device, it can't reach Kleio while this laptop is asleep or the lid is closed.",
    ];
  }
  return kind === "desktop"
    ? [DESKTOP_LINE]
    : [DESKTOP_LINE, "If this is a laptop, keep the lid open to use Kleio from another device."];
}

/** What a failed install or pairing threw, in the words and with the kind the picker shows. */
function shownError(e: unknown): SetupError {
  const error = setupError(e);
  // Offline only if connecting couldn't get through too: navigator.onLine can be stuck false.
  if (navigator.onLine === false && pairingNetworkFailure(error.message)) {
    return { kind: "offline", message: OFFLINE };
  }
  const message = error.message.trim() || "Kleio couldn't set up this Mac. Try again.";
  return { kind: error.kind, message };
}

export function WhereKleioLives({
  onAlreadyHaveHost,
}: {
  /** "Kleio on another computer": pair with it, as before. */
  onAlreadyHaveHost: () => void;
}): React.ReactElement {
  const [kind, setKind] = useState<MacKind | null>(null);
  const [choice, setChoice] = useState<Choice>("this-mac");
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  // The run of setup under way, by the number Cancel names it with.
  const run = useRef(0);
  const cancelAsked = useRef(false);
  const titleId = useId();
  const name = useId();

  useEffect(() => {
    let alive = true;
    thisMac.kind().then(
      (k) => alive && setKind(k),
      () => alive && setKind("unknown"),
    );
    return () => {
      alive = false;
    };
  }, []);

  // A Mac applies a pairing at launch, so it reopens by itself once paired.
  const done = phase.kind === "done";
  const stuck = done && phase.stuck;
  useEffect(() => {
    if (!done || stuck) return;
    const giveUp = (): void => setPhase({ kind: "done", stuck: true });
    relaunch().catch(giveUp);
    const id = window.setTimeout(giveUp, REOPEN_WAIT_MS);
    return () => window.clearTimeout(id);
  }, [done, stuck]);

  /** Removes what a first setup installed, if this Mac never paired with it. */
  const backOut = async (): Promise<void> => {
    try {
      await thisMac.abandon();
    } catch (e) {
      console.warn("kleio: backing out of setting up this Mac", e);
    }
  };

  const setUp = async (alternate = false): Promise<void> => {
    const id = newRun();
    run.current = id;
    cancelAsked.current = false;
    let step: SetupStep = "copying";
    const at = (next: SetupStep): void => {
      // A step told late, after this run ended, changes nothing.
      if (run.current !== id) return;
      step = next;
      setPhase({ kind: "working", step: next, cancelling: cancelAsked.current });
    };
    at("copying");
    try {
      await thisMac.install(id, at, alternate);
      if (cancelAsked.current) throw { kind: "cancelled", message: "" } satisfies SetupError;
      at("connecting");
      await thisMac.pair(id);
    } catch (e) {
      run.current = 0;
      const error = shownError(e);
      if (cancelAsked.current || error.kind === "cancelled") {
        await backOut();
        setPhase({ kind: "choose" });
        return;
      }
      setPhase({ kind: "failed", step, error, leaving: false });
      return;
    }
    // Paired, even if Cancel came too late to stop it.
    run.current = 0;
    setPhase({ kind: "done", stuck: false });
  };

  const cancel = (): void => {
    if (phase.kind !== "working" || cancelAsked.current) return;
    cancelAsked.current = true;
    setPhase({ ...phase, cancelling: true });
    thisMac
      .cancel(run.current)
      .catch((e: unknown) => console.warn("kleio: cancelling setting up this Mac", e));
  };

  const back = async (): Promise<void> => {
    if (phase.kind !== "failed") return;
    setPhase({ ...phase, leaving: true });
    await backOut();
    setPhase({ kind: "choose" });
  };

  if (phase.kind === "done") {
    return (
      <>
        <h1 className="kleio-gate-title">Kleio is set up on this Mac</h1>
        {phase.stuck ? (
          <>
            <p className="kleio-gate-text">Kleio couldn't reopen by itself.</p>
            <div className="kleio-gate-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setPhase({ kind: "done", stuck: false })}
              >
                Open Kleio
              </button>
            </div>
          </>
        ) : (
          <p className="kleio-gate-text" role="status">
            Opening Kleio…
          </p>
        )}
      </>
    );
  }

  if (phase.kind === "failed" && phase.step === "copying" && phase.error.kind === "portBusy") {
    return (
      <div className="fc-gate">
        <h1 className="kleio-gate-title">Setup needs a different connection</h1>
        <p className="kleio-gate-text" role="alert">
          Another app is using the one Kleio normally uses. You can leave that app open.
        </p>
        <div className="fc-conflict">
          <div className="fc-path" aria-hidden="true">
            <LaptopIcon size={26} />
            <span />
            <WarningCircleIcon size={21} />
            <span />
            <img src={mark} alt="" />
          </div>
          <p>Kleio can find a free connection on this Mac.</p>
          <details>
            <summary>Connection details</summary>
            {phase.error.message}
          </details>
        </div>
        <div className="kleio-gate-actions">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={phase.leaving}
            onClick={() => void back()}
          >
            Back
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={phase.leaving}
            onClick={() => void setUp(true)}
          >
            <span>Use another connection</span>
            <ArrowRightIcon aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  if (phase.kind === "working" || phase.kind === "failed") {
    const current = STEPS.findIndex((s) => s.step === phase.step);
    const failed = phase.kind === "failed" ? phase : null;
    return (
      <>
        <h1 className="kleio-gate-title">Setting up Kleio on this Mac</h1>
        <ol className="kleio-where-steps" aria-live="polite">
          {STEPS.map((s, i) => (
            <li
              key={s.step}
              className="kleio-where-step"
              aria-current={i === current ? "step" : undefined}
            >
              <span>{s.text}</span>
              {i < current && <StepBadge mark="done" />}
              {i === current && <StepBadge mark={failed ? "failed" : "working"} />}
            </li>
          ))}
        </ol>
        {phase.kind === "working" && (
          <>
            {(phase.step === "checking" || phase.step === "connecting") && (
              <p className="kleio-gate-text">This can take a minute.</p>
            )}
            <div className="kleio-gate-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={phase.cancelling}
                onClick={cancel}
              >
                {phase.cancelling ? "Cancelling…" : "Cancel"}
              </button>
            </div>
          </>
        )}
        {failed && (
          <>
            <p className="kleio-gate-text" role="alert">
              {failed.error.message}
            </p>
            <div className="kleio-gate-actions">
              {failed.error.kind === "otherHost" ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={failed.leaving}
                  onClick={onAlreadyHaveHost}
                >
                  Pair with it
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={failed.leaving}
                  onClick={() => void setUp()}
                >
                  Try again
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost"
                disabled={failed.leaving}
                onClick={() => void back()}
              >
                Back
              </button>
            </div>
          </>
        )}
      </>
    );
  }

  const here = choice === "this-mac";
  return (
    <div className="fc-gate">
      <h1 className="kleio-gate-title" id={titleId}>
        Where should Kleio run?
      </h1>
      <fieldset className="kleio-where-options" aria-labelledby={titleId}>
        <label className="kleio-where-option">
          <LaptopIcon size={23} aria-hidden="true" />
          <span className="kleio-where-option-text">
            <span className="kleio-where-option-title">On this Mac</span>
            <span className="kleio-where-option-line">
              New to Kleio? Start here. This Mac runs your chats and tasks.
            </span>
          </span>
          <input
            type="radio"
            name={name}
            value="this-mac"
            checked={here}
            onChange={() => setChoice("this-mac")}
          />
        </label>
        <label className="kleio-where-option">
          <DesktopIcon size={23} aria-hidden="true" />
          <span className="kleio-where-option-text">
            <span className="kleio-where-option-title">On another computer</span>
            <span className="kleio-where-option-line">
              Connect to Kleio on a Mac that stays on. Work continues when this Mac sleeps.
            </span>
          </span>
          <input
            type="radio"
            name={name}
            value="elsewhere"
            checked={!here}
            onChange={() => setChoice("elsewhere")}
          />
        </label>
      </fieldset>
      <button
        type="button"
        className="btn btn-primary"
        onClick={here ? () => void setUp() : onAlreadyHaveHost}
      >
        <span>{here ? "Set up this Mac" : "Connect to another computer"}</span>
        <ArrowRightIcon aria-hidden="true" />
      </button>
      {here ? (
        <details>
          <summary>Kleio starts in the background when you log in.</summary>
          <p>
            Connecting the iPhone app is optional.{" "}
            {thisMacLines(kind).map((line) => (
              <span key={line}>{line} </span>
            ))}
          </p>
        </details>
      ) : (
        <p className="kleio-gate-text">
          Have your pairing details ready. Approve the connection on the other Mac.
        </p>
      )}
    </div>
  );
}
