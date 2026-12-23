// Kleio link pairing (Rust: kleio/link.rs, macOS and iOS), shared by the pairing form
// (RemoteHostModal) and the Link card on the Connection page: scanning the
// pairing QR code on the iPhone, pasted pairing text on the Mac (and in the
// iPhone's debug builds), and a link ticket's confirm step, which pairs over
// the Kleio link and shows each step as it begins.
//
// What pairing says when it fails is the pairing messages table's
// (packages/kleio-link/tests/fixtures/pairing-messages.json): the link's own
// words for most cases, this device being offline here, and a ticket that
// isn't one in readTicket. LinkPairing.test.tsx checks no two are the same.

import { Modal } from "../Modal";
import { QrCodeIcon, ShieldCheckIcon, WarningIcon, XIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isPhone } from "../platform";
import {
  kleioLink,
  pairingNetworkFailure,
  type LinkStatus,
  type PairStage,
  type TicketCheck,
} from "./kleioLink";
import { cancelScan, usePairingScan } from "./qrScan";
import { explainError } from "./useKleioRemote";

/**
 * The iPhone: Scan QR code, for the ticket `kleio-host pair` shows. The
 * scanned text goes to `onTicket`, as a pasted ticket does. A failed or
 * denied scan says why here, and the rest of the form stays as it was.
 */
export function TicketScan({
  busy,
  onTicket,
}: {
  busy: boolean;
  onTicket: (text: string) => void;
}): React.ReactElement {
  const { scanning, error, start } = usePairingScan(onTicket);
  return (
    <div className="kleio-ticket-scan">
      <button
        type="button"
        className="btn kleio-scan-btn"
        disabled={busy || scanning}
        onClick={() => void start()}
      >
        <QrCodeIcon size={18} aria-hidden="true" />
        {scanning ? "Scanning…" : "Scan QR code"}
      </button>
      {error && (
        <p className="modal-error" role="alert">
          {error}
        </p>
      )}
      {scanning && <ScanOverlay />}
    </div>
  );
}

/**
 * Over the camera while a scan runs: the page goes see-through so the
 * camera shows, with a frame to aim at and a way out.
 */
function ScanOverlay(): React.ReactElement {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("kleio-scanning");
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") cancelScan();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      root.classList.remove("kleio-scanning");
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return createPortal(
    <div className="kleio-scan-overlay" role="dialog" aria-modal="true" aria-label="Scan QR code">
      <p className="kleio-scan-title">Point the camera at the pairing QR code.</p>
      <div className="kleio-scan-frame" aria-hidden="true" />
      <button
        ref={cancelRef}
        type="button"
        className="btn kleio-scan-cancel"
        onClick={() => cancelScan()}
      >
        <XIcon size={16} aria-hidden="true" />
        Cancel
      </button>
    </div>,
    document.body,
  );
}

/** What each of pairing's three steps shows while it runs (PairStage::text in pair.rs). */
export const PAIR_STAGE_TEXT: Record<Extract<PairStage, string>, string> = {
  relay: "Reaching the relay…",
  host: "Finding your host…",
  pairing: "Pairing…",
};

/** What pairing shows on `stage`, on this device: one of its steps, or the wait for an Allow. */
export function pairStageText(stage: PairStage, device: "iPhone" | "Mac"): string {
  return typeof stage === "string"
    ? PAIR_STAGE_TEXT[stage]
    : `Waiting for your host to allow this ${device}…`;
}

/** What pairing says on a device with no network at all. */
export function pairingOffline(device: "iPhone" | "Mac"): string {
  return `This ${device} is offline. Connect it to the internet, then try again.`;
}

/**
 * Whether the pairing form takes pasted pairing text: always on the Mac,
 * which has no camera to scan with, and in the iPhone's debug builds, as the
 * simulator has none either.
 */
export function takesPairingText(link: LinkStatus): boolean {
  return !isPhone() || link.debugBuild;
}

/**
 * Paste pairing text: the ticket that `kleio-host pair`, and an admin's Pair a
 * device (PairingOffer.tsx), give as text beside its QR code. Where
 * `takesPairingText` says.
 */
