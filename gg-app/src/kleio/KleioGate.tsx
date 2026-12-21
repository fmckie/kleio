// Kleio Desktop only works through the Kleio host (the Mac mini). It never runs
// an engine on this Mac, so until it's paired, or when the host can't be
// reached, it shows one of these screens instead of the app. That keeps Kleio
// from ever falling back to GG Coder's local sessions, keys or settings.
//
// Over Kleio's link, a host it can't reach is explained in diagnoseLink's
// words (connectionDiagnosis.ts), and the gate tries again by itself: after
// 1, 2, 5 and 10 s, then every 30 s, while on screen, and at once when the
// network or the app comes back. A device the host turned away is asked to
// pair again instead.
//
// On a Mac that isn't paired, it asks where Kleio should live: on this Mac,
// which the app sets up as the host (WhereKleioLives), or on a host the
// person already has. Once a launch, after the host answers, a Mac updates
// the host it set up if the app carries a newer one. Windows and Linux can't
// be the host, so when they were never paired the pairing window opens at
// once, with nothing to choose first.

import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ConfirmModal } from "../ConfirmModal";
import { isPhone } from "../platform";
import { isKleioDown, type LinkHealth } from "./connectionDiagnosis";
import { activeLink, linkRetryMs, linkVerdict, rememberReached } from "./hostReach";
import { getHostInfo } from "./kleioApi";
import type { LinkStatus } from "./kleioLink";
import { FirstRunBackdrop } from "./FirstRun";
import { shortHost } from "./host-name";
import { KleioMark } from "./KleioMark";
import { RemoteHostModal } from "./LazyRemoteHostModal";
import { WhereKleioLives } from "./LazyWhereKleioLives";
import { canHostHere, pairsElsewhere, thisMac } from "./thisMac";
import { pairingChanged, useKleioRemote } from "./useKleioRemote";

const RestartNotice = lazy(() =>
  import("./UrlPairing").then((m) => ({ default: m.RestartNotice })),
);

type Reach = "checking" | "ok" | "down";

/** Over the link, what the gate knows of a host it can't reach. */
interface OverLink {
  link: LinkStatus;
  health: LinkHealth;
}

/** The `error` a host's JSON answer carries, if any. */
function errorOf(body: unknown): unknown {
  return typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
}

