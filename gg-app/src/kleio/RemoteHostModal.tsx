// Remote host pane (⌘⇧K). Three faces:
//   not paired  → paste pairing text or enter host URL + pair code → "Restart to connect"
//   paired      → where you are, forget host
//   paired admin→ + Devices tab: list (New marks a device paired this week) /
//                  Revoke this device / a pair code for another device, with its
//                  QR code and pairing text, and Allow or Deny for the device
//                  that uses it over the link (PairingOffer.tsx). Closing the
//                  pane, leaving the tab or Lock takes the code away, as Done
//                  does. New device paired's Review devices opens it here.
// Pairing and forgetting take effect on the next launch: the host base URL and
// auth headers are baked into the shared HTTP client at boot, the same way an
// update is applied — so the pane offers the same Restart button. The iPhone
// cannot relaunch itself, so there a first pairing switches on in place and
// the pane just closes into the app.
//
// Kleio's link (Rust: kleio/link.rs, macOS and iOS): the iPhone scans the
// pairing QR code, the Mac takes its pairing text pasted in, and a link ticket
// pairs over the Kleio link instead, after a confirm step that shows the
// host's name, key, relay and the code. The iPhone's debug builds also take
// pasted pairing text, as the simulator has no camera. Windows and Linux
// builds, which have no link, show none of it.

import { useCallback, useEffect, useRef, useState } from "react";
import { DesktopIcon, DeviceMobileIcon, LinkIcon } from "@phosphor-icons/react";
import { Badge } from "../Badge";
import { Modal } from "../Modal";
import { isPhone } from "../platform";
import { theme } from "../theme";
import { kleioLink, useKleioLink, type TicketCheck } from "./kleioLink";
import {
  LinkConfirm,
  pairingProblem,
  takesPairingText,
  TicketPaste,
  TicketScan,
} from "./LinkPairing";
import { ForgetHost } from "./ForgetHost";
import { noteFirstPairing } from "../app-entry-view";
import { shortHost } from "./host-name";
import { type OfferEnd, PairingOffer, useWithdrawOnClose, withdrawOffer } from "./PairingOffer";
import { readTicket } from "./pairTicket";
import { relTime } from "./relTime";
import { RestartNotice, UrlPairFields } from "./UrlPairing";
import {
  explainError,
  isNewDevice,
  pairingChanged,
  kleio,
  useKleioRemote,
  type ActiveRemote,
  type AdminState,
  type Device,
  type HostRecord,
  type PairOffer,
} from "./useKleioRemote";

type Tab = "host" | "devices";

