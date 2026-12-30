import { useCallback, useEffect, useRef, useState } from "react";
import { providerLogo } from "./provider-logos";
import { theme } from "./theme";
import { Modal } from "./Modal";
import { Badge } from "./Badge";
import {
  openUrl,
  listModels,
  authApiKey,
  authOAuthStart,
  authOAuthCode,
  authOAuthCancel,
  authLogout,
  authRecheckRefusedKey,
  authRemoveRefusedKey,
  authStatusWithError,
  subscribe,
  type AuthProvider,
  type AuthMethod,
  type SidecarEvent,
} from "./agent";
import { THIS_MAC } from "./kleio/host-name";
import { keyNotChecked } from "./provider-state";
import {
  accountName,
  codePrompt as codePromptWords,
  endedWords,
  isSessionLost,
  isSignInEndReason,
  requestFailedWords,
  restartedWords,
  sessionLostWords,
  startingWords,
  statusWords,
  type CodePrompt,
} from "./sign-in-words";
import { onSessionRenewed } from "./session-renewal";

/** How often a waiting sign-in asks the host whether it still has it. */
const SIGN_IN_WATCH_MS = 5_000;
/** How long a sign-in the host no longer lists gets for its own ending to arrive. */
const SIGN_IN_GONE_GRACE_MS = 1_500;

function defaultVariantKey(provider: AuthProvider): string | undefined {
  return provider.apiKeyVariants?.[0]?.key;
}

/**
 * The page where this provider's key is made, for the kind of key chosen.
 * Only ever an https address: it is opened in the browser as it is.
 */
function keyPageUrl(provider: AuthProvider, variantKey: string | undefined): string | undefined {
  const url =
    provider.apiKeyVariants?.find((v) => v.key === variantKey)?.apiKeyUrl ?? provider.apiKeyUrl;
  return url?.startsWith("https://") ? url : undefined;
}

/** "3 December": the day a key was refused. Empty when the host didn't say. */
function refusedDay(epochMs: number | undefined): string {
  if (!epochMs) return "";
  return new Date(epochMs).toLocaleDateString(undefined, { day: "numeric", month: "long" });
}

/** Why a request about a set-aside key never got an answer from the host. */
function keyRequestFailedWords(error: unknown, hostLabel: string): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, "");
  if (/not ready|still connecting/i.test(text)) {
    return `Kleio is still connecting to ${hostLabel}. Try again in a moment.`;
  }
  return text || `Kleio couldn't reach ${hostLabel}. Try again.`;
}

/** "in 3h" / "in 12m" — how long OAuth stays sidelined, not an absolute stamp. */
function untilLabel(epochMs: number): string {
  const mins = Math.max(1, Math.round((epochMs - Date.now()) / 60_000));
  if (mins < 60) return `${mins}m`;
  return `${Math.round(mins / 60)}h`;
}

