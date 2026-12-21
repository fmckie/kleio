// "Forget host…" and its confirm, in Settings → Connection's Host card and
// the ⌘⇧K pane (RemoteHostModal.tsx), so both ask the same way. Forgetting
// asks the host to remove this device first (`kleio_forget`), then forgets
// the pairing here whatever the host said, and a toast says what that was.
// Here, it takes effect on the next launch. A host on this same Mac has
// nothing left to show once it's forgotten, so the app reopens by itself, at
// the choice of where Kleio lives.

import { relaunch } from "@tauri-apps/plugin-process";
import { useCallback, useId, useState } from "react";
import { isPhone } from "../platform";
import { toast, type ToastTone } from "../toast";
import { isThisMac } from "./host-name";
import { explainError, kleio, type Forgot, type HostRecord } from "./useKleioRemote";

/** This device, in the words shown. */
function device(): string {
  return isPhone() ? "iPhone" : "Mac";
}

export function ForgetHint({ onThisMac }: { onThisMac: boolean }): React.ReactElement {
  const restart = onThisMac
    ? "Kleio normally reopens unless there’s a warning."
    : isPhone()
      ? "Close and reopen Kleio to finish."
      : "Restart Kleio to finish.";
  return (
    <div className="conn-forget-copy">
      <strong>You may not be able to reconnect.</strong>
      <p>First check that another admin or the host owner can help you pair again.</p>
      <p>
        Kleio clears this {device()}’s pairing even offline. Your host keeps running. Chats, files
        and other pairings stay in place. {restart}
      </p>
      <details className="conn-forget-more">
        <summary>What if the host is offline?</summary>
        <p>
          Kleio asks the host to remove this {device()}. If it doesn’t respond, ask an admin to
          check Devices for the old pairing.
        </p>
      </details>
    </div>
  );
}

// A sticky warning stays visible if the old pairing may still need attention.
export function forgotWords(
  forgot: Forgot,
  onThisMac = false,
): { message: string; tone: ToastTone; sticky: boolean } | null {
  const d = device();
  switch (forgot.onHost) {
    case "removed":
      return {
        message: onThisMac ? "Forgot Kleio's host on this Mac." : `The host removed this ${d}.`,
        tone: "success",
        sticky: false,
      };
    case "refused":
      return {
        message: `Forgot the host here. The host turned this ${d}'s token away (HTTP 401), so it may have been revoked already. If the host still lists this ${d}, an admin can revoke it.`,
        tone: "warning",
        sticky: true,
      };
    case "notRemoved":
      return {
        message: `Forgot the host here only: ${forgot.reason}. The host lists this ${d} until an admin revokes it.`,
        tone: "warning",
        sticky: true,
      };
    case "notPaired":
      return null;
  }
}

/**
 * The forgetting itself, for every place that offers it: asks the host to
 * remove this device, forgets the pairing here whatever it said, says in a
 * toast what that was, then `onForgot`. Throws when it couldn't forget here.
 */
export async function forgetHost(paired: HostRecord, onForgot: () => Promise<void>): Promise<void> {
  const onThisMac = isThisMac(paired.host);
  const words = forgotWords(await kleio.forget(paired), onThisMac);
  if (words?.sticky) toast(words.message, words.tone, 0);
  else if (words) toast(words.message, words.tone);
  await onForgot();
  // Unless there's a warning to read first. If it can't reopen, the page offers Restart now.
  if (onThisMac && !words?.sticky) await relaunch().catch(() => {});
}

/**
 * Forget host…, then Keep or Forget host. `compact`: a settings card's small
 * buttons, else a modal's.
 */
export function ForgetHost({
  compact = false,
  paired,
  onForgot,
}: {
  compact?: boolean;
  paired: HostRecord;
  onForgot: () => Promise<void>;
}): React.ReactElement {
  const hintId = useId();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const forget = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await forgetHost(paired, onForgot);
    } catch (e) {
      setError(explainError(e));
    } finally {
      setBusy(false);
    }
  }, [paired, onForgot]);

  const quiet = compact ? "btn btn-ghost btn-sm" : "btn";
  const strong = compact ? "btn btn-primary btn-sm" : "btn btn-primary";
  return (
    <>
      {error && (
        <p className={compact ? "conn-bad" : "modal-error"} role="alert">
          {error}
        </p>
      )}
      <div className={compact ? "conn-row conn-forget" : "modal-actions conn-forget"}>
        {confirm ? (
          <>
            <div id={hintId} className="conn-forget-hint">
              <ForgetHint onThisMac={isThisMac(paired.host)} />
            </div>
            <button
              type="button"
              aria-describedby={hintId}
              className={quiet}
              autoFocus
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              Keep
            </button>
            <button
              type="button"
              aria-describedby={hintId}
              className={strong}
              disabled={busy}
              onClick={() => void forget()}
            >
              {busy ? "Forgetting…" : "Forget host"}
            </button>
          </>
        ) : (
          <button type="button" className={quiet} onClick={() => setConfirm(true)}>
            Forget host…
          </button>
        )}
      </div>
    </>
  );
}
