import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ArrowUpRightIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  CircleIcon,
  XCircleIcon,
} from "@phosphor-icons/react";
import {
  readSteroidsStatus,
  installSteroids,
  onSteroidsChange,
  openUrl,
  type SteroidsStatus,
} from "../agent";
import { toast } from "../toast";
import "./refined/settings-more.css";

interface Props {
  /** Held by the screen, which draws the tab's dot from it. */
  status: SteroidsStatus | null;
  onStatus: (status: SteroidsStatus) => void;
}

const README_URL = "https://github.com/fmckie/kleio-steroids#readme";

function count(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

type Kind = "good" | "next" | "bad" | "none";

// Not installed is optional and an empty corpus is a next step: only a fault is red.
function stateOf(status: SteroidsStatus): { kind: Kind; label: string; icon: React.ReactNode } {
  if (status.connected)
    return {
      kind: "good",
      label: "Ready",
      icon: <CheckCircleIcon size={16} weight="fill" aria-hidden="true" />,
    };
  if (status.installed && !status.error)
    return {
      kind: "next",
      label: "Installed, no examples yet",
      icon: <CircleIcon size={16} weight="bold" aria-hidden="true" />,
    };
  if (status.error)
    return {
      kind: "bad",
      label: "Unavailable",
      icon: <XCircleIcon size={16} weight="fill" aria-hidden="true" />,
    };
  return {
    kind: "none",
    label: "Not installed",
    icon: <CircleDashedIcon size={16} aria-hidden="true" />,
  };
}

function corpusOf(status: SteroidsStatus): string {
  return [
    status.version ? `v${status.version}` : "",
    status.repos === undefined
      ? ""
      : `${status.repos} ${status.repos === 1 ? "project" : "projects"}`,
    status.documents === undefined
      ? ""
      : `${count(status.documents)} ${status.documents === 1 ? "file" : "files"}`,
  ]
    .filter(Boolean)
    .join(", ");
}

function TechnicalDetails({ message }: { message: string }): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Technical details</summary>
      {open && <p className="kl-error sr-detail">{message}</p>}
    </details>
  );
}

export function SteroidsPage({ onStatus }: Props): React.ReactElement {
  // The screen's background probe can return a fallback. Only a verified read may offer Install.
  const [status, setStatus] = useState<SteroidsStatus | null>(null);
  const [installError, setInstallError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  const id = useId();
  const [installing, setInstalling] = useState(false);
  const installRef = useRef<HTMLButtonElement>(null);
  const stateRef = useRef<HTMLParagraphElement>(null);
  // Install had keyboard focus when a new state replaced it: the state line takes it.
  const installHadFocus = useRef(false);

  const take = useCallback(
    (next: SteroidsStatus): void => {
      request.current++;
      setStatus(next);
      setInstallError("");
      const install = installRef.current;
      if ((next.installed || next.error) && install && document.activeElement === install)
        installHadFocus.current = true;
      onStatus(next);
    },
    [onStatus],
  );

  const invalidate = useCallback(() => {
    request.current++;
  }, []);

  // Probed again on opening, so an install done in a terminal shows without a
  // restart; and installs finished in any other window are followed.
  useEffect(() => {
    const token = ++request.current;
    void readSteroidsStatus()
      .then((next) => {
        if (request.current === token) take(next);
      })
      .catch((e: unknown) => {
        if (token === request.current)
          setStatus({
            installed: false,
            connected: false,
            error: String(e) || "Status check failed",
          });
      });
    const stop = onSteroidsChange(take);
    return () => {
      invalidate();
      stop();
    };
  }, [take, attempt, invalidate]);

  useEffect(() => {
    if (!status || !installHadFocus.current) return;
    installHadFocus.current = false;
    stateRef.current?.focus();
  }, [status]);

  async function install(): Promise<void> {
    if (installing || !status || status.installed || status.error) return;
    setInstallError("");
    const token = ++request.current;
    setInstalling(true);
    try {
      const next = await installSteroids();
      if (token === request.current) take(next);
      if (next.installed) toast(`Steroids ${next.version ?? ""} installed.`, "success");
    } catch (e) {
      if (token === request.current) {
        setInstallError(String(e));
        toast("Couldn’t install Steroids. See technical details.", "error");
      }
    } finally {
      setInstalling(false);
    }
  }

  const state =
    installing && !status?.installed
      ? {
          kind: "next",
          label: "Installing…",
          icon: <CircleDashedIcon size={16} aria-hidden="true" />,
        }
      : status
        ? stateOf(status)
        : null;
  const corpus = status ? corpusOf(status) : "";

  return (
    <div className="sr-page rf-more">
      <section className="sr-lead" aria-labelledby={`${id}-status`}>
        <p className="kl-voice-line">
          Optional. Kleio can look up examples from real code projects before it writes code.
        </p>
        <h2 className="rf-more-name" id={`${id}-status`}>
          Example library
        </h2>
        {/* One line for every state, so a change of state is read out. */}
        <p
          className={`settings-status is-${state?.kind ?? "checking"}`}
          role="status"
          tabIndex={-1}
          ref={stateRef}
        >
          {state ? (
            <>
              {state.icon}
              <span className="sr-state">{state.label}</span>
              {corpus && <span className="sr-corpus">{corpus}</span>}
            </>
          ) : (
            "Checking…"
          )}
        </p>
        {state?.kind === "bad" && (
          <>
            <p className="kl-quiet-note">
              Kleio couldn’t check the example library. Make sure your host is running, then check
              again.
            </p>
            <button
              className="rf-quiet"
              onClick={() => {
                installHadFocus.current = true;
                setStatus(null);
                setAttempt((n) => n + 1);
              }}
            >
              Check again
            </button>
          </>
        )}
        {status?.installed && state?.kind === "next" && (
          <p className="kl-quiet-note sr-detail">
            Ask Kleio: “Collect code examples for this project in Steroids.”
          </p>
        )}
        {status && !status.installed && !status.error && (
          <button
            ref={installRef}
            type="button"
            className={installing ? "rf-quiet" : "rf-go"}
            // While it installs it keeps focus and ignores presses.
            aria-disabled={installing || undefined}
            onClick={() => void install()}
          >
            {installing ? "Installing…" : "Install Steroids"}
          </button>
        )}
        {installError && (
          <p className="kl-error" role="alert">
            Steroids couldn’t be installed. Check your connection and try again.
          </p>
        )}
        {(status?.error || installError) && (
          <TechnicalDetails message={status?.error || installError} />
        )}
        <p className="kl-caption">It&apos;s free and works offline.</p>
        <p className="sr-readme">
          <a
            className="ab-link"
            href={README_URL}
            onClick={(e) => {
              e.preventDefault();
              void openUrl(README_URL);
            }}
          >
            Read the README
            <ArrowUpRightIcon
              className="ab-link-arrow"
              size={13}
              weight="bold"
              aria-hidden="true"
            />{" "}
            <span className="sr-only">(opens in your browser)</span>
          </a>
        </p>
      </section>
    </div>
  );
}
