// "Forget host…" and its confirm, in Settings → Connection's Host card and
// the ⌘⇧K pane (RemoteHostModal.tsx), so both ask the same way. Forgetting
// asks the host to remove this device first (`kleio_forget`), then forgets
// the pairing here whatever the host said, and a toast says what that was.
// Here, it takes effect on the next launch. A host on this same Mac has
// nothing left to show once it's forgotten, so the app reopens by itself, at
// the choice of where Kleio lives.

import { relaunch } from "@tauri-apps/plugin-process";
import { useCallback, useState } from "react";
import { isPhone } from "../platform";
import { toast, type ToastTone } from "../toast";
import { isThisMac } from "./host-name";
import { explainError, kleio, type Forgot, type HostRecord } from "./useKleioRemote";

/** This device, in the words shown. */
function device(): string {
  return isPhone() ? "iPhone" : "Mac";
}

/** What forgetting does, said on the confirm step. `onThisMac`: the host is on this same Mac. */
export function forgetHint(onThisMac = false): string {
  if (onThisMac)
    return "Kleio forgets its host on this Mac, then reopens so you can choose where it lives. The host stays on this Mac, with everything on it.";
  const d = device();
  const asks = `Kleio asks the host to remove this ${d}, then forgets the host here.`;
  const unreached = `If the host can't be reached, it's forgotten here only, and the host lists this ${d} until an admin revokes it.`;
  return isPhone()
    ? `${asks} ${unreached}`
    : `${asks} Sessions go back to running on this Mac after a restart. ${unreached}`;
}

/** What Forget host says once it's done, from what the host said. `sticky`:
 *  it stays until dismissed, as the host still lists this device. */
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
      <div className={compact ? "conn-row conn-forget" : "modal-actions"}>
        {confirm ? (
          <>
            <span className={compact ? "conn-forget-hint" : "modal-hint kleio-inline-hint"}>
              {forgetHint(isThisMac(paired.host))}
            </span>
            <button
              type="button"
              className={quiet}
              autoFocus
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              Keep
            </button>
            <button type="button" className={strong} disabled={busy} onClick={() => void forget()}>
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
