import { lazy, Suspense, useState } from "react";
import {
  CheckCircleIcon,
  CloudIcon,
  KeyIcon,
  LaptopIcon,
  QuestionIcon,
} from "@phosphor-icons/react";
import {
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
import { atStart, THIS_MAC } from "./host-name";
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

type Step =
  | "help"
  | "local"
  | "search"
  | "oauth"
  | "apikey"
  | { provider: AuthProvider; method: AuthMethod }
  | { pull: HfPullState };
interface Props {
  visible: boolean;
  overview?: boolean;
  providers: AuthProvider[];
  local: LocalModelsState;
  hostLabel: string;
  refresh: () => void;
  onStartChat?: (modelId?: string) => void;
  more?: React.ReactNode;
}

// Keep the active dialog mounted when a host event changes the page behind it.
export function FirstChat({
  visible,
  overview,
  providers,
  local,
  hostLabel,
  refresh,
  onStartChat,
  more,
}: Props) {
  const [step, setStep] = useState<Step | null>(null);

  const close = () => {
    setStep(null);
    refresh();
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
  const keyList = (
    <section aria-label="API keys">
      <p>Choose who issued your key. Usage may cost extra.</p>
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
        (overview ? (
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
          title={step === "oauth" ? "Choose your account" : "Use an API key"}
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
          onChanged={refresh}
          {...(step.provider.value === "huggingface" ? { onOpenHfPull: openSearch } : {})}
        />
      )}
      <Suspense fallback={null}>
        {step === "local" && (
          <LocalModelsModal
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