export function RemoteHostModal({
  onClose,
  initialTab = "host",
  recovery,
  firstRun = false,
}: {
  firstRun?: boolean;
  recovery?: "revoked" | "offline";
  onClose: () => void;
  /** Where it opens. Devices shows only to an admin; anyone else gets Host. */
  initialTab?: Tab;
}): React.ReactElement {
  const { status, refresh } = useKleioRemote();
  const [tab, setTab] = useState<Tab>(initialTab);
  const paired = status?.paired ?? null;
  const active = status?.active ?? null;
  const pending = pairingChanged(active, paired);
  const canAdmin = Boolean(active?.admin && !pending && !recovery);
  const [review, setReview] = useState(false);
  const repair = recovery === "revoked" && paired && !pending;
  const unpaired = (
    <PairPanel
      {...(firstRun ? { onDismiss: onClose } : {})}
      pending={pending}
      onPaired={async () => {
        if (!active) noteFirstPairing();
        await refresh();
      }}
      onActive={onClose}
    />
  );
  if (firstRun && status && !paired && !pending) return unpaired;

  return (
    <Modal
      title={
        <span className="kleio-title">
          <span>Kleio host</span>
          {canAdmin && (
            <span className="brain-tabs" role="tablist" aria-label="Kleio host sections">
              <button
                type="button"
                role="tab"
                id="kleio-tab-host"
                aria-selected={tab === "host"}
                aria-controls="kleio-panel"
                tabIndex={tab === "host" ? 0 : -1}
                onClick={() => setTab("host")}
              >
                Host
              </button>
              <button
                type="button"
                role="tab"
                id="kleio-tab-devices"
                aria-selected={tab === "devices"}
                aria-controls="kleio-panel"
                tabIndex={tab === "devices" ? 0 : -1}
                onClick={() => setTab("devices")}
              >
                Devices
              </button>
            </span>
          )}
        </span>
      }
      onClose={onClose}
      className={firstRun ? "kleio-modal fr-sheet" : "kleio-modal"}
    >
      <div
        id="kleio-panel"
        role={canAdmin ? "tabpanel" : undefined}
        aria-labelledby={canAdmin ? `kleio-tab-${tab}` : undefined}
      >
        {status === null ? (
          <p className="modal-hint">Checking…</p>
        ) : tab === "devices" && canAdmin ? (
          <DevicesPanel selfId={active?.deviceId ?? ""} baseUrl={active?.base ?? null} />
        ) : repair && !review ? (
          <>
            <p className="modal-hint">
              Pair this {thisDevice()} again. A new pairing replaces the one{" "}
              {shortHost(paired.host)} no longer accepts.
            </p>
            <PairPanel pending={false} onPaired={refresh} onReview={() => setReview(true)} />
          </>
        ) : paired ? (
          <>
            <PairedPanel
              key={paired.deviceId}
              paired={paired}
              active={active}
              pending={pending}
              recovery={recovery}
              onForgot={refresh}
            />
            {repair && (
              <button type="button" className="btn btn-primary" onClick={() => setReview(false)}>
                Pair again
              </button>
            )}
          </>
        ) : (
          unpaired
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- not paired

function PairPanel({
  pending,
  onPaired,
  onActive,
  onReview,
  onDismiss,
}: {
  onDismiss?: () => void;
  onReview?: () => void;
  pending: boolean;
  onPaired: () => Promise<void>;
  /** The pairing switched on in place (iPhone): leave the pane for the app. */
  onActive?: () => void;
}): React.ReactElement {
  const [baseUrl, setBaseUrl] = useState("");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kleio's link, when this build has it (macOS and iOS).
  const [manual, setManual] = useState(false);
  const { link } = useKleioLink();
  const [linkTicket, setLinkTicket] = useState<{ ticket: string; check: TicketCheck } | null>(null);

  // A scanned or pasted ticket: v2 fills the form, a link ticket asks to
  // confirm the host.
  const openTicket = useCallback(
    async (text: string) => {
      setError(null);
      const route = readTicket(text);
      if (route.kind === "invalid") {
        setError(route.error);
      } else if (route.kind === "v2") {
        setManual(true);
        setBaseUrl(route.baseUrl);
        setCode(route.code);
      } else if (!link) {
        setError("This build of Kleio can't pair over the Kleio link.");
      } else {
        setBusy(true);
        try {
          setLinkTicket({ ticket: route.ticket, check: await kleioLink.checkTicket(route.ticket) });
        } catch (e) {
          setError(onDismiss ? pairingProblem(explainError(e)) : explainError(e));
        } finally {
          setBusy(false);
        }
      }
    },
    [link, onDismiss],
  );

  const submit = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await kleio.pair(baseUrl, code, label);
      const activation = await kleio.activatePairing();
      await onPaired();
      if (activation === "active") onActive?.();
    } catch (e) {
      setError(onDismiss ? pairingProblem(explainError(e), true) : explainError(e));
    } finally {
      setBusy(false);
    }
  }, [baseUrl, code, label, onPaired, onActive, onDismiss]);

  if (pending) return <RestartNotice what="You just forgot the host." />;
  if (linkTicket) {
    return (
      <LinkConfirm
        {...(onDismiss ? { onDismiss } : {})}
        ticket={linkTicket.ticket}
        check={linkTicket.check}
        label={label}
        onLabel={setLabel}
        onBack={() => setLinkTicket(null)}
        onPaired={async (now) => {
          await onPaired();
          if (now?.active) onActive?.();
        }}
      />
    );
  }

  if (link === undefined) return <p className="modal-hint">Checking…</p>;
  const byAddress = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {link && isPhone() ? (
        <>
          <p className="modal-hint">
            On your admin Mac, open Kleio → Settings → Connection → Pair a device → Show pairing QR.
            Scan it here, then approve on the Mac only if the device codes match.
          </p>
          <TicketScan busy={busy} onTicket={(text) => void openTicket(text)} />
          <p className="modal-hint">Or enter the host address and pair code below.</p>
        </>
      ) : (
        <p className="modal-hint">
          Run <code>kleio-host pair</code> on the host to get a 6-character code. Sessions will run
          there instead of on this {thisDevice()}.
        </p>
      )}
      <UrlPairFields
        baseUrl={baseUrl}
        code={code}
        label={label}
        onBaseUrl={setBaseUrl}
        onCode={setCode}
        onLabel={setLabel}
        busy={busy}
        initialFocus={!!onDismiss || !link}
      />
      {link && isPhone() && takesPairingText(link) && (
        <TicketPaste busy={busy} onTicket={(text) => void openTicket(text)} />
      )}
      {onDismiss && (
        <>
          <p className="fr-note">Only pair with a Mac you trust. Your work will run there.</p>
          {error && <p role="alert">{error}</p>}
        </>
      )}
      <div className="modal-actions">
        {onDismiss && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              if (!link) return onDismiss();
              setError(null);
              setManual(false);
            }}
          >
            Back
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy || !baseUrl || !code}>
          {busy ? "Pairing…" : "Pair"}
        </button>
      </div>
    </form>
  );
  if (onDismiss) {
    const address = manual || !link;
    return (
      <Modal
        key={address ? "address" : "text"}
        className="fr-sheet"
        onClose={() => {
          if (!busy) onDismiss();
        }}
        title={
          <>
            <LinkIcon aria-hidden="true" />
            {address ? "Pair with an address" : "Connect to another Mac"}
          </>
        }
      >
        {address ? (
          byAddress
        ) : (
          <>
            <p>
              Your work will run on the other Mac. Keep it awake. Approve only if the device codes
              match.
            </p>
            <ol className="fr-guide">
              <li>
                On that Mac, open <strong>Settings → Connection → Pair a device</strong>.
              </li>
              <li>
                Choose <strong>Show pairing QR</strong>, then <strong>Copy pairing text</strong>.
              </li>
            </ol>
            <TicketPaste
              primary
              busy={busy}
              onTicket={(text) => void openTicket(text)}
              actions={
                <>
                  <button
                    type="button"
                    className="fr-link"
                    disabled={busy}
                    onClick={() => {
                      setManual(true);
                      setError(null);
                    }}
                  >
                    Use an address and code instead
                  </button>
                  {error && <p role="alert">{error}</p>}
                </>
              }
              onBack={onDismiss}
            />
          </>
        )}
      </Modal>
    );
  }
  return (
    <>
      {link && !isPhone() ? (
        <>
          <p className="modal-hint">
            On the Mac running Kleio, open Settings → Connection → Pair a device. Choose Show
            pairing QR, then Copy pairing text.
          </p>
          <TicketPaste primary busy={busy} onTicket={(text) => void openTicket(text)} />
          <button
            type="button"
            className="btn btn-ghost kleio-manual-pair"
            aria-expanded={manual}
            onClick={() => setManual(!manual)}
          >
            {manual ? "Hide address and code" : "Use a host address and code instead"}
          </button>
          {manual && byAddress}
        </>
      ) : (
        byAddress
      )}
      {onReview && (
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onReview}>
          Review previous pairing
        </button>
      )}
      {error && (
        <p className="modal-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

// ------------------------------------------------------------------- paired

function PairedPanel({
  paired,
  active,
  pending,
  recovery,
  onForgot,
}: {
  recovery?: "revoked" | "offline";
  paired: HostRecord;
  active: ActiveRemote | null;
  pending: boolean;
  onForgot: () => Promise<void>;
}): React.ReactElement {
  return (
    <>
      {pending && <RestartNotice what="Paired." />}
      <dl className="kleio-facts">
        <dt>Host</dt>
        <dd>
          <code>{paired.baseUrl}</code>
        </dd>
        <dt>This device</dt>
        <dd>
          {paired.label}
          {paired.admin && <span className="kleio-tag">admin</span>}
        </dd>
        <dt>Device id</dt>
        <dd>
          <code>{paired.deviceId}</code>
        </dd>
        <dt>Paired</dt>
        <dd>{new Date(paired.pairedAt).toLocaleString()}</dd>
        <dt>Status</dt>
        <dd>
          {pending
            ? "Not active until restart"
            : recovery === "revoked"
              ? "Pairing no longer accepted"
              : recovery === "offline"
                ? "Host unreachable"
                : "Connected — sessions run on the host"}
        </dd>
      </dl>
      {(!pending || !active) && <ForgetHost onForgot={onForgot} paired={paired} />}
    </>
  );
}

/** "Mac" or "iPhone" — the device Kleio is running on, for copy. */
function thisDevice(): string {
  return isPhone() ? "iPhone" : "Mac";
}

// ------------------------------------------------------------------ devices

function DevicesPanel({
  selfId,
  baseUrl,
}: {
  selfId: string;
  /** The address this device reaches the host at, for PairingOffer. */
  baseUrl: string | null;
}): React.ReactElement {
  const [devices, setDevices] = useState<Device[] | null>(null);
  /** When the list was loaded: what New is measured from. */
  const [readAt, setReadAt] = useState(0);
  const [admin, setAdmin] = useState<AdminState | null>(null);
  const [offer, setOffer] = useState<PairOffer | null>(null);
  // Closing the pane or leaving the tab with a code on show takes it away,
  // as Done does.
  useWithdrawOnClose(offer);
  const [offerAdmin, setOfferAdmin] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  const loaded = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);

  // The confirm replaces the focused Remove button: focus the safe choice.
  useEffect(() => {
    if (confirmRevoke) keepRef.current?.focus();
  }, [confirmRevoke]);

  // Removing, confirming or locking can take away the focused button. When
  // focus drops to the page, put it back on the dialog so it stays inside.
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    panelRef.current?.closest<HTMLElement>("[role='dialog']")?.focus();
  });

  const run = useCallback(async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    setRemoved(null);
    try {
      await fn();
    } catch (e) {
      setError(explainError(e));
    } finally {
      setBusy(null);
      kleio.adminState().then(setAdmin, () => undefined);
    }
  }, []);

  const load = useCallback(
    () =>
      run("load", async () => {
        setDevices(await kleio.devices());
        setReadAt(Date.now());
      }),
    [run],
  );

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    kleio.adminState().then(setAdmin, () => undefined);
    void load();
  }, [load]);

  const revoke = (device: Device) =>
    run(`revoke:${device.deviceId}`, async () => {
      setDevices(await kleio.revoke(device.deviceId));
      setConfirmRevoke(null);
      setRemoved(`${device.label} revoked.`);
    });

  const mint = () =>
    run("offer", async () => {
      setOffer(await kleio.offer(offerAdmin));
    });
  // A device that paired joins the list now, not when the pane next opens.
  // Its pairing was seen by a check that needs the admin unlock, so the
  // list comes without asking for Touch ID.
  const offerDone = useCallback(
    (how: OfferEnd) => {
      setOffer(null);
      if (how === "paired") void load();
    },
    [load],
  );

  const lock = () =>
    run("lock", async () => {
      // First, while the unlock lasts: after it, that would ask for Touch ID.
      if (offer) await withdrawOffer(offer);
      await kleio.adminLock();
      setDevices(null);
      setOffer(null);
    });

  // Revoked devices can't connect again, so the list shows only live ones
  // (as Settings → Connection does).
  const live = (devices ?? []).filter((d) => !d.revoked);

  return (
    <div ref={panelRef}>
      <div className="kleio-admin-bar">
        {admin?.unlocked ? (
          <>
            <span className="modal-hint kleio-inline-hint">
              Admin unlocked until{" "}
              {admin.expiresAt ? new Date(admin.expiresAt).toLocaleTimeString() : "—"}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void lock()}
              disabled={busy !== null}
            >
              Lock
            </button>
          </>
        ) : (
          <span className="modal-hint kleio-inline-hint">
            {admin && !admin.available
              ? "Touch ID isn't available on this Mac; admin actions are locked."
              : "Admin actions ask for Touch ID, then stay unlocked for 15 minutes."}
          </span>
        )}
      </div>

      {error && (
        <p className="modal-error" role="alert">
          {error}
        </p>
      )}
      {removed && (
        <p className="modal-hint" role="status">
          {removed}
        </p>
      )}

      {devices === null ? (
        <p className="modal-hint">
          {busy === "load" ? "Loading devices…" : "Devices not loaded."}{" "}
          {busy !== "load" && (
            <button type="button" className="btn btn-sm" onClick={() => void load()}>
              Load
            </button>
          )}
        </p>
      ) : live.length === 0 ? (
        <p className="modal-hint">No devices paired.</p>
      ) : (
        <ul className="conn-devices kleio-device-list">
          {live.map((d) => (
            <li key={d.deviceId} className="conn-device">
              <span className="conn-device-icon" aria-hidden="true">
                {/iphone|ipad|phone/i.test(d.label) ? (
                  <DeviceMobileIcon size={18} weight="duotone" />
                ) : (
                  <DesktopIcon size={18} weight="duotone" />
                )}
              </span>
              <span className="conn-device-main">
                <span className="conn-device-name">
                  {d.label}
                  {d.deviceId === selfId && <Badge className="conn-inline-badge">This Mac</Badge>}
                  {isNewDevice(d, selfId, readAt) && (
                    <Badge color={theme.info} className="conn-inline-badge">
                      New
                    </Badge>
                  )}
                  {d.admin && (
                    <Badge color={theme.warning} className="conn-inline-badge">
                      Admin
                    </Badge>
                  )}
                </span>
                <span className="conn-device-sub">
                  {d.lastSeen ? `Active ${relTime(d.lastSeen)}` : `Paired ${relTime(d.created)}`}
                </span>
              </span>
              {d.deviceId !== selfId &&
                (confirmRevoke === d.deviceId ? (
                  <span className="conn-inline-confirm">
                    <button
                      ref={keepRef}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmRevoke(null)}
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy !== null}
                      onClick={() => void revoke(d)}
                    >
                      {busy === `revoke:${d.deviceId}` ? "Revoking…" : "Revoke"}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Revoke this device: ${d.label}`}
                    disabled={busy !== null}
                    onClick={() => setConfirmRevoke(d.deviceId)}
                  >
                    Revoke this device
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}

      <div className="kleio-offer">
        <div className="kleio-offer-row">
          <label className="modal-radio">
            <input
              type="checkbox"
              checked={offerAdmin}
              onChange={(e) => setOfferAdmin(e.target.checked)}
              disabled={busy !== null}
            />
            Make the new device an admin
          </label>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null}
            onClick={() => void mint()}
          >
            {busy === "offer" ? "Minting…" : "New pair code"}
          </button>
        </div>
        {/* There before it speaks, so a screen reader hears a new code. The
            countdown below stays out of it, or it would speak every second. */}
        <p className="sr-only" role="status">
          {offer ? `Pair code ${offer.display} is ready.` : ""}
        </p>
        {offer && <PairingOffer offer={offer} baseUrl={baseUrl} onDone={offerDone} />}
      </div>
    </div>
  );
}
