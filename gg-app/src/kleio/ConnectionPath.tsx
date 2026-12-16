import { useEffect, useId, useRef } from "react";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import type { Diagnosis } from "./connectionDiagnosis";
import { FixStepText } from "./FixSteps";
import mark from "./assets/kleio-mark.png";

export function formatLatency(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

// Trace the two scrolls from their eyes to the centre of Kleio's capital.
const SCROLL = "M55 58 C44 47 72 33 73 65 C74 105 10 98 10 52 Q10 10 53 10 H191";

export function ConnectionSignal(): React.ReactElement {
  const ink = useId();
  return (
    <svg className="cx-signal" viewBox="0 0 381 360" aria-hidden="true" focusable="false">
      <defs>
        <mask id={ink} style={{ maskType: "alpha" }}>
          <image href={mark} width="381" height="360" />
        </mask>
      </defs>
      <g mask={`url(#${ink})`}>
        <rect width="381" height="360" fill="currentColor" opacity="0.76" />
        <g fill="none" strokeLinecap="round" strokeWidth="32">
          <path d={SCROLL} pathLength={1} />
          <path d={SCROLL} transform="translate(381 0) scale(-1 1)" pathLength={1} />
          <path
            className="cx-stem"
            d="M144 70 V366 M253 76 L176 182 L303 366"
            strokeWidth="130"
            pathLength={1}
          />
        </g>
      </g>
    </svg>
  );
}

export function ConnectionStatus({
  hostLabel,
  verdict,
  latency,
  testing,
  checking,
  onCheck,
  fixOpen,
  onFix,
  arrivedToFix,
  onPairAgain,
}: {
  hostLabel: string;
  verdict: Diagnosis | null;
  latency: number | null;
  testing: boolean;
  checking: boolean;
  onCheck: () => void;
  fixOpen: boolean;
  onFix: () => void;
  arrivedToFix: boolean;
  onPairAgain?: () => void;
}): React.ReactElement {
  const stepsId = useId();
  const stepsTitle = useRef<HTMLHeadingElement>(null);
  const hasFix = (verdict?.fix.length ?? 0) > 0;
  const good = verdict?.tone === "good";
  const connected = latency !== null && !hasFix && verdict?.tone !== "bad";
  const focused = useRef(false);
  useEffect(() => {
    if (!arrivedToFix || focused.current || !hasFix || !fixOpen) return;
    focused.current = true;
    stepsTitle.current?.focus();
  }, [arrivedToFix, hasFix, fixOpen]);

  return (
    <section
      className={`cx-status is-${verdict?.tone ?? "checking"}`}
      aria-label="Connection check"
    >
      <ConnectionSignal />
      <div role="status">
        <h2 className="cx-verdict-line">
          {good ? (
            <>
              <span className="cx-connected">Connected to</span> {hostLabel}
            </>
          ) : (
            (verdict?.headline ?? `Checking the connection to ${hostLabel}…`)
          )}
        </h2>
        {verdict && !good && <p className="cx-verdict-detail">{verdict.detail}</p>}
      </div>
      {connected ? (
        <button
          className="cx-speed"
          type="button"
          aria-busy={testing}
          aria-disabled={checking}
          onClick={() => {
            if (!checking) onCheck();
          }}
        >
          <span className="cx-time">
            {testing ? (
              "Testing…"
            ) : (
              <>
                <span className="sr-only">Response time: </span>
                {formatLatency(latency)}
              </>
            )}
          </span>
          <ArrowClockwiseIcon size={17} aria-hidden="true" />
          <span>Check connection speed</span>
        </button>
      ) : (
        verdict && (
          <div className="cx-verdict-actions">
            {onPairAgain ? (
              <button type="button" className="btn btn-primary" onClick={onPairAgain}>
                Pair again
              </button>
            ) : (
              <button type="button" className="btn btn-ghost" disabled={checking} onClick={onCheck}>
                {checking ? "Checking…" : "Check again"}
              </button>
            )}
            {hasFix && (
              <button
                type="button"
                className="btn btn-ghost cx-fix"
                aria-expanded={fixOpen}
                aria-controls={stepsId}
                onClick={onFix}
              >
                Troubleshoot
              </button>
            )}
          </div>
        )
      )}
      {verdict && hasFix && (
        <div className="cx-fix-steps" id={stepsId} hidden={!fixOpen}>
          <h3 className="st-label" ref={stepsTitle} tabIndex={-1}>
            How to fix it
          </h3>
          <ol className="conn-steps">
            {verdict.fix.map((step) => (
              <li key={step.text}>
                <FixStepText step={step} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
