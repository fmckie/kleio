import { useEffect, useId, useState } from "react";
import { isPhone } from "../platform";
import { SettingsCard } from "../settings-section";
import { atStart, shortHost } from "./host-name";
import { rememberedHostKind } from "./hostReach";
import { getHostInfo, KleioApiError, notificationSettings, setQuoteText } from "./kleioApi";
import { explainError, type ActiveRemote } from "./useKleioRemote";

type Device = "Mac" | "iPhone";

/** What the host's notifications are, for `device`'s own words. */
function notificationsName(device: Device): string {
  return device === "iPhone"
    ? "Notifications and Live Activities"
    : "iPhone notifications and Live Activities";
}

/**
 * What isn't end-to-end encrypted: the host's notifications and Live
 * Activities go through Apple, with the start of a reply, question or error
 * unless the host quotes nothing (`quoteText` false). Unknown is taken as
 * quoting, as hosts did before the setting.
 */
export function notificationsLine(device: Device, quoteText: boolean | null): string {
  const what = notificationsName(device);
  return quoteText === false
    ? `${what} aren't end-to-end encrypted: Apple delivers them, but they quote nothing that was said.`
    : `${what} aren't end-to-end encrypted: Apple delivers them, with the start of a reply, question or error.`;
}

/** The host's notifications setting, as the page holds it. */
type Notices =
  | { state: "loading" }
  | { state: "ok"; quoteText: boolean }
  /** `old`: a host from before the setting. */
  | { state: "error"; old: boolean; message: string };

const QUOTE_ON =
  "They quote the start of a reply, question or error, and some questions can be answered from the lock screen.";
const QUOTE_OFF =
  "They say what happened, such as Finished or Needs your answer, but quote nothing. Questions are answered in Kleio.";

export function useNotifications(pairedId?: string) {
  const [notices, setNotices] = useState<Notices>({ state: "loading" });
  const [noticeAttempt, setNoticeAttempt] = useState(0);
  useEffect(() => {
    if (!pairedId) return;
    let live = true;
    notificationSettings().then(
      (s) => {
        if (live) setNotices({ state: "ok", quoteText: s.quoteText });
      },
      (e: unknown) => {
        if (!live) return;
        // A host from before the setting turns the route away.
        const old = e instanceof KleioApiError && (e.status === 404 || e.status === 403);
        setNotices({ state: "error", old, message: explainError(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [pairedId, noticeAttempt]);
  function retry(): void {
    setNotices({ state: "loading" });
    setNoticeAttempt((n) => n + 1);
  }
  return { notices, retry, setNotices };
}

export function HostNotifications({ active }: { active: ActiveRemote }): React.ReactElement {
  const { notices, retry, setNotices } = useNotifications(active.deviceId);
  const { admin } = active;
  const device = isPhone() ? "iPhone" : "Mac";
  const hostLabel = shortHost(active.host);
  const [laptop, setLaptop] = useState(false);
  useEffect(() => {
    let live = true;
    getHostInfo().then(
      (info) => {
        if (live) setLaptop(info.kind.laptop);
      },
      () => {
        if (live) setLaptop(rememberedHostKind()?.laptop === true);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const descId = useId();

  async function choose(quoteText: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const saved = await setQuoteText(quoteText);
      setNotices({ state: "ok", quoteText: saved.quoteText });
    } catch (e) {
      setError(explainError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      title="Notifications"
      description={`${notificationsName(device)} come through Apple, so they aren't end-to-end encrypted like your chats.`}
    >
      {notices.state === "error" ? (
        <div className="conn-row">
          <p className="settings-desc" role="alert">
            {notices.old
              ? `Kleio on ${hostLabel} can't leave text out of notifications yet. Update it to choose.`
              : notices.message}
          </p>
          {!notices.old && (
            <button className="btn btn-ghost" onClick={retry}>
              Retry
            </button>
          )}
        </div>
      ) : (
        <div className="kleio-setting">
          <span className="kleio-setting-text">
            <span className="kleio-setting-name">Quote what was said</span>
            <span className="kleio-setting-desc" id={descId}>
              {notices.state === "loading" ? "Checking…" : notices.quoteText ? QUOTE_ON : QUOTE_OFF}
            </span>
          </span>
          <label className="cl-switch kleio-switch">
            <input
              type="checkbox"
              aria-label="Quote what was said"
              aria-describedby={descId}
              checked={notices.state === "ok" && notices.quoteText}
              disabled={!admin || busy || notices.state !== "ok"}
              onChange={(e) => void choose(e.target.checked)}
            />
            <span />
          </label>
        </div>
      )}
      {laptop && (
        <p className="settings-desc">{`${atStart(hostLabel)} sends them, so none come while it's asleep.`}</p>
      )}
      {!admin && notices.state === "ok" && (
        <p className="settings-desc">Only an admin device can change this.</p>
      )}
      {error && (
        <p className="conn-bad" role="alert">
          {error}
        </p>
      )}
    </SettingsCard>
  );
}