function setupAuthError(error: string, key: boolean): string {
  // Kleio's own words about an Anthropic key already say what to do.
  if (error.includes("Claude Console")) return error;
  if (/admin|permission|not allowed/i.test(error))
    return "Check that you have permission to manage accounts on this host.";
  if (/network|offline|reach|fetch|connection refused/i.test(error))
    return "Couldn’t reach the provider. Check your connection and try again.";
  if (/credit|balance|billing|quota/i.test(error))
    return "Check your provider’s billing and available credit, then try again.";
  if (key)
    return /refused|invalid|incorrect|unauthorized|rejected|401/i.test(error)
      ? "The provider didn’t accept this key. Check the whole key and provider account, then try again."
      : "Couldn’t connect with this key. Check the key and host connection, then try again.";
  if (/plan|subscription|eligib|licen[cs]e/i.test(error))
    return "Check that your account has an eligible plan, or choose another provider.";
  if (/time[d ]?out|expired|ran out of time/i.test(error))
    return "The sign-in request expired. Try again to open a new one in your browser.";
  if (/different sign-in|another window|refused in the browser|wasn't the address/.test(error))
    return "Check that you’re completing the latest sign-in request. Try again.";
  if (/reconnect|restarted|connecting/i.test(error))
    return "Kleio is reconnecting to the host. Try again in a moment.";
  if (/confirm a chat model/i.test(error))
    return "Couldn’t confirm a chat model. Check account access or choose another provider.";
  return "Couldn’t finish signing in. Try again or choose another provider.";
}

interface Props {
  firstRun?: boolean;
  provider: AuthProvider;
  onClose: () => void;
  /** Called after a successful connect/disconnect so the list can refresh. */
  onChanged: () => void;
  /** Hugging Face only: opens the search-and-pull modal for local models. */
  onOpenHfPull?: () => void;
  /** The host the sign-in runs on, as people know it ("this Mac", "mac-mini"). */
  hostLabel?: string;
  /** Open on this method instead of the comparison, for a provider with two. */
  initialMethod?: AuthMethod;
}

/**
 * Per-provider login modal. Adapts to the provider's supported methods: a
 * method picker when both OAuth and API key are available, an API-key input,
 * or the interactive OAuth flow (opens the browser, collects a pasted code when
 * the provider needs one). Mirrors `ggcoder login`.
 */
export function ProviderLoginModal({
  firstRun = false,
  provider,
  onClose,
  onChanged,
  onOpenHfPull,
  hostLabel = "your host",
  initialMethod,
}: Props): React.ReactElement {
  const single = provider.methods.length === 1 ? provider.methods[0] : null;
  const [method, setMethod] = useState<AuthMethod | null>(
    single ?? (initialMethod && provider.methods.includes(initialMethod) ? initialMethod : null),
  );
  const [apiKey, setApiKey] = useState("");
  const [variantKey, setVariantKey] = useState<string | undefined>(
    // A refused key is replaced by one of the same kind unless the user picks another.
    () => provider.keyRefusedVariant ?? defaultVariantKey(provider),
  );
  const keyField = useRef<HTMLInputElement>(null);
  // Which of the refused key's actions is running, for its button's words.
  const [fixing, setFixing] = useState<"recheck" | "remove" | null>(null);
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [codePrompt, setCodePrompt] = useState<CodePrompt | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The host restarted and forgot this window: Try again can't work until the
  // app has started the window's session again (session-renewal.ts).
  const [reconnecting, setReconnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  // A sign-in the host is running for this window. A ref as well as state: the
  // cleanup that cancels it runs after the last render, and must see the truth.
  const [waiting, setWaiting] = useState(false);
  const waitingRef = useRef(false);
  const onThisMac = hostLabel === THIS_MAC;
  const direct = initialMethod === "oauth" && method === "oauth";
  const [browserUrl, setBrowserUrl] = useState("");
  const autoRequested = useRef(false);
  const finished = useCallback(async () => {
    if (direct) {
      if (!waitingRef.current) return;
      setStatus("Checking account and available models…");
      const [account, models] = await Promise.all([authStatusWithError(), listModels()]);
      if (!waitingRef.current) return;
      const connected = account.providers.some(
        (p) => p.value === provider.value && p.connected && p.connectedMethods?.includes("oauth"),
      );
      if (
        account.error ||
        !connected ||
        !models?.some((m) => m.provider === provider.value && !m.billing?.paid)
      ) {
        waitingRef.current = false;
        setWaiting(false);
        setBusy(false);
        setStatus(null);
        setNeedCode(false);
        setBrowserUrl("");
        setError(
          `Couldn't confirm a chat model for ${accountName(provider)}. Check account access or try another provider.`,
        );
        return;
      }
    }
    waitingRef.current = false;
    setWaiting(false);
    setBusy(false);
    onChanged();
    onClose();
  }, [direct, provider, onChanged, onClose]);

  const setSignInWaiting = useCallback((value: boolean): void => {
    waitingRef.current = value;
    setWaiting(value);
  }, []);

  // The window's session is back: a new sign-in can start.
  useEffect(() => {
    if (!reconnecting) return;
    return onSessionRenewed(() => {
      setReconnecting(false);
      setError(restartedWords(hostLabel));
    });
  }, [reconnecting, hostLabel]);

  /** The sign-in is over without connecting: back to where Continue can be pressed. */
  const endSignIn = useCallback(
    (why: string | null): void => {
      setSignInWaiting(false);
      setBusy(false);
      setNeedCode(false);
      setStatus(null);
      setBrowserUrl("");
      setError(why);
    },
    [setSignInWaiting],
  );

  // Listen for OAuth progress events while this modal is open.
  useEffect(() => {
    const unsub = subscribe((e: SidecarEvent) => {
      const d = e.data as Record<string, unknown>;
      // Hosts that name the provider let a stale sign-in's event be told apart.
      const forOther = d.provider !== undefined && d.provider !== provider.value;
      switch (e.type) {
        case "auth_url":
          if (forOther || !waitingRef.current) break;
          setStatus(startingWords(provider));
          if (typeof d.url === "string" && d.url.startsWith("https://")) {
            setBrowserUrl(d.url);
            void openUrl(d.url);
          } else {
            setStatus("Couldn't open the sign-in page. Cancel and try again.");
          }
          break;
        case "auth_status":
          if (forOther || !waitingRef.current) break;
          setStatus(statusWords(provider, String(d.message ?? "")));
          break;
        case "auth_need_code":
          if (forOther || !waitingRef.current) break;
          setNeedCode(true);
          setCodePrompt(codePromptWords(provider, String(d.message ?? ""), onThisMac));
          setStatus(null);
          break;
        case "auth_done":
          if (d.provider === provider.value) {
            void finished();
          }
          break;
        case "auth_error":
          if (d.provider === provider.value) {
            const reason = isSignInEndReason(d.reason) ? d.reason : "failed";
            if (firstRun && direct && !waitingRef.current) break;
            endSignIn(endedWords(reason, String(d.message ?? "")));
            if (firstRun && direct && reason === "cancelled") onClose();
          }
          break;
      }
    });
    return () => unsub();
  }, [provider, onThisMac, endSignIn, finished, firstRun, direct, onClose]);

  // Cancel, the ×, Escape, the backdrop and leaving the page all end here: a
  // sign-in nobody is watching must not hold the host's sign-in (or OpenAI's
  // port) against the next one.
  useEffect(() => {
    const providerId = provider.value;
    return () => {
      if (!waitingRef.current) return;
      waitingRef.current = false;
      void authOAuthCancel(providerId);
    };
  }, [provider.value]);

  // The host keeps a sign-in in memory only, so a host that restarts forgets
  // it and never says so. While waiting, ask now and then, and when the window
  // is looked at again.
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let grace: number | undefined;
    const check = async (): Promise<void> => {
      const result = await authStatusWithError();
      // No answer (the host may be mid-restart) or an older host: keep waiting.
      if (stopped || !waitingRef.current) return;
      if (result.error && isSessionLost(result.error)) {
        setReconnecting(true);
        endSignIn(sessionLostWords(hostLabel));
        return;
      }
      if (result.error || result.signIn === undefined) return;
      if (result.signIn === provider.value) return;
      if (
        result.providers.find((p) => p.value === provider.value)?.connectedMethods.includes("oauth")
      ) {
        // It finished and the news was lost on the way.
        void finished();
        return;
      }
      // Its own ending (a timeout, another window) may be a moment behind.
      if (grace !== undefined) return;
      grace = window.setTimeout(() => {
        if (!stopped && waitingRef.current) endSignIn(restartedWords(hostLabel));
      }, SIGN_IN_GONE_GRACE_MS);
    };
    const timer = window.setInterval(() => void check(), SIGN_IN_WATCH_MS);
    const onFocus = (): void => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      if (grace !== undefined) window.clearTimeout(grace);
      window.removeEventListener("focus", onFocus);
    };
  }, [waiting, provider.value, hostLabel, endSignIn, finished]);

  async function submitApiKey(): Promise<void> {
    if (!apiKey.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await authApiKey(provider.value, apiKey.trim(), variantKey);
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  // The provider refused the key mid-chat and the host set it aside. Ask again:
  // only a yes puts it back in use.
  async function recheckKey(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setFixing("recheck");
    setError(null);
    const name = provider.apiKeyLabel ?? provider.label;
    try {
      const result = await authRecheckRefusedKey(provider.value, provider.keyRefusedVariant);
      if (result === "accepted") {
        onChanged();
        onClose();
        return;
      }
      if (result === "missing") onChanged();
      setError(
        result === "refused"
          ? `${name} still refuses this key. Replace it, or remove it.`
          : result === "no_check"
            ? `${name} has no way to check a key without using it. Replace it, or remove it.`
            : result === "missing"
              ? "That key is no longer on file."
              : `Couldn't reach ${name} to check the key. Try again in a moment.`,
      );
    } catch (e) {
      setError(keyRequestFailedWords(e, hostLabel));
    }
    setBusy(false);
    setFixing(null);
  }

  async function removeKey(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setFixing("remove");
    setError(null);
    try {
      await authRemoveRefusedKey(provider.value, provider.keyRefusedVariant);
      onChanged();
      onClose();
    } catch (e) {
      setError(keyRequestFailedWords(e, hostLabel));
      setBusy(false);
      setFixing(null);
    }
  }

  function replaceKey(): void {
    setError(null);
    setMethod("apikey");
    // The field may only exist after this render.
    window.setTimeout(() => keyField.current?.focus(), 0);
  }

  const startOAuth = useCallback(async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCode("");
    setBrowserUrl("");
    setStatus(startingWords(provider));
    // Before the request: the host's first events can beat its answer back.
    setSignInWaiting(true);
    try {
      await authOAuthStart(provider.value);
    } catch (e) {
      if (isSessionLost(e)) setReconnecting(true);
      endSignIn(requestFailedWords(e, hostLabel));
    }
  }, [busy, provider, hostLabel, endSignIn, setSignInWaiting]);

  useEffect(() => {
    if (!direct || autoRequested.current) return;
    // Defer until subscriptions are attached and Strict Mode's trial mount has ended.
    const timer = window.setTimeout(() => {
      autoRequested.current = true;
      void startOAuth();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [direct, startOAuth]);

  async function submitCode(): Promise<void> {
    if (!code.trim()) return;
    setStatus("Checking…");
    setNeedCode(false);
    try {
      await authOAuthCode(code.trim());
    } catch (e) {
      endSignIn(requestFailedWords(e, hostLabel));
    }
  }

  /** Close the window, stopping a sign-in that is still waiting. */
  function close(): void {
    if (waitingRef.current) {
      waitingRef.current = false;
      void authOAuthCancel(provider.value);
    }
    onClose();
  }

  // `method` omitted disconnects the provider entirely; passing one drops just
  // that credential, so a spent API key can go without signing out of the
  // subscription (and vice versa).
  async function disconnect(scope?: AuthMethod): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      await authLogout(provider.value, scope);
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const apiKeyLabel = provider.apiKeyLabel ?? provider.label;
  const connectedMethods = provider.connectedMethods ?? [];
  const guidance = provider.methodGuidance ?? [];
  const keyBilling = guidance.find((g) => g.method === "apikey")?.billing;
  const refused = provider.keyState === "refused";
  // Check again could only ever say it can't check: don't offer it.
  const recheckable = provider.keyCheckable !== false;
  const keyPage = keyPageUrl(provider, variantKey);
  const refusedOn = refusedDay(provider.keyRefusedAt);

  const name = accountName(provider);
  const recipient = provider.value === "gemini" ? "Google" : provider.label;
  const heading = direct
    ? error
      ? "Sign-in didn’t finish"
      : needCode
        ? "Finish signing in"
        : `Sign in with ${name}`
    : error && method === "apikey"
      ? "Check your API key"
      : `Connect ${provider.label}`;
  return (
    <Modal
      {...(firstRun ? { className: "fr-sheet" } : {})}
      title={
        firstRun ? (
          <>
            <img src={providerLogo(provider.value)} alt="" />
            {heading}
          </>
        ) : direct ? (
          `Sign in to ${name}`
        ) : (
          `Connect ${provider.label}`
        )
      }
      onClose={close}
    >
      {firstRun && direct ? (
        <p>
          {error
            ? `Your connection to ${hostLabel} is saved.`
            : needCode
              ? "Only use the sign-in you just started."
              : `Complete sign-in in your browser. Messages go to ${recipient}.`}
        </p>
      ) : firstRun && method === "apikey" ? (
        <p>
          Kleio saves the key on {hostLabel}. Messages go to {recipient} and any service it routes
          them to. API use may be billed separately. {keyBilling}
        </p>
      ) : direct ? (
        <div className="login-modal-desc">
          Finish signing in to {name} in your browser, then return to Kleio.
        </div>
      ) : (
        <div className="login-modal-desc">{provider.description}</div>
      )}

      {provider.signInRetired && (
        <div className="login-method-card" role="group" aria-label="Old Claude sign-in">
          <div className="login-method-card-line">
            Kleio no longer uses Claude sign-ins. Your old one is still on {hostLabel}, unused.
          </div>
          {!provider.connected && (
            <div className="login-method-card-line">
              To keep using Claude, add an Anthropic API key, or choose another provider.
            </div>
          )}
          <div className="login-method-card-actions">
            <button className="modal-btn" disabled={busy} onClick={() => void disconnect("oauth")}>
              Remove old sign-in
            </button>
          </div>
        </div>
      )}

      {/* A key the provider refused in a chat. It was set aside, not deleted: a
          refusal doesn't prove a key is dead, and most providers show one once. */}
      {refused && (
        <div className="login-method-card" role="group" aria-label="Refused API key">
          <div className="login-method-card-line" style={{ color: theme.warning }}>
            {`${apiKeyLabel} refused this key${refusedOn ? ` on ${refusedOn}` : ""}.`}
          </div>
          <div className="login-method-card-line">
            {recheckable
              ? "Kleio stopped using it and kept it, so you can check it again."
              : `Kleio stopped using it. ${apiKeyLabel} has no way to check a key without using it, so Kleio can't check this one again. Replace it, or remove it.`}
          </div>
          <div className="login-method-card-actions">
            {recheckable && (
              <button
                className="modal-btn primary"
                disabled={busy}
                onClick={() => void recheckKey()}
              >
                {fixing === "recheck" ? "Checking the key…" : "Check again"}
              </button>
            )}
            <button
              className={"modal-btn" + (recheckable ? "" : " primary")}
              disabled={busy}
              onClick={replaceKey}
            >
              Replace key
            </button>
            <button
              className="modal-btn"
              style={{ color: theme.error }}
              disabled={busy}
              onClick={() => void removeKey()}
            >
              {fixing === "remove" ? "Removing…" : "Remove key"}
            </button>
          </div>
        </div>
      )}

      {/* Method picker — only when the provider supports both. Each option spells
          out what it bills against and when to pick it, because the choice is not
          cosmetic: subscription vs. metered credits. Both can be connected at
          once, so each card also shows its own state and its own disconnect. */}
      {!single && !method && (
        <>
          {provider.oauthExhaustedUntil !== undefined && (
            <div className="login-status" style={{ color: theme.warning, marginTop: 0 }}>
              {`Subscription usage is out for ~${untilLabel(provider.oauthExhaustedUntil)} — requests are using the ${apiKeyLabel} API key until it resets.`}
            </div>
          )}
          <div className="login-method-list">
            {(guidance.length > 0
              ? guidance
              : provider.methods.map((m) => ({
                  method: m,
                  label: m === "oauth" ? "Sign in" : `${apiKeyLabel} API key`,
                  billing: "",
                  when: "",
                  requires: undefined as string | undefined,
                }))
            ).map((g) => {
              const isConnected = connectedMethods.includes(g.method);
              const isActive = provider.activeMethod === g.method;
              return (
                <div key={g.method} className="login-method-card">
                  <div className="login-method-card-head">
                    <span className="login-method-card-title">{g.label}</span>
                    {isConnected && (
                      <Badge color={isActive ? theme.success : theme.textDim}>
                        {isActive ? "In use" : "Standby"}
                      </Badge>
                    )}
                  </div>
                  {g.billing && <div className="login-method-card-line">{g.billing}</div>}
                  {g.when && <div className="login-method-card-line">{g.when}</div>}
                  {g.requires && (
                    <div className="login-method-card-note">{`Needs: ${g.requires}`}</div>
                  )}
                  <div className="login-method-card-actions">
                    <button
                      className={"modal-btn" + (isConnected ? "" : " primary")}
                      onClick={() => setMethod(g.method)}
                    >
                      {isConnected ? "Replace" : "Connect"}
                    </button>
                    {isConnected && (
                      <button
                        className="modal-btn"
                        style={{ color: theme.error }}
                        disabled={busy}
                        onClick={() => void disconnect(g.method)}
                      >
                        Disconnect
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {provider.priorityNote && (
            <div className="login-method-note">{provider.priorityNote}</div>
          )}
        </>
      )}

      {/* API key entry. */}
      {method === "apikey" && (
        <>
          {/* Said before the key is saved. The first run says it above. */}
          {!firstRun && provider.value === "anthropic" && keyBilling && (
            <div className="login-method-note">{keyBilling}</div>
          )}
          {keyNotChecked(provider) && (
            <div className="login-method-note">
              {`${apiKeyLabel} couldn't be asked about the key on file, so it was saved as it is. The first chat that gets a reply confirms it.`}
            </div>
          )}
          {provider.apiKeyVariants && provider.apiKeyVariants.length > 1 && (
            <>
              <div className="modal-label" style={{ color: theme.textMuted }}>
                Endpoint
              </div>
              <div className="login-method-row">
                {provider.apiKeyVariants.map((v) => (
                  <button
                    key={v.key}
                    className={"modal-btn" + (variantKey === v.key ? " primary" : "")}
                    onClick={() => setVariantKey(v.key)}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="modal-label" style={{ color: theme.textMuted }}>
            {apiKeyLabel} API key
          </div>
          <input
            ref={keyField}
            data-modal-initial-focus={firstRun || undefined}
            aria-label={firstRun ? `${apiKeyLabel} API key` : undefined}
            className="modal-input"
            style={{ color: theme.text, background: theme.inputBackground }}
            value={apiKey}
            type="password"
            placeholder="Paste your API key"
            autoFocus
            onChange={(e) => setApiKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitApiKey();
            }}
          />
          {firstRun && (
            <p className="fr-caption">
              Use a key from your own provider account. Don’t paste it into a chat.{" "}
              {provider.priorityNote}
            </p>
          )}
          {keyPage && (
            <div className="login-method-note">
              <button
                type="button"
                className="link-btn"
                style={{
                  color: theme.accent,
                  padding: 0,
                  font: "inherit",
                  border: "none",
                  background: "none",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
                onClick={() => void openUrl(keyPage)}
              >
                {`Get a key from ${apiKeyLabel}`}
              </button>
            </div>
          )}
        </>
      )}

      {/* OAuth flow. */}
      {method === "oauth" && (
        <>
          {!direct && !busy && !status && !error && (
            <div className="login-modal-desc">
              Your browser opens at {provider.label} so you can sign in.
            </div>
          )}
          {needCode && codePrompt && (
            <>
              <div className="modal-label" style={{ color: theme.textMuted }}>
                {codePrompt.label}
              </div>
              <input
                className="modal-input"
                style={{ color: theme.text, background: theme.inputBackground }}
                type={firstRun ? "password" : undefined}
                aria-label={firstRun ? codePrompt.label : undefined}
                value={code}
                placeholder={codePrompt.placeholder}
                autoFocus
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitCode();
                }}
              />
            </>
          )}
        </>
      )}

      {status && (
        <div
          className={firstRun ? "fr-busy" : "login-status"}
          role={firstRun ? "status" : undefined}
          style={{ color: theme.textMuted }}
        >
          {firstRun && browserUrl && status === startingWords(provider)
            ? "Waiting for sign-in…"
            : status}
        </div>
      )}
      {error && (
        <div
          className="login-status"
          role={firstRun ? "alert" : undefined}
          style={{ color: theme.error }}
        >
          {firstRun ? setupAuthError(error, method === "apikey") : error}
        </div>
      )}

      {firstRun && direct && waiting && !needCode && (
        <p className="fr-caption">
          Once you’re signed in, return to Kleio. Cancel to choose another AI.
        </p>
      )}
      {/* Hugging Face is the one provider with a local twin: same Hub, run on
          your machine via Ollama instead of the hosted router. Offer it here so
          people who came looking for open weights find the download path. */}
      {onOpenHfPull && (
        <div className="login-method-note">
          Want to run a model locally instead?{" "}
          <button
            className="link-btn"
            style={{
              color: theme.accent,
              padding: 0,
              font: "inherit",
              border: "none",
              background: "none",
              cursor: "pointer",
              textDecoration: "underline",
            }}
            onClick={onOpenHfPull}
          >
            Search Hugging Face and download with Ollama
          </button>
        </div>
      )}

      <div className="modal-actions">
        {provider.connected && (
          <button
            className="modal-btn"
            style={{ color: theme.error, marginRight: "auto" }}
            disabled={busy}
            onClick={() => void disconnect()}
          >
            {/* Dual-auth providers get per-method disconnects in the picker cards;
                this one is the blunt "remove everything" action, so say so when
                there are two credentials to remove. */}
            {connectedMethods.length > 1 ? "Disconnect both" : "Disconnect"}
          </button>
        )}
        {/* Picking a method is not a one-way door — let the user back out to the
            comparison instead of closing and reopening the modal. */}
        {!firstRun && !single && method && !busy && !needCode && (
          <button className="modal-btn" onClick={() => setMethod(null)}>
            Back
          </button>
        )}
        {/* modal-btn-close: it does what the head's × does (kleio-phone.css). */}
        <button
          className="modal-btn modal-btn-close"
          data-modal-initial-focus={(firstRun && direct) || undefined}
          onClick={close}
        >
          {firstRun && direct && error
            ? "Choose another AI"
            : needCode || direct || (busy && !fixing)
              ? "Cancel"
              : firstRun
                ? "Back"
                : "Close"}
        </button>
        {method === "apikey" && (
          <button
            className="modal-btn primary"
            disabled={!apiKey.trim() || busy}
            onClick={() => void submitApiKey()}
          >
            {busy && !fixing ? "Checking the key…" : "Connect"}
          </button>
        )}
        {method === "oauth" && needCode && (
          <button
            className="modal-btn primary"
            disabled={!code.trim()}
            onClick={() => void submitCode()}
          >
            Submit
          </button>
        )}
        {waiting && browserUrl && (
          <button
            className={firstRun && !needCode ? "modal-btn primary" : "modal-btn"}
            onClick={() => void openUrl(browserUrl)}
          >
            Reopen browser
          </button>
        )}
        {method === "oauth" && !needCode && !reconnecting && (!direct || (!busy && !!error)) && (
          <button className="modal-btn primary" disabled={busy} onClick={() => void startOAuth()}>
            {busy ? "Waiting…" : error ? "Try again" : "Continue"}
          </button>
        )}
      </div>
    </Modal>
  );
}