export function KleioGate({
  children,
  ready,
}: {
  children: ReactNode;
  ready?: ReactNode;
}): React.ReactElement {
  const { status, refresh } = useKleioRemote();
  const [reach, setReach] = useState<Reach>("checking");
  const [overLink, setOverLink] = useState<OverLink | null>(null);
  // null until the person opens or closes the pairing window themselves.
  const [pairingAsked, setPairing] = useState<boolean | null>(null);
  const [confirmPair, setConfirmPair] = useState(false);
  // Failed checks in a row, for how soon the link's next one comes.
  const misses = useRef(0);
  const inFlight = useRef(false);
  const updateAsked = useRef(false);
  const active = status?.active ?? null;
  const host = active?.host ?? null;
  const mac = canHostHere();
  const device = isPhone() ? "iPhone" : pairsElsewhere() ? "computer" : "Mac";
  // Windows and Linux, never paired: pairing is the only way on, so it opens at once.
  const recovery = canHostHere() && !active && !status?.paired ? status?.setupRecovery : null;
  useEffect(() => {
    if (recovery !== "busy") return;
    const timer = window.setTimeout(() => void refresh(), 1000);
    return () => window.clearTimeout(timer);
  }, [recovery, refresh, status]);
  const neverPaired = status !== null && !active && !status.paired && !recovery;
  const pairing = pairingAsked ?? (neverPaired && pairsElsewhere());
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!pairing && !confirmPair) opener.current?.focus();
  }, [pairing, confirmPair]);
  // Closing recovery can leave the old host active until the next launch.
  const restart =
    pairingAsked === false && active && pairingChanged(active, status?.paired ?? null);

  // `quiet`: keep showing what's known while it checks again.
  const probe = useCallback(
    async (quiet = false) => {
      if (quiet && inFlight.current) return;
      inFlight.current = true;
      if (!quiet) setReach("checking");
      let health: LinkHealth = { state: "error", kleioDown: false };
      try {
        const r = await invoke<{ status: number; body?: unknown }>("kleio_api", {
          method: "GET",
          path: "/kleio/health",
        });
        if (r.status === 200) {
          misses.current = 0;
          if (host) rememberReached(host, Date.now());
          setOverLink(null);
          setReach("ok");
          return;
        }
        health = { state: "error", kleioDown: isKleioDown(r.status, errorOf(r.body)) };
      } catch {
        // Nothing came back.
      } finally {
        inFlight.current = false;
      }
      misses.current += 1;
      const link = await activeLink();
      setOverLink(link ? { link, health } : null);
      setReach("down");
    },
    [host],
  );

  useEffect(() => {
    if (active && !restart) void probe();
  }, [active, probe, restart]);

  // Over the link, it tries again by itself while on screen, unless the host
  // turned this device away: then only pairing again helps.
  useEffect(() => {
    if (restart || !active || reach !== "down" || !overLink || overLink.link.refusal) return;
    const again = (): void => {
      if (document.visibilityState !== "hidden") void probe(true);
    };
    const id = window.setTimeout(again, linkRetryMs(misses.current));
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [active, reach, overLink, probe, restart]);

  useEffect(() => {
    if (
      import.meta.env.KLEIO_ISOLATED ||
      import.meta.env.KLEIO_LOCAL ||
      reach !== "ok" ||
      !active ||
      restart ||
      updateAsked.current ||
      !canHostHere()
    )
      return;
    let cancelled = false;
    // Unknown activity must not trigger a restart.
    void getHostInfo()
      .then(({ keepAwake }) => {
        if (cancelled || updateAsked.current || keepAwake !== "idle") return;
        updateAsked.current = true;
        return thisMac.update();
      })
      .catch(() => console.warn("kleio: host update deferred"));
    return () => {
      cancelled = true;
    };
  }, [reach, active, restart]);

  // Once the app is up it stays up; a later drop is handled inside the app.
  if (!restart && active && reach === "ok")
    return (
      <>
        {children}
        {ready}
      </>
    );

  const checking = status === null || (active && reach === "checking");
  const choosing = mac && !active && !status?.paired;
  let body: React.ReactElement;
  if (restart) {
    body = (
      <Suspense fallback={null}>
        <RestartNotice what={status?.paired ? "New pairing saved." : "You just forgot the host."} />
      </Suspense>
    );
  } else if (checking) {
    body = mac ? (
      <>
        <h1 className="kleio-gate-title">
          {active ? `Reconnecting to ${shortHost(active.host)}` : "Checking this Mac"}
        </h1>
        <p className="kleio-gate-text">
          {active
            ? "Kleio is checking the saved connection."
            : "Kleio is looking for an existing connection."}
        </p>
        <p className="fr-busy" role="status">
          Connecting…
        </p>
      </>
    ) : (
      <p className="kleio-gate-text" role="status">
        Connecting…
      </p>
    );
  } else if (recovery === "unreadable") {
    body = (
      <>
        <h1 className="kleio-gate-title">Saved connection unavailable</h1>
        <p className="kleio-gate-text" role="alert">
          Couldn't check saved connections. Try again or reopen Kleio.
        </p>
        <div className="kleio-gate-actions">
          <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
            Try again
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setConfirmPair(true)}>
            Pair again
          </button>
        </div>
      </>
    );
  } else if (recovery === "busy") {
    body = (
      <p className="kleio-gate-text" role="status">
        Finishing setup on this Mac…
      </p>
    );
  } else if (choosing) {
    body = (
      <WhereKleioLives
        ready={ready}
        resume={recovery ?? null}
        onAlreadyHaveHost={() => setPairing(true)}
      />
    );
  } else if (!active) {
    body = (
      <>
        <h1 className="kleio-gate-title">Connect to your host</h1>
        <p className="kleio-gate-text">
          Kleio runs on your host. Pair this {device} once and Kleio opens straight into your
          conversations, specialists and apps.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setPairing(true)}>
          {status.paired ? "Finish connecting" : "Pair with your host"}
        </button>
      </>
    );
  } else if (overLink) {
    const words = linkVerdict(overLink.link, overLink.health);
    body = (
      <>
        <h1 className="kleio-gate-title">{words.headline}</h1>
        <p className="kleio-gate-text">{words.detail}</p>
        <div className="kleio-gate-actions">
          {overLink.link.refusal ? (
            <button type="button" className="btn btn-primary" onClick={() => setPairing(true)}>
              Pair again
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-primary" onClick={() => void probe()}>
                Try again
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setPairing(true)}>
                Connection settings
              </button>
            </>
          )}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <h1 className="kleio-gate-title">Can't reach your host</h1>
        <p className="kleio-gate-text">
          Make sure Tailscale is on, on this {device} and on the host, and that it is awake.
        </p>
        <div className="kleio-gate-actions">
          <button type="button" className="btn btn-primary" onClick={() => void probe()}>
            Try again
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setPairing(true)}>
            Connection settings
          </button>
        </div>
      </>
    );
  }

  return (
    <div className={mac ? "kleio-gate fr-root" : "kleio-gate"}>
      {mac && <FirstRunBackdrop paused={pairing || confirmPair} />}
      <div className="kleio-gate-drag" data-tauri-drag-region />
      <div
        className="kleio-gate-card"
        role="main"
        inert={pairing || confirmPair}
        onClickCapture={
          mac
            ? (event) => {
                if (event.target instanceof Element)
                  opener.current = event.target.closest("button");
              }
            : undefined
        }
      >
        <KleioMark small />
        {mac && active && reach === "down" && !restart && (
          <p className="fr-host">{shortHost(active.host)}</p>
        )}
        {body}
        {!checking && !choosing && !restart && ready}
      </div>
      {confirmPair && (
        <ConfirmModal
          title="Pair this Mac again?"
          message="Completing a new pairing replaces the saved connection on this Mac. Your chats stay on the host."
          confirmLabel="Continue to pairing"
          onClose={() => setConfirmPair(false)}
          onConfirm={() => {
            setConfirmPair(false);
            setPairing(true);
          }}
        />
      )}
      {pairing && (
        <RemoteHostModal
          firstRun={mac}
          recovery={
            active && reach === "down"
              ? overLink?.link.refusal
                ? "revoked"
                : "offline"
              : undefined
          }
          onClose={() => {
            void refresh().finally(() => setPairing(false));
          }}
        />
      )}
    </div>
  );
}