export function TicketPaste({
  primary = false,
  actions,
  onBack,
  busy,
  onTicket,
}: {
  busy: boolean;
  onTicket: (text: string) => void;
  primary?: boolean;
  actions?: React.ReactNode;
  onBack?: () => void;
}): React.ReactElement {
  const [text, setText] = useState("");
  // On the iPhone, only a debug build has it.
  const phone = isPhone();
  return (
    <div className="kleio-ticket-paste">
      <label className="modal-label" htmlFor="kleio-ticket">
        Paste pairing text
        {phone && <span className="kleio-tag">debug build</span>}
      </label>
      <textarea
        id="kleio-ticket"
        className="modal-input kleio-ticket"
        rows={3}
        data-modal-initial-focus={primary ? "" : undefined}
        placeholder={
          primary ? "Paste the text from the other Mac here" : '{"v":5,"type":"kleio-pair",…}'
        }
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        disabled={busy}
      />
      {actions}
      <div className={onBack ? "modal-actions" : "modal-row"}>
        {onBack ? (
          <button type="button" className="btn" disabled={busy} onClick={onBack}>
            Back
          </button>
        ) : (
          <span className="modal-hint kleio-inline-hint">
            {primary ? (
              "Approve only if the device codes match."
            ) : phone ? (
              <>
                The pairing text <code>kleio-host pair</code> prints, in place of scanning its QR
                code.
              </>
            ) : (
              <>
                Copy it from Pair a device, in Settings → Devices on your admin device, or from what{" "}
                <code>kleio-host pair</code> prints on your host. It pairs over Kleio&apos;s link,
                with no Tailscale needed.
              </>
            )}
          </span>
        )}
        <button
          type="button"
          className={primary ? "btn btn-primary" : "btn btn-sm"}
          disabled={busy || text.trim() === ""}
          onClick={() => onTicket(text)}
        >
          Use pairing text
        </button>
      </div>
    </div>
  );
}

/**
 * A link ticket's confirm step: the host it names, then Pair over the link,
 * which shows each step as it begins and says why if it fails. Then it waits
 * for an admin's Allow on the host, showing this device's code, which the
 * admin is asked about too; Cancel stops the wait and goes back. A device
 * with no network at all doesn't dial. `onPaired` gets the link's status
 * after pairing (`null` if it couldn't be read): `active` says the pairing
 * switched on in place.
 */
