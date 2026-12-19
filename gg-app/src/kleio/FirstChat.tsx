import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { onSessionRenewed } from "../session-renewal";
import { keyRefused } from "../provider-state";
import { kleio } from "./useKleioRemote";
import {
  CheckCircleIcon,
  CloudIcon,
  KeyIcon,
  LaptopIcon,
  QuestionIcon,
} from "@phosphor-icons/react";
import {
  authStatusWithError,
  getLocalModels,
  getSettings,
  listModels,
  retryWindowSession,
  waitForReady,
  type ModelOption,
  openUrl,
  type AuthMethod,
  type AuthProvider,
  type HfPullState,
  type LocalModelsState,
} from "../agent";
import { providerLogo } from "../provider-logos";
import { accountName } from "../sign-in-words";
import { ollamaRunning, ollamaState, ollamaTileWords } from "../ollama-state";
import { Modal } from "../Modal";
import { ProviderLoginModal } from "../ProviderLoginModal";
import { atStart, shortHost, THIS_MAC } from "./host-name";
import { SetupHelp } from "./SetupHelp";
import mark from "./assets/kleio-mark.png";

const LocalModelsModal = lazy(() =>
  import("../LocalModelsModal").then((m) => ({ default: m.LocalModelsModal })),
);
const HfPullModal = lazy(() => import("../HfPullModal").then((m) => ({ default: m.HfPullModal })));

export function ConnectedMark({ hostLabel }: { hostLabel: string }) {
  return (
    <>
      <div className="fc-mark" aria-hidden="true">
        <svg viewBox="-295 -100 590 200" fill="none" stroke="currentColor">
          <circle r="48" opacity=".28" />
          <circle r="54" opacity=".28" />
          {[-1, 1].map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              {Array.from({ length: 28 }, (_, i) => {
                const h = (0.5 + 0.5 * Math.cos(i * 0.75)) * 32 * Math.exp(-i / 16) + 4;
                return (
                  <path
                    key={i}
                    d={`M${68 + i * 7} -${h} v${2 * h}`}
                    strokeDasharray="2 3"
                    strokeWidth="2.2"
                    opacity={0.65 - i * 0.022}
                  />
                );
              })}
            </g>
          ))}
        </svg>
        <img src={mark} alt="" />
      </div>
      <p className="fc-connected">
        <CheckCircleIcon aria-hidden="true" />
        {atStart(hostLabel)} is connected
      </p>
    </>
  );
}

type Connection = { provider: AuthProvider; method: AuthMethod };

async function chatOptions(retry = false) {
  if (retry) await retryWindowSession();
  await waitForReady();
  const [remote, auth, local, settings, models] = await Promise.all([
    kleio.status(),
    authStatusWithError(),
    getLocalModels(),
    getSettings(),
    listModels(),
  ]);
  if (!remote.active || auth.error || local.error || !settings || !models)
    throw new Error("AI connections unavailable");
  const usable = models.filter((m) => {
    if (m.billing || m.supportsTools === false) return false;
    if (m.provider === "local")
      return local.endpoints.some(
        (e) => e.reachable && e.models.some((row) => row.id === m.id && row.supportsTools),
      );
    const account = auth.providers.find((p) => p.value === m.provider);
    return account?.connected && !keyRefused(account);
  });
  const selected = settings.chatModel;
  const current = usable.find((m) => m.id === selected?.model && m.provider === selected.provider);
  return {
    savedProvider: selected?.provider,
    providers: auth.providers,
    local,
    hostLabel: shortHost(remote.active.host),
    usable,
    current,
  };
}

type Options = Awaited<ReturnType<typeof chatOptions>>;

