// Where Kleio lives, on a Mac that isn't paired (KleioGate): on this Mac,
// the quick path, or on a host the person already has, which opens the
// pairing window. "This Mac" installs the host the app carries, starts it and
// pairs this Mac with it as admin (thisMac.ts), one row for each step, then
// reopens the app by itself. Cancel stops it wherever it is, and backing out
// keeps committed state. What a failure offers depends on its kind. A Mac to
// buy for Kleio, or a server, aren't offered yet.

import { useEffect, useRef, useState } from "react";
import {
  ArrowRightIcon,
  CaretRightIcon,
  CheckIcon,
  LaptopIcon,
  LinkIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { HelpButton } from "./FirstRun";
import { SetupHelp } from "./SetupHelp";
import { THIS_MAC } from "./host-name";
import { relaunch } from "@tauri-apps/plugin-process";
import { noteFirstPairing } from "../app-entry-view";
import { pairingNetworkFailure } from "./kleioLink";
import { authorityProblem } from "./useKleioRemote";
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

/** What a failed install or pairing threw, in the words and with the kind the picker shows. */
function shownError(e: unknown): SetupError {
  const error = setupError(e);
  const problem = authorityProblem(error.kind);
  if (problem) return { kind: error.kind, message: problem };
  // Offline only if connecting couldn't get through too: navigator.onLine can be stuck false.
  if (navigator.onLine === false && pairingNetworkFailure(error.message)) {
    return { kind: "offline", message: OFFLINE };
  }
  // Installer stderr can include a private log path or a pairing payload.
  const message = error.message.trim().split("What happened is in ")[0].trim();
  if (message === "Kleio couldn't set up this Mac's host.") {
    return {
      kind: error.kind,
      message:
        "Kleio couldn’t start on this Mac. Keep it awake and connected to the internet, then try again.",
    };
  }
  const sensitive =
    /[\r\n{}]|\/Users\/|:\/\/|\b(?:token|password|secret|bearer|api[-_ ]?key)\b|[a-z0-9_-]{40,}/i;
  return {
    kind: error.kind,
    message:
      message && !sensitive.test(message) ? message : "Kleio couldn't set up this Mac. Try again.",
  };
}

export function WhereKleioLives({
  onAlreadyHaveHost,
  resume = null,
}: {
  resume?: "install" | "connect" | null;
  /** "Kleio on another computer": pair with it, as before. */
  onAlreadyHaveHost: () => void;
}): React.ReactElement {
  const [help, setHelp] = useState(false);
  const [kind, setKind] = useState<MacKind | null>(null);
  const [phase, setPhase] = useState<Phase>(() =>
    resume
      ? {
          kind: "failed",
          step: resume === "connect" ? "connecting" : "copying",
          error: {
            kind: "failed",
            message:
              resume === "connect"
                ? "Kleio is installed. Finish connecting this Mac."
                : "Setup stopped before it finished. Try again to continue.",
          },
          leaving: false,
        }
      : { kind: "choose" },
  );
  // The run of setup under way, by the number Cancel names it with.
  const run = useRef(0);
  const cancelAsked = useRef(false);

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

  // Only uncommitted setup can be abandoned.
  const backOut = async (): Promise<void> => {
    try {
      await thisMac.abandon();
    } catch {
      console.warn("kleio: could not back out of setting up this Mac");
    }
  };

  const setUp = async (alternate = false): Promise<void> => {
    if (run.current) return;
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
    try {
      if (phase.kind !== "failed" || phase.step !== "connecting") {
        at("copying");
        await thisMac.install(id, at, alternate);
      }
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
    noteFirstPairing();
    run.current = 0;
    setPhase({ kind: "done", stuck: false });
  };

  const cancel = (): void => {
    if (phase.kind !== "working" || cancelAsked.current) return;
    cancelAsked.current = true;
    setPhase({ ...phase, cancelling: true });
    thisMac
      .cancel(run.current)
      .catch(() => console.warn("kleio: could not cancel setup on this Mac"));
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
        <div className="fr-note">
          <LaptopIcon size={19} aria-hidden="true" />
          Kleio can find a free connection on this Mac. This won’t change which Mac runs your work.
        </div>
        <details>
          <summary>Connection details</summary>
          {phase.error.message}
        </details>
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

  if (phase.kind === "working" && phase.cancelling) {
    return (
      <>
        <h1 className="kleio-gate-title">Cancelling setup</h1>
        <p className="kleio-gate-text">Kleio is checking what it needs to undo.</p>
        <div role="status">
          <button disabled type="button" className="fr-busy">
            Cancelling…
          </button>
        </div>
      </>
    );
  }

  if (phase.kind === "working" || phase.kind === "failed") {
    const current = STEPS.findIndex((s) => s.step === phase.step);
    const failed = phase.kind === "failed" ? phase : null;
    return (
      <>
        <h1 className="kleio-gate-title">
          {failed ? "Kleio couldn’t finish setup" : "Setting up Kleio on this Mac"}
        </h1>
        {failed ? (
          <p className="kleio-gate-text" role="alert">
            {failed.error.message}
          </p>
        ) : (
          <p className="kleio-gate-text">Kleio will reopen when it’s ready.</p>
        )}
        <ol className="kleio-where-steps" aria-live="polite">
          {STEPS.map((s, i) => (
            <li
              key={s.step}
              className="kleio-where-step"
              aria-current={i === current ? "step" : undefined}
            >
              <span className="fr-step" aria-hidden="true">
                {i < current ? (
                  <CheckIcon size={17} />
                ) : i === current && failed ? (
                  <WarningIcon size={17} />
                ) : (
                  <span />
                )}
              </span>
              <span>{s.text}</span>
              {i < current && <StepBadge mark="done" />}
              {i === current && <StepBadge mark={failed ? "failed" : "working"} />}
            </li>
          ))}
        </ol>
        {phase.kind === "working" && (
          <>
            <p className="fr-wait">
              {(phase.step === "checking" || phase.step === "connecting") && (
                <span>This can take a minute.</span>
              )}{" "}
              Keep this Mac awake.
            </p>
            <div className="kleio-gate-actions">
              <button type="button" className="btn btn-ghost" onClick={cancel}>
                Cancel
              </button>
            </div>
          </>
        )}
        {failed && (
          <>
            <div className="kleio-gate-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={failed.leaving}
                onClick={() => void back()}
              >
                Back
              </button>
              {failed.error.kind === "otherHost" ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={failed.leaving}
                  onClick={onAlreadyHaveHost}
                >
                  Pair with it
                </button>
              ) : authorityProblem(failed.error.kind) ? null : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={failed.leaving}
                  onClick={() => void setUp()}
                >
                  Try again
                </button>
              )}
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <div className="fc-gate fc-welcome">
      <h1 className="kleio-gate-title">Your AI. Your rules. Anywhere.</h1>
      <button
        type="button"
        className="btn btn-primary"
        aria-describedby="local-setup"
        onClick={() => void setUp()}
      >
        Get started on this Mac
        <ArrowRightIcon size={18} aria-hidden="true" />
      </button>
      <div id="local-setup" className="kleio-gate-text">
        <strong>Kleio sets itself up and reopens. No other device needed.</strong>
        <p>
          Kleio installs a background service. It starts at login and runs after you quit. Work
          pauses when this Mac sleeps.
        </p>
        <p>
          This Mac saves your chats and manages other devices as an admin. Pair only your own
          devices. Admin devices can run commands and use this Mac’s GitHub account.
        </p>
        <p>
          Setup needs internet. By default, n0 helps connect your devices. It can see IP addresses
          and connection times, not your messages.
        </p>
        {kind === "laptop" && <p>Keep the lid open while Kleio works.</p>}
        {kind === "unknown" && <p>On a laptop, keep the lid open.</p>}
      </div>
      <button type="button" className="fc-remote" onClick={onAlreadyHaveHost}>
        <LinkIcon size={18} aria-hidden="true" />
        Connect to another Mac
        <CaretRightIcon size={14} aria-hidden="true" />
      </button>
      <HelpButton onClick={() => setHelp(true)} />
      {help && <SetupHelp welcome hostLabel={THIS_MAC} onClose={() => setHelp(false)} />}
    </div>
  );
}