export function LinkConfirm({
  ticket,
  check,
  label,
  onLabel,
  onBack,
  onPaired,
  onDismiss,
}: {
  onDismiss?: () => void;
  ticket: string;
  check: TicketCheck;
  label: string;
  onLabel: (label: string) => void;
  onBack: () => void;
  onPaired: (now: LinkStatus | null) => Promise<void> | void;
}): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<PairStage>("relay");
  const [error, setError] = useState<string | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Cancel was pressed on the wait, so the pairing's failure is no failure.
  const cancelled = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const device = isPhone() ? "iPhone" : "Mac";
  // This device's code while it waits for an admin's Allow.
  const waitingCode = busy && typeof stage === "object" ? stage.waiting.deviceCode : null;

  // The step replaces the focused button: focus the safe choice.
  useEffect(() => {
    backRef.current?.focus();
  }, []);
  // The wait replaces Pair, which had focus: focus its way out.
  useEffect(() => {
    if (waitingCode !== null) cancelRef.current?.focus();
  }, [waitingCode]);

  const pair = useCallback(async () => {
    setError(null);
    cancelled.current = false;
    setBusy(true);
    setStage("relay");
    let paired = false;
    try {
      // Pairs and switches the pairing on, as pair + activatePairing do.
      await kleioLink.pair(ticket, label, setStage);
      paired = true;
      await onPaired(await kleioLink.status().catch(() => null));
    } catch (e) {
      if (!paired && cancelled.current) {
        // Cancel on the wait: nothing went wrong. The host keeps this QR code
        // for the device that waited, so trying it again here would be turned
        // away: back, for a new one.
        onBack();
        return;
      }
      // Offline only if the link couldn't get through too: navigator.onLine can be stuck false.
      setError(
        !navigator.onLine && pairingNetworkFailure(e) ? pairingOffline(device) : explainError(e),
      );
    } finally {
      setBusy(false);
      setCancelling(false);
    }
  }, [ticket, label, onPaired, onBack, device]);

  const cancel = (): void => {
    cancelled.current = true;
    setCancelling(true);
    kleioLink.cancelPair().catch((e: unknown) => {
      // Still waiting: say why it couldn't stop.
      cancelled.current = false;
      setCancelling(false);
      setError(onDismiss ? "Couldn’t cancel the request. Try again." : explainError(e));
    });
  };
  const spoken = !busy
    ? ""
    : waitingCode === null
      ? pairStageText(stage, device)
      : `${pairStageText(stage, device)} Device code ${waitingCode}.`;

  if (onDismiss && !busy && error) {
    return (
      <Modal
        key="pairing-problem"
        className="fr-sheet"
        title={
          <>
            <WarningIcon aria-hidden="true" />
            Request a new code
          </>
        }
        onClose={onBack}
      >
        <p role="alert">{pairingProblem(error)}</p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onDismiss}>
            Back
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-modal-initial-focus
            onClick={onBack}
          >
            Try again
          </button>
        </div>
      </Modal>
    );
  }
  const confirming = !onDismiss || waitingCode === null;
  const form = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (onDismiss && busy) return;
        void pair();
      }}
    >
      {confirming && (
        <>
          <p className="modal-hint">
            {onDismiss
              ? "Check that the Mac name and pair code below match what you see on the other Mac."
              : "Pair over the Kleio link with this host? Check the pair code matches the one shown with the QR code or pairing text."}
          </p>
          <p className="modal-hint">
            Use only your own host. It stores chats, runs commands and can use its GitHub account.
            Chat and remote coding require admin access on a 2.4 host. The relay can see IP
            addresses and connection times, not messages.
          </p>
          <dl className="kleio-facts">
            <dt>Host</dt>
            <dd>{check.name}</dd>
            <dt>Host key</dt>
            <dd>
              <code>{check.keyPrefix}…</code>
            </dd>
            <dt>Relay</dt>
            <dd>
              <code>{check.relayHost}</code>
            </dd>
            <dt>Pair code</dt>
            <dd>
              <code className="kleio-code">{check.code}</code>
            </dd>
          </dl>
          <label className="modal-label" htmlFor="kleio-link-label">
            This device&apos;s name
          </label>
          <input
            id="kleio-link-label"
            className="modal-input"
            placeholder={isPhone() ? "iPhone" : "Laptop"}
            value={label}
            onChange={(e) => onLabel(e.target.value)}
            maxLength={64}
            disabled={busy}
          />
          {onDismiss && (
            <p className="fr-caption">
              If the codes don’t match, go back. Don’t request a connection.
            </p>
          )}
        </>
      )}
      {waitingCode !== null && (
        <div className="kleio-pair-wait">
          <p>{pairStageText(stage, device)}</p>
          <p className="conn-pair-codeline">
            <span className="conn-pair-label">Device code</span>{" "}
            <code className="conn-pair-code">{waitingCode}</code>
          </p>
          <p className="modal-hint">
            {onDismiss
              ? "On the other Mac, choose Allow only if it shows this device code."
              : "Allow it on your host only if your host shows the same code."}
          </p>
        </div>
      )}
      {error && (
        <p className="modal-error" role="alert">
          {error}
        </p>
      )}
      {/* There before it speaks, so a screen reader hears each step. */}
      <p className="sr-only" role="status">
        {spoken}
      </p>
      <div className="modal-actions">
        {waitingCode !== null ? (
          <button
            ref={cancelRef}
            type="button"
            className="btn"
            disabled={cancelling}
            onClick={cancel}
          >
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        ) : (
          <>
            <button ref={backRef} type="button" className="btn" disabled={busy} onClick={onBack}>
              Back
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? pairStageText(stage, device) : onDismiss ? "Request connection" : "Pair"}
            </button>
          </>
        )}
      </div>
    </form>
  );
  if (!onDismiss) return form;
  return (
    <Modal
      className="fr-sheet"
      title={
        <>
          <ShieldCheckIcon aria-hidden="true" />
          {confirming ? "Check the other Mac" : `Approve on ${check.name}`}
        </>
      }
      onClose={() => {
        if (!busy) onDismiss();
        else if (waitingCode !== null && !cancelling) cancel();
      }}
    >
      {form}
    </Modal>
  );
}

// Pairing failures cross the native boundary as text, which may contain pasted input.
export function pairingProblem(message: string, manual = false): string {
  const fresh = manual
    ? "Get a new pair code on the host."
    : "Copy new pairing text from the other Mac.";
  if (/didn't allow|denied|declined/i.test(message))
    return `The other Mac declined this request. ${fresh}`;
  if (/nobody allowed|expired|timed? out/i.test(message))
    return `The pairing request expired. ${fresh}`;
  if (/already used|already waiting|newer QR|another device|isn't waiting/i.test(message))
    return `This code is no longer available. ${fresh}`;
  if (/out of date|update Kleio|test build/i.test(message))
    return `Update Kleio on the other Mac. ${fresh}`;
  if (/invalid|not recognised|doesn't match|wrong|isn't a Kleio/i.test(message))
    return `The code wasn’t recognised. ${fresh}`;
  if (/offline|reach|relay|network|connect/i.test(message))
    return "Check that both Macs are online and the host is awake. Then try again.";
  return manual
    ? "Couldn’t pair. Check the host address and pair code, then try again."
    : `Couldn’t pair with the other Mac. ${fresh}`;
}