// Only the initial selection or a completed sign-in can open a chat, never a background refresh.
export function FirstChatLaunch({
  onStartChat,
  opening,
}: {
  onStartChat: (id: string) => void;
  opening: boolean;
}) {
  const [options, setOptions] = useState<Options | null>(null);
  const [problem, setProblem] = useState("");
  const [request, setRequest] = useState<{
    connection?: Connection;
    initial?: boolean;
    retry?: boolean;
  }>({ initial: true });
  useEffect(() => onSessionRenewed(() => setRequest({})), []);
  const [checking, setChecking] = useState(true);
  const start = useRef(onStartChat);
  useEffect(() => {
    start.current = onStartChat;
  }, [onStartChat]);
  const handedOff = useRef(false);
  useEffect(() => {
    let live = true;
    setChecking(true);
    setProblem("");
    void chatOptions(request.retry).then(
      (result) => {
        if (!live) return;
        setChecking(false);
        setOptions(result);
        let target = request.initial ? result.current : undefined;
        if (request.connection) {
          const { provider, method } = request.connection;
          const account = result.providers.find((p) => p.value === provider.value);
          if (
            account?.connectedMethods?.includes(method) &&
            (!account.activeMethod || account.activeMethod === method)
          ) {
            target =
              result.current?.provider === provider.value
                ? result.current
                : result.usable.find((m) => m.provider === provider.value);
          }
          // A different provider needs an explicit “Use” choice, even after sign-in.
          if (target && result.savedProvider && result.savedProvider !== provider.value) return;
          if (!target)
            setProblem(
              `Couldn't confirm a model for ${accountName(provider)} with this connection. Try again or choose another option.`,
            );
        }
        if (target && !handedOff.current) {
          handedOff.current = true;
          start.current(target.id);
        }
      },
      () => {
        if (!live) return;
        setChecking(false);
        setOptions(null);
        setProblem("Couldn't check your AI connections. Check that Kleio is online and try again.");
      },
    );
    return () => {
      live = false;
    };
  }, [request]);
  if (opening) return null;
  return (
    <>
      {checking && <p role="status">Checking your AI connections…</p>}
      {problem && (
        <p role="alert">
          {problem}{" "}
          <button
            type="button"
            className="st-text-btn"
            onClick={() => setRequest({ ...request, retry: true })}
          >
            Try again
          </button>
        </p>
      )}
      {options && (
        <FirstChat
          visible={!checking}
          {...options}
          launch={options.usable}
          refresh={(connection) => {
            handedOff.current = false;
            setRequest({ connection });
          }}
          onStartChat={(id) => {
            if (id) start.current(id);
          }}
        />
      )}
    </>
  );
}

type Step =
  "help" | "local" | "server" | "search" | "oauth" | "apikey" | Connection | { pull: HfPullState };
interface Props {
  visible: boolean;
  overview?: boolean;
  providers: AuthProvider[];
  local: LocalModelsState;
  hostLabel: string;
  launch?: ModelOption[];
  refresh: (connection?: Connection) => void;
  onStartChat?: (modelId?: string) => void;
  more?: React.ReactNode;
}

