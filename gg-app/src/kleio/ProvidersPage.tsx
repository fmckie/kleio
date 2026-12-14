// Settings → AI Providers: one hairline ring labelled Private.
// Inside it sit the models that run on your host or in secure hardware
// (Ollama, Hugging Face's downloads into Ollama, and Tinfoil once the host has
// it: the app can't set Tinfoil up, so its tile would be a dead end). Connected cloud
// providers sit outside it, because messages to them go to that company, and
// the rest wait under "Add a provider". Every provider opens the dialog it
// always did. LoginScreen is still upstream's screen, so its loading is
// repeated here.

import { Fragment, lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { ShieldCheckIcon } from "@phosphor-icons/react";
import {
  authStatusWithError,
  getLocalModels,
  openUrl,
  subscribe,
  type AuthMethod,
  type AuthProvider,
  type LocalModelsState,
  type SidecarEvent,
} from "../agent";
import { Badge } from "../Badge";
import { ProviderLoginModal } from "../ProviderLoginModal";
import {
  connectedForSure,
  KEY_NOT_CHECKED,
  KEY_REFUSED,
  keyNotChecked,
  keyRefused,
} from "../provider-state";
import { ollamaRunning, ollamaState, ollamaTileWords } from "../ollama-state";
import { providerLogo } from "../provider-logos";
import { SettingsHeaderStatus } from "../settings-header";
import { theme } from "../theme";
import { shortHost } from "./host-name";
import { KleioMark } from "./KleioMark";
import {
  hasChatModel,
  usableEndpoint,
  privateServers,
  type PrivateServerState,
} from "./privateModels";
import { useKleioRemote } from "./useKleioRemote";
import { isSessionLost, reconnectingWords, useSessionRenewals } from "../session-renewal";

// Local-model setup and downloads are explicit actions, not startup work.
const LocalModelsModal = lazy(() =>
  import("../LocalModelsModal").then((m) => ({ default: m.LocalModelsModal })),
);
const HfPullModal = lazy(() => import("../HfPullModal").then((m) => ({ default: m.HfPullModal })));

const METHOD_LABEL: Record<AuthMethod, string> = { oauth: "OAuth", apikey: "API key" };

/** What is true of every model inside the ring. Tinfoil is secure hardware, not your own. */
const PRIVATE_LINE_WITH_TINFOIL =
  "Inside the ring, models run on your host or in secure hardware, so your chats stay yours.";
/** The same, while Tinfoil isn't in the ring: nothing there runs anywhere but the host. */
const PRIVATE_LINE = "Inside the ring, models run on your host, so your chats stay yours.";

/** A private server's state, in a word or two. */
function serverWords(server: PrivateServerState): string {
  if (server.reachable) {
    return server.usableModels > 0
      ? `${server.usableModels} model${server.usableModels === 1 ? "" : "s"}`
      : "Running";
  }
  return "Not running";
}

function Logo({ provider }: { provider: AuthProvider }): React.ReactElement {
  const logo = providerLogo(provider.value);
  return logo ? (
    <img className="pv-logo" src={logo} alt="" />
  ) : (
    <span className="pv-logo-letter" aria-hidden="true">
      {provider.label.charAt(0)}
    </span>
  );
}

interface PrivateNode {
  key: string;
  name: string;
  words: string;
  /** Whether it answers; `null` for an action, which has no state to mark. */
  on: boolean | null;
  title: string;
  logo: React.ReactNode;
  open: () => void;
}

export function ProvidersPage({
  onStartChat,
  openProvider,
  onProviderOpened,
}: {
  /** Open this provider's window as soon as the list is read (a chat's "Fix in AI Providers"). */
  openProvider?: string;
  onStartChat?: () => void;
  onProviderOpened?: () => void;
} = {}): React.ReactElement {
  const [providers, setProviders] = useState<AuthProvider[]>([]);
  const [local, setLocal] = useState<LocalModelsState>({ endpoints: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<AuthProvider | null>(null);
  // The method a first-run row opens the window on (sign-in, or the key form).
  const [activeMethod, setActiveMethod] = useState<AuthMethod | null>(null);
  const [localOpen, setLocalOpen] = useState(false);
  // Swapped in place (never stacked) so Escape closes exactly one dialog.
  const [hfOpen, setHfOpen] = useState(false);
  const addId = useId();
  const quickId = useId();
  const keysId = useId();
  const openOn = useCallback((provider: AuthProvider, method: AuthMethod): void => {
    setActiveMethod(method);
    setActive(provider);
  }, []);
  const host = useKleioRemote().status?.active?.host;
  const hostLabel = host ? shortHost(host) : "your host";
  // Read again once the host's restarted engine has this window's session back.
  const renewals = useSessionRenewals();
  const openHfPull = useCallback((): void => {
    setActive(null);
    setLocalOpen(false);
    setHfOpen(true);
  }, []);

  const generation = useRef(0);
  const [checking, setChecking] = useState(true);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setChecking(true);
    const [status, state] = await Promise.all([
      authStatusWithError().catch((e: unknown) => ({ providers: [], error: String(e) })),
      getLocalModels().catch((e: unknown) => ({ endpoints: [], error: String(e) })),
    ]);
    if (request !== generation.current) return;
    setProviders(status.providers);
    setLocal(state);
    setError(
      status.error ||
        (state.error &&
          (isSessionLost(state.error) ? state.error : "Couldn't check local models.")) ||
        null,
    );
    setActive((cur) => (cur ? (status.providers.find((p) => p.value === cur.value) ?? cur) : cur));
    setLoading(false);
    setChecking(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, renewals]);

  useEffect(() => {
    if (!openProvider) return;
    const wanted = providers.find((p) => p.value === openProvider);
    if (!wanted) return;
    setActive(wanted);
    onProviderOpened?.();
  }, [openProvider, providers, onProviderOpened]);

  // Signing in or out in any window, or a rescan on the host, changes what this shows.
  useEffect(() => {
    const unsub = subscribe((e: SidecarEvent) => {
      if (e.type === "auth_change" || e.type === "models_change") void refresh();
    });
    return () => unsub();
  }, [refresh]);

  const servers = privateServers(local);
  const privateReady = local.endpoints.filter(usableEndpoint).length;
  // A provider whose key was refused stays with the connected ones, marked: it
  // is the user's own provider, and it needs them.
  const connected = providers.filter((p) => p.connected || keyRefused(p));
  const toAdd = providers.filter((p) => !p.connected && !keyRefused(p));
  // A key nobody has confirmed is on the page but not in the count.
  const connectedCount = connected.filter(connectedForSure).length + privateReady;
  // Whether the cloud list was read: until it is, nothing is said about where messages go.
  const known = !loading && !error;

  // Tinfoil is set up by hand on the host (its own tool, a Tinfoil key, a
  // background job). The app can't do that, so the tile appears only once the
  // host has a Tinfoil endpoint, running or not.
  const tinfoilShown = servers.tinfoil.endpoint !== null;
  const privateLine = tinfoilShown ? PRIVATE_LINE_WITH_TINFOIL : PRIVATE_LINE;
  const tinfoil: PrivateNode = {
    key: "tinfoil",
    name: "Tinfoil",
    words: serverWords(servers.tinfoil),
    on: servers.tinfoil.reachable && servers.tinfoil.usableModels > 0,
    title: "Tinfoil — private AI in secure hardware, set up on your host",
    logo: <ShieldCheckIcon size={22} weight="light" aria-hidden="true" />,
    open: () => setLocalOpen(true),
  };
  const inside: PrivateNode[] = [
    ...(tinfoilShown ? [tinfoil] : []),
    {
      key: "ollama",
      name: "Ollama",
      words: ollamaTileWords(local),
      on: servers.ollama.reachable && servers.ollama.usableModels > 0,
      title: "Ollama — models running on your host",
      logo: <img className="pv-logo" src={providerLogo("ollama")} alt="" />,
      open: () => setLocalOpen(true),
    },
    {
      // An action, not a server: it has no state, so it carries no mark.
      key: "hf-local",
      name: "Hugging Face",
      // Downloads go into Ollama. Before the first scan nothing is known, so nothing is claimed.
      words:
        servers.ollama.endpoint || local.ollama
          ? ollamaRunning(ollamaState(local))
            ? "Download models"
            : "Needs Ollama"
          : "Download models",
      on: null,
      title: "Hugging Face — download models to Ollama",
      logo: <img className="pv-logo" src={providerLogo("huggingface")} alt="" />,
      open: () => setHfOpen(true),
    },
  ];

  // A refused key stays visible on the management page.
  const firstRun = known && connected.length === 0 && privateReady === 0;
  const signIns = providers.filter((p) => p.methods.includes("oauth"));
  const keyed = providers.filter((p) => p.methods.includes("apikey"));

  // Either side of the ring, a connected provider takes a row: the ring spans them all.
  const ring = (
    <div
      className={`pv-boundary${firstRun ? " is-last" : ""}`}
      style={{ "--pv-rows": Math.max(1, Math.ceil(connected.length / 2)) } as React.CSSProperties}
    >
      <div className="pv-ring-wrap">
        <span className="pv-ring" aria-hidden="true" />
        {/* The list below carries the name for a screen reader. */}
        <p className="st-label pv-ring-label" aria-hidden="true">
          Private
        </p>
        <div className="pv-core" aria-hidden="true">
          <KleioMark small />
        </div>
        <ul
          className={`pv-inside${inside.length === 2 ? " is-two" : ""}`}
          aria-label="Private models"
        >
          {inside.map((node) => (
            <li key={node.key}>
              <button
                type="button"
                className="pv-node pv-in"
                title={node.title}
                aria-label={`${node.name}: ${node.words}`}
                onClick={node.open}
              >
                <span className="pv-orb">
                  {node.logo}
                  {node.on !== null && (
                    <span className={`pv-dot${node.on ? " is-on" : ""}`} aria-hidden="true" />
                  )}
                </span>
                <span className="pv-name">{node.name}</span>
                <span className="pv-status">{node.words}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {connected.length > 0 && (
        <ul className="pv-outside" aria-label="Connected cloud providers">
          {connected.map((p) => {
            const methods = p.connectedMethods ?? [];
            const refused = keyRefused(p);
            const unsure = !refused && keyNotChecked(p);
            return (
              <li key={p.value}>
                <button
                  type="button"
                  className="pv-node pv-out"
                  aria-label={
                    refused
                      ? `${p.label}: ${KEY_REFUSED.toLowerCase()}. Fix`
                      : unsure
                        ? `${p.label}: ${KEY_NOT_CHECKED.toLowerCase()}. Manage`
                        : `${p.label}: connected with ${methods.map((m) => METHOD_LABEL[m]).join(" and ")}. Manage`
                  }
                  onClick={() => setActive(p)}
                >
                  <span className="pv-orb">
                    <Logo provider={p} />
                    <span
                      className={`pv-dot${refused ? " is-fault" : unsure ? "" : " is-on"}`}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="pv-node-text">
                    <span className="pv-name">{p.label}</span>
                    <span className="pv-how">
                      {refused && KEY_REFUSED}
                      {unsure && KEY_NOT_CHECKED}
                      {!refused &&
                        !unsure &&
                        methods.map((m, i) => (
                          <Fragment key={m}>
                            {i > 0 && " · "}
                            <span
                              title={
                                p.activeMethod === m
                                  ? `${METHOD_LABEL[m]} — connected, in use`
                                  : `${METHOD_LABEL[m]} — connected, standby`
                              }
                            >
                              {METHOD_LABEL[m]}
                            </span>
                          </Fragment>
                        ))}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const caption = (
    <p className="pv-caption">
      {firstRun
        ? `Private models run on ${hostLabel} with Ollama. Set it up when you want to.`
        : !known
          ? privateLine
          : connected.length > 0
            ? `${privateLine} Outside it, your messages go to the company you picked.`
            : `${privateLine} Nothing goes to a cloud provider yet.`}
    </p>
  );

  const add = (
    <section className="pv-add" aria-labelledby={addId}>
      <h2 className="st-label" id={addId}>
        Add a provider
      </h2>
      {error ? (
        // A fault, marked as one: the words say why. A host restart isn't one.
        <p className={isSessionLost(error) ? "pv-add-line" : "pv-add-line is-fault"} role="status">
          {isSessionLost(error) ? reconnectingWords(hostLabel) : error}
        </p>
      ) : toAdd.length === 0 ? (
        <p className="pv-add-line">Every cloud provider is connected.</p>
      ) : (
        <ul className="pv-add-list">
          {toAdd.map((p) => {
            const how = p.methods.map((m) => METHOD_LABEL[m]).join(" or ");
            return (
              <li key={p.value}>
                <button
                  type="button"
                  className="pv-add-row"
                  aria-label={`Add ${p.label}, with ${how}`}
                  onClick={() => setActive(p)}
                >
                  <span className="pv-add-logo">
                    <Logo provider={p} />
                  </span>
                  <span className="pv-add-name">{p.label}</span>
                  <span className="pv-add-how">{how}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const preferred = signIns.filter((p) => p.value === "openai" || p.value === "anthropic");
  const other = preferred.length ? signIns.filter((p) => !preferred.includes(p)) : [];
  function accounts(options: AuthProvider[]) {
    return (
      <ul className="pv-add-list">
        {options.map((p) => {
          const name =
            p.value === "openai" ? "ChatGPT" : p.value === "anthropic" ? "Claude" : p.label;
          return (
            <li key={p.value}>
              <button
                type="button"
                className="pv-add-row"
                aria-label={`Sign in to ${name}`}
                onClick={() => openOn(p, "oauth")}
              >
                <span className="pv-add-logo">
                  <Logo provider={p} />
                </span>
                <span className="pv-add-name">{name}</span>
                <span className="pv-add-how">Sign in</span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  }
  const firstSteps = (
    <>
      {signIns.length > 0 && (
        <section className="pv-add pv-first" aria-labelledby={quickId}>
          <h2 className="st-label" id={quickId}>
            Sign in with an account
          </h2>
          <p className="pv-add-line">
            Continue in your browser. Your provider may require a paid plan or charge for usage.
          </p>
          {accounts(preferred.length ? preferred : signIns)}
        </section>
      )}
      <section className="pv-add pv-after-rows">
        <h2 className="st-label">No account?</h2>
        <p className="pv-add-line">
          Run a model on {hostLabel}. You may need to install Ollama and download a model that
          supports tools.
        </p>
        <button type="button" className="btn btn-ghost pv-local" onClick={() => setLocalOpen(true)}>
          Set up a local model
        </button>
      </section>
      {other.length > 0 && (
        <details className="pv-options">
          <summary>Other sign-ins</summary>
          {accounts(other)}
        </details>
      )}
      {keyed.length > 0 && (
        <details className="pv-options">
          <summary id={keysId}>API keys</summary>
          <section aria-labelledby={keysId}>
            <p className="pv-add-line">Your provider may charge for each message.</p>
            <ul className="pv-add-list">
              {keyed.map((p) => {
                const name = p.apiKeyLabel ?? p.label;
                const keyPage = p.apiKeyUrl?.startsWith("https://") ? p.apiKeyUrl : undefined;
                return (
                  <li key={p.value} className="pv-key-item">
                    <button
                      type="button"
                      className="pv-add-row"
                      aria-label={`Paste a ${name} API key`}
                      onClick={() => openOn(p, "apikey")}
                    >
                      <span className="pv-add-logo">
                        <Logo provider={p} />
                      </span>
                      <span className="pv-add-name">{p.label}</span>
                    </button>
                    {keyPage && (
                      <button
                        type="button"
                        className="pv-key-link"
                        aria-label={`Get a key from ${name}`}
                        onClick={() => void openUrl(keyPage)}
                      >
                        Get a key
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </details>
      )}
    </>
  );

  return (
    <div className="pv-page">
      <SettingsHeaderStatus>
        {!known ? null : (
          <Badge color={connectedCount > 0 ? theme.success : undefined}>
            {`${connectedCount} connected`}
          </Badge>
        )}
      </SettingsHeaderStatus>

      {error && !isSessionLost(error) && (
        <button type="button" className="st-text-btn" onClick={() => void refresh()}>
          Try again
        </button>
      )}
      {known && !checking && onStartChat && hasChatModel(providers, local) && (
        <div className="pv-ready">
          <p role="status">
            {connectedCount
              ? "You can start a chat now."
              : "Key saved, not checked yet. Send a message to try it."}
          </p>
          <button type="button" className="btn btn-primary" onClick={onStartChat}>
            Start chatting
          </button>
        </div>
      )}
      {loading ? (
        // Nothing is drawn until the list is read: which layout it is (a first
        // run, or the ring first) depends on it, and a page that rearranges
        // itself a moment after opening is worse than a line of text.
        <p className="pv-add-line" role="status">
          Checking providers…
        </p>
      ) : firstRun ? (
        <>
          {firstSteps}
          {ring}
          {caption}
        </>
      ) : (
        <>
          {ring}
          {caption}
          {add}
        </>
      )}

      {active && (
        <ProviderLoginModal
          provider={active}
          {...(activeMethod ? { initialMethod: activeMethod } : {})}
          onClose={() => {
            setActive(null);
            setActiveMethod(null);
            void refresh();
          }}
          onChanged={() => void refresh()}
          hostLabel={hostLabel}
          {...(active.value === "huggingface" ? { onOpenHfPull: openHfPull } : {})}
        />
      )}

      <Suspense fallback={null}>
        {localOpen && (
          <LocalModelsModal
            hostLabel={hostLabel}
            onFindModel={openHfPull}
            onClose={() => {
              setLocalOpen(false);
              void refresh();
            }}
          />
        )}
        {hfOpen && (
          <HfPullModal
            hostLabel={hostLabel}
            onClose={() => {
              setHfOpen(false);
              void refresh();
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