// Keep the active dialog mounted when a host event changes the page behind it.
export function FirstChat({
  visible,
  launch,
  overview,
  providers,
  local,
  hostLabel,
  refresh,
  onStartChat,
  more,
}: Props) {
  const [step, setStep] = useState<Step | null>(null);

  const changed = useRef<Connection | undefined>(undefined);
  const close = () => {
    setStep(null);
    refresh(changed.current);
    changed.current = undefined;
  };
  const accounts = providers.filter((p) => p.methods?.includes("oauth"));
  const keys = providers.filter((p) => p.methods?.includes("apikey"));
  const preferred = ["openai", "anthropic"].flatMap((id) => accounts.filter((p) => p.value === id));
  const signIns = [...preferred, ...accounts.filter((p) => !preferred.includes(p))];
  const here = hostLabel === THIS_MAC;
  const running = ollamaRunning(ollamaState(local));
  const openSearch = () => setStep("search");
  const help = (
    <button
      type="button"
      className="fc-help"
      aria-label="What is a local model?"
      onClick={() => setStep("help")}
    >
      <QuestionIcon size={18} aria-hidden="true" />
    </button>
  );
  const logo = (id: string) => <img className="fc-logo" alt="" src={providerLogo(id)} />;
  const accountList = (
    <div className="fc-accounts">
      {signIns.map((provider) => (
        <button
          type="button"
          className="fc-action"
          key={provider.value}
          aria-label={`Sign in to ${accountName(provider)}`}
          onClick={() => setStep({ provider, method: "oauth" })}
        >
          {logo(provider.value)} Sign in to {accountName(provider)}
        </button>
      ))}
    </div>
  );
  const signIn = (provider: AuthProvider) => {
    const name = accountName(provider);
    const guidance = provider.methodGuidance?.find((m) => m.method === "oauth");
    return (
      <div key={provider.value}>
        <button
          type="button"
          className="fc-action"
          aria-describedby={`fc-${provider.value}`}
          onClick={() => setStep({ provider, method: "oauth" })}
        >
          {logo(provider.value)} Continue with {name}
        </button>
        <p id={`fc-${provider.value}`}>
          Messages go to {provider.value === "gemini" ? "Google" : provider.label}.{" "}
          {guidance?.billing}{" "}
          {provider.connectedMethods?.includes("apikey") && provider.priorityNote}
        </p>
      </div>
    );
  };
  const keyList = (
    <section aria-label="API keys">
      {launch && (
        <>
          <button type="button" className="fc-action" onClick={() => setStep("server")}>
            Add another server
          </button>
          <p>
            That server receives your messages and any key you supply. Only use a server you trust.
            Its charges may apply.
          </p>
        </>
      )}
      {keys.length > 0 && (
        <p>
          {launch
            ? `Kleio saves the key on ${hostLabel}. Messages go to the provider you choose and any service it routes them to. API use may be billed separately.`
            : "Choose who issued your key. Usage may cost extra."}
        </p>
      )}
      {overview && signIns.length > 0 && (
        <button className="fc-account-link" type="button" onClick={() => setStep("oauth")}>
          Sign in without a key (OAuth)
        </button>
      )}
      <ul className="pv-add-list">
        {keys.map((provider) => {
          const name = provider.apiKeyLabel ?? provider.label;
          const url = provider.apiKeyUrl;
          return (
            <li key={provider.value} className="pv-key-item">
              <button
                type="button"
                className="pv-add-row"
                aria-label={`Paste an API key for ${name}`}
                onClick={() => setStep({ provider, method: "apikey" })}
              >
                {logo(provider.value)} {name}
              </button>
              {url?.startsWith("https://") && (
                <button
                  type="button"
                  className="pv-key-link"
                  aria-label={`Get a key from ${name}`}
                  onClick={() => void openUrl(url)}
                >
                  Get a key
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
  const localButton = (
    <button type="button" className="btn btn-primary fc-action" onClick={() => setStep("local")}>
      {overview ? "Try a local model" : running ? "Choose a local model" : "Set up a local model"}
    </button>
  );
  return (
    <>
      {visible &&
        (launch ? (
          <section aria-label="Chat setup">
            <ConnectedMark hostLabel={hostLabel} />
            <h1 className="ov-headline">Choose your AI</h1>
            <p>
              Kleio runs on {hostLabel}. Brain can save memories there and share them with your
              chosen AI in later chats. Review them in Settings → Kleio.
            </p>
            {launch.length > 0 && (
              <div className="fc-accounts">
                {launch
                  .filter(
                    (m, i, all) =>
                      m.local || i === all.findIndex((other) => other.provider === m.provider),
                  )
                  .map((m) => {
                    const provider = providers.find((p) => p.value === m.provider);
                    return (
                      <div key={m.id}>
                        <button
                          type="button"
                          className="fc-action"
                          onClick={() => onStartChat?.(m.id)}
                        >
                          Use {m.name} with {m.endpoint ?? provider?.label ?? m.provider}
                        </button>
                        <p>
                          {m.provider === "local"
                            ? "This server receives your messages. Its charges may apply."
                            : "Messages go to this provider. Plan limits or API charges may apply."}
                        </p>
                      </div>
                    );
                  })}
              </div>
            )}
            {signIns.length > 0 && (
              <>
                <p>
                  Sign in with an eligible account. Plan limits apply and you may need a paid plan.
                </p>
                <div className="fc-accounts">
                  {signIns.slice(0, 2).map(signIn)}
                  {signIns.length > 2 && (
                    <details>
                      <summary>More AI providers</summary>
                      {signIns.slice(2).map(signIn)}
                    </details>
                  )}
                </div>
              </>
            )}
            <div className="fc-alternatives">
              <button type="button" className="fc-remote" onClick={() => setStep("local")}>
                Use a model on {hostLabel}
              </button>
              {help}
              <p>
                Downloaded models run on {hostLabel} without a subscription. Downloads can be large
                and need space and memory. Tools can still send data out.
              </p>
              <button type="button" className="fc-remote" onClick={() => setStep("apikey")}>
                {keys.length ? "Use an API key or another server" : "Use another server"}
              </button>
            </div>
          </section>
        ) : overview ? (
          <section className="first-chat" aria-label="Chat setup">
            <div className="fc-routes">
              <div className="fc-route">
                <div className="fc-icons">
                  <LaptopIcon aria-hidden="true" size={27} />
                  {help}
                </div>
                <h3>On {hostLabel}</h3>
                <p>
                  No account needed. Download a small model to chat{" "}
                  {here ? "offline on this Mac" : `on ${hostLabel}`}.
                </p>
                {localButton}
              </div>
              {accounts.length > 0 && (
                <div className="fc-route">
                  <div className="fc-icons">
                    {signIns.slice(0, 2).map((p) => (
                      <span key={p.value}>{logo(p.value)}</span>
                    ))}
                  </div>
                  <h3>With an online account</h3>
                  <p>
                    Use{" "}
                    {preferred.length === 2
                      ? "ChatGPT, Claude or another provider"
                      : `${accountName(accounts[0])} or another provider`}
                    . No model download.
                  </p>
                  <button type="button" className="fc-action" onClick={() => setStep("oauth")}>
                    Choose a provider
                  </button>
                </div>
              )}
            </div>
            <div className="fc-links">
              {keys.length > 0 && (
                <button type="button" onClick={() => setStep("apikey")}>
                  <KeyIcon aria-hidden="true" />
                  Use an API key
                </button>
              )}
              {more}
            </div>
          </section>
        ) : (
          <div className="first-chat fc-providers">
            <h2 className="ov-headline">Choose where your AI runs</h2>
            <p>You only need one option. You can switch later.</p>
            <section className="fc-route" aria-label="Local AI">
              <div className="fc-icons">
                <LaptopIcon size={23} aria-hidden="true" />
                <h3>Local AI</h3>
                {help}
                {running && (
                  <span className="fc-connected">
                    <CheckCircleIcon aria-hidden="true" />
                    Ollama is running
                  </span>
                )}
              </div>
              <p>
                {atStart(hostLabel)} processes your messages. Download a model once
                {here ? ", then chat offline" : ""}.
              </p>
              <div className="fc-server">
                <div>
                  {logo("ollama")}
                  <div>
                    Ollama<p>{ollamaTileWords(local)}</p>
                  </div>
                </div>
                {localButton}
              </div>
            </section>
            {accounts.length > 0 && (
              <section className="fc-route" aria-label="Cloud AI">
                <div className="fc-icons">
                  <CloudIcon size={23} aria-hidden="true" />
                  <h3>Cloud AI</h3>
                </div>
                <p>
                  Sign in without a key (OAuth). Your provider handles chats online and may require
                  a paid plan.
                </p>
                {accountList}
              </section>
            )}
            {keys.length > 0 && (
              <details>
                <summary>API keys</summary>
                {keyList}
              </details>
            )}
          </div>
        ))}
      {step === "help" && <SetupHelp hostLabel={hostLabel} onClose={() => setStep(null)} />}
      {(step === "oauth" || step === "apikey") && (
        <Modal
          className="fc-dialog first-chat"
          title={
            step === "oauth"
              ? "Choose your account"
              : launch
                ? "Use an API key or another server"
                : "Use an API key"
          }
          onClose={() => setStep(null)}
        >
          {step === "oauth" ? (
            <>
              <p>
                Sign in through your browser (OAuth). No API key needed. Your provider may require a
                paid plan.
              </p>
              {accountList}
            </>
          ) : (
            keyList
          )}
        </Modal>
      )}
      {step && typeof step === "object" && "provider" in step && (
        <ProviderLoginModal
          provider={step.provider}
          initialMethod={step.method}
          hostLabel={hostLabel}
          onClose={close}
          onChanged={() => {
            if (launch) changed.current = step;
            else refresh();
          }}
          {...(step.provider.value === "huggingface" ? { onOpenHfPull: openSearch } : {})}
        />
      )}
      <Suspense fallback={null}>
        {(step === "local" || step === "server") && (
          <LocalModelsModal
            initialAdd={step === "server"}
            hostLabel={hostLabel}
            onFindModel={openSearch}
            onStarter={(pull) => setStep({ pull })}
            onClose={close}
            {...(onStartChat ? { onStartChat } : {})}
          />
        )}
        {(step === "search" || (step && typeof step === "object" && "pull" in step)) && (
          <HfPullModal
            hostLabel={hostLabel}
            onClose={close}
            {...(step !== "search" ? { initialPull: step.pull } : {})}
            {...(onStartChat ? { onStartChat } : {})}
          />
        )}
      </Suspense>
    </>
  );
}
