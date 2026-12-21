import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SetupHelp } from "./kleio/SetupHelp";
import { THIS_MAC } from "./kleio/host-name";
import {
  ArrowsClockwiseIcon,
  CaretRightIcon,
  DownloadSimpleIcon,
  HardDrivesIcon,
  LaptopIcon,
  MagnifyingGlassIcon,
  QuestionIcon,
  XIcon,
} from "@phosphor-icons/react";
import { theme } from "./theme";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import {
  addLocalEndpoint,
  getLocalModels,
  hfPull,
  openUrl,
  type HfPullState,
  removeLocalEndpoint,
  scanLocalModels,
  type LocalEndpointRow,
  type LocalModelRow,
  type LocalModelsState,
} from "./agent";
import { LINK_STYLE, OllamaNotice } from "./OllamaNotice";
import { OLLAMA_DOWNLOAD_URL, ollamaState, ollamaWords } from "./ollama-state";
import { toast } from "./toast";

interface Props {
  firstRun?: boolean;
  onBack?: () => void;
  onClose: () => void;
  /** The host Ollama runs on, as people know it ("this Mac", "mac-mini"). */
  hostLabel?: string;
  /** Opens the Hugging Face window, where a model is found and downloaded. */
  onFindModel?: () => void;
  onStarter?: (pull: HfPullState) => void;
  initialAdd?: boolean;
  onStartChat?: (id: string) => void;
}

function formatContext(tokens: number): string {
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}

// Ollama's default for most GPUs; the agent's prompt alone fills much of it.
const SMALL_CONTEXT = 8192;

/** Whether Ollama is serving a usable model at a size too small for real work. */
function smallOllamaContext(endpoints: readonly LocalEndpointRow[]): boolean {
  return endpoints.some(
    (endpoint) =>
      endpoint.kind === "ollama" &&
      endpoint.models.some(
        (model) =>
          model.supportsTools && model.contextWindowKnown && model.contextWindow <= SMALL_CONTEXT,
      ),
  );
}

/** The one figure worth showing inline. "?" = the server never reported it. */
function contextLabel(model: LocalModelRow): string {
  return model.contextWindowKnown
    ? `${formatContext(model.contextWindow)} ctx`
    : `${formatContext(model.contextWindow)} ctx?`;
}

/**
 * Everything the row can't show: which endpoint serves it, the exact context
 * length, capabilities, load state, and — for a model that can't run the agent
 * — why it's disabled.
 */
function modelTooltip(model: LocalModelRow, endpointLabel: string): string {
  const lines = [`${model.rawId} — ${endpointLabel}`];
  lines.push(
    model.contextWindowKnown
      ? `Context: ${model.contextWindow.toLocaleString()} tokens`
      : `Context: unknown — assuming ${model.contextWindow.toLocaleString()} tokens`,
  );
  const caps: string[] = [];
  if (model.supportsTools) caps.push("tool calling");
  if (model.supportsImages) caps.push("vision");
  if (model.supportsThinking) caps.push("thinking");
  lines.push(caps.length > 0 ? `Supports: ${caps.join(", ")}` : "Supports: text only");
  if (model.loaded) lines.push("Loaded in memory");
  if (!model.supportsTools) {
    lines.push("Can't run the agent — this model has no tool calling.");
  }
  return lines.join("\n");
}

/**
 * Local models manager. Only Ollama is found automatically; LM Studio,
 * llama.cpp, vLLM, PolyStrata, a self-hosted box or an OpenAI-compatible
 * gateway are each one "Add endpoint" away.
 *
 * First chat can start here with a verified model. Existing chats keep their
 * own model selection.
 */
export function LocalModelsModal({
  firstRun = false,
  onBack,
  onClose,
  hostLabel = "your host",
  onFindModel,
  onStarter,
  onStartChat,
  initialAdd = false,
}: Props): React.ReactElement {
  const [local, setLocal] = useState<LocalModelsState>({ endpoints: [] });
  const endpoints = local.endpoints;
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [showAdd, setShowAdd] = useState(initialAdd);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [help, setHelp] = useState(false);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState("");
  const latestRequest = useRef<symbol | null>(null);
  const adding = useRef(false);
  const dismiss = () => {
    adding.current = false;
    onClose();
  };
  const scan = useCallback(
    async (quiet = false): Promise<void> => {
      const request = Symbol();
      latestRequest.current = request;
      setScanning(true);
      try {
        const state = await scanLocalModels();
        if (request !== latestRequest.current) return;
        setProblem("");
        setLocal(state);
        if (quiet) return;
        const found = state.endpoints.reduce((total, e) => total + e.models.length, 0);
        // With nothing found, say what Ollama is doing, in the window's own words.
        toast(
          found === 0
            ? (ollamaWords(ollamaState(state), hostLabel) ?? "No models found.")
            : `Found ${found} local model${found === 1 ? "" : "s"}.`,
          found === 0 ? "warning" : "success",
        );
      } catch {
        if (request === latestRequest.current)
          setProblem("Couldn't check local models. Check the connection and try again.");
      } finally {
        if (request === latestRequest.current) {
          setScanning(false);
          setLoading(false);
        }
      }
    },
    [hostLabel],
  );

  useEffect(() => {
    let live = true;
    void getLocalModels()
      .then((state) => {
        if (live && !state.error) {
          setLocal(state);
          setLoading(false);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (live) void scan(true);
      });
    const back = () => {
      if (!document.hidden) void scan(true);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      latestRequest.current = null;
      adding.current = false;
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [scan]);

  const ollama = ollamaState(local);
  useEffect(() => {
    if (!opening || ollama === "ready" || ollama === "empty") {
      setOpening(false);
      return;
    }
    let attempts = 0;
    const timer = window.setInterval(() => {
      void scan(true);
      if (++attempts >= 6) setOpening(false);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [opening, ollama, scan]);

  async function launch() {
    setProblem("");
    try {
      await invoke("kleio_open_ollama");
      setOpening(true);
      await scan(true);
    } catch (e) {
      setProblem(
        firstRun
          ? `Couldn’t open Ollama on ${hostLabel}. Open it there and check again.`
          : String(e),
      );
    }
  }

  async function starter() {
    if (busy || !onStarter) return;
    setBusy(true);
    try {
      const pull = await hfPull("Qwen/Qwen3-0.6B-GGUF", { sizeBytes: 639446688, tag: "Q8_0" });
      onStarter(pull);
    } catch (e) {
      setProblem(
        firstRun
          ? "Couldn’t start the download. Check storage and the connection to Ollama, then try again."
          : e instanceof Error
            ? e.message
            : String(e),
      );
    } finally {
      setBusy(false);
    }
  }

  async function add(): Promise<void> {
    if (busy) return;
    if (
      /[?#]|^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/]*@/i.test(url.trim()) ||
      (apiKey.trim() && url.includes(apiKey.trim()))
    ) {
      setAddError(
        "Use the server address without credentials, a query or a fragment. Put the key in the API key field.",
      );
      return;
    }
    adding.current = true;
    setBusy(true);
    setAddError(null);
    try {
      const state = await addLocalEndpoint(url, label.trim() || undefined, apiKey || undefined);
      if (!adding.current) return;
      setLocal(state);
      setUrl("");
      setLabel("");
      setApiKey("");
      setShowAdd(false);
      toast("Endpoint added.", "success");
      // Return to the chooser, not the first Ollama model on a different server.
      if (initialAdd) dismiss();
    } catch (e) {
      if (!adding.current) return;
      setAddError(
        e instanceof Error &&
          /^Endpoint URL (is required|must use http or https|is missing a host)\.$/.test(e.message)
          ? e.message
          : "Couldn't add the server. Check its address and your connection, then try again.",
      );
    } finally {
      adding.current = false;
      setBusy(false);
    }
  }

  async function remove(endpoint: LocalEndpointRow): Promise<void> {
    try {
      const state = await removeLocalEndpoint(endpoint.id);
      setLocal(state);
      toast(`Removed "${endpoint.label}".`, "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  }

  const totalModels = endpoints.reduce((total, e) => total + e.models.length, 0);
  const usable = endpoints
    .find((e) => e.reachable && e.kind === "ollama")
    ?.models.find((m) => m.supportsTools);
  const empty = !loading && !usable && !showAdd && !!onFindModel;
  const canPull = empty && (ollama === "empty" || ollama === "ready");
  const offerStarter = canPull && !!onStarter && ollama === "empty";
  const canLaunch = empty && ollama === "stopped" && hostLabel === THIS_MAC;
  const getOllama = empty && ollama === "missing";
  const canChat = !!(onStartChat && usable);
  const check = (
    <button
      type="button"
      className="modal-btn"
      disabled={scanning || busy}
      onClick={() => void scan()}
      title="Look again for Ollama and every added endpoint"
    >
      <ArrowsClockwiseIcon size={13} aria-hidden="true" /> {scanning ? "Checking…" : "Check again"}
    </button>
  );
  const hint = (
    <button
      type="button"
      className="fc-help"
      aria-label="What is an endpoint?"
      onClick={() => setHelp(true)}
    >
      <QuestionIcon size={17} aria-hidden="true" />
    </button>
  );
  if (help)
    return (
      <SetupHelp
        firstRun={firstRun}
        endpoint
        hostLabel={hostLabel}
        onClose={() => setHelp(false)}
      />
    );

  const title = showAdd ? (
    <>
      <HardDrivesIcon aria-hidden="true" />
      Connect a server
    </>
  ) : (
    <>
      <LaptopIcon aria-hidden="true" />
      {getOllama ? "Get Ollama first" : canChat ? "Local models" : `Use a model on ${hostLabel}`}
    </>
  );
  const back = () => {
    if (initialAdd) return onBack ? onBack() : dismiss();
    adding.current = false;
    setAddError(null);
    setShowAdd((current) => !current);
  };
  return (
    <Modal
      className={firstRun ? "fc-local fr-sheet" : "fc-local"}
      title={firstRun ? title : "Local models"}
      onClose={firstRun && showAdd ? back : dismiss}
    >
      {problem && <p role="alert">{problem}</p>}
      {firstRun && !loading && !showAdd && (
        <>
          {canPull || canChat ? (
            <p>
              Ollama models run on {hostLabel} without a subscription. Tools and connected apps can
              still send data out.
            </p>
          ) : (
            <p role="status">
              <OllamaNotice state={ollama} hostLabel={hostLabel} />
            </p>
          )}
          {canPull && (
            <>
              {ollama === "ready" && <p>Ollama has no models with verified tool support.</p>}
              <div className="fr-list">
                {offerStarter && (
                  <button
                    type="button"
                    className="fr-provider"
                    disabled={busy || scanning}
                    onClick={() => void starter()}
                  >
                    <DownloadSimpleIcon size={20} aria-hidden="true" />
                    <span>
                      <strong>{busy ? "Checking file…" : "Download Qwen3 0.6B & chat"}</strong>Short
                      chats · 639 MB from Hugging Face
                    </span>
                    <CaretRightIcon size={16} aria-hidden="true" />
                  </button>
                )}
                <button type="button" className="fr-provider" disabled={busy} onClick={onFindModel}>
                  <MagnifyingGlassIcon size={20} aria-hidden="true" />
                  <span>
                    <strong>Browse models</strong>Search Hugging Face with Ollama
                  </span>
                  <CaretRightIcon size={16} aria-hidden="true" />
                </button>
              </div>
              <p className="fr-caption">
                Downloads use storage. Running a model uses memory and can drain the battery.
              </p>
            </>
          )}
          <button type="button" className="fr-link" disabled={busy} onClick={back}>
            Connect another server
          </button>
        </>
      )}
      {!firstRun && !loading && !showAdd && (totalModels === 0 || empty) && (
        <div className="mcp-empty" role="status">
          {offerStarter ? (
            <>Start with Qwen3 0.6B for short chats on {hostLabel}. 639 MB from Hugging Face. </>
          ) : ollama === "ready" ? (
            "Ollama has no models with verified tool support. "
          ) : (
            <OllamaNotice state={ollama} hostLabel={hostLabel} />
          )}
          {canPull && (
            <>
              {" "}
              <button
                type="button"
                className="link-btn"
                style={{ ...LINK_STYLE, color: theme.accent }}
                onClick={onFindModel}
              >
                {offerStarter ? "Browse models" : "Find a model"}
              </button>
            </>
          )}
          <div>Using another server? Add an endpoint. {hint}</div>
        </div>
      )}

      {firstRun &&
      (showAdd ||
        (!endpoints.some((e) => e.models.length || e.custom) && !loading)) ? null : loading ? (
        <ListSkeleton rows={4} />
      ) : (
        <div className="mcp-list">
          {endpoints.map((endpoint) => (
            <div key={endpoint.id} style={{ marginBottom: 10 }}>
              <div className="mcp-item">
                <span
                  className="mcp-dot"
                  style={{ color: endpoint.reachable ? theme.success : theme.textDim }}
                  aria-hidden="true"
                >
                  {endpoint.reachable ? "\u25cf" : "\u25cb"}
                </span>
                <span className="mcp-name" style={{ color: theme.text }} title={endpoint.baseUrl}>
                  {endpoint.label}
                </span>
                <span className="mcp-meta" style={{ color: theme.textDim }}>
                  {endpoint.reachable
                    ? `${endpoint.models.length} model${endpoint.models.length === 1 ? "" : "s"}`
                    : endpoint.kind === "ollama" && ollama === "missing"
                      ? "not installed"
                      : (endpoint.reason ?? "not running")}
                </span>
                {endpoint.custom && (
                  <button
                    className="mcp-delete"
                    style={{ color: theme.textDim }}
                    title={`Remove "${endpoint.label}"`}
                    onClick={() => void remove(endpoint)}
                  >
                    <XIcon size={12} weight="bold" aria-hidden="true" />
                  </button>
                )}
              </div>

              {endpoint.models.map((model) => (
                // Informational row, not a control: selection happens in the
                // footer model selector. A row is too narrow for a chip per
                // capability (they overflowed the modal), so one quiet context
                // figure sits inline and the full detail is in the tooltip.
                <div
                  key={model.id}
                  className="local-model-row"
                  style={{ color: model.supportsTools ? theme.text : theme.textDim }}
                  title={modelTooltip(model, endpoint.label)}
                >
                  <span className="local-model-name">{model.rawId}</span>
                  <span className="local-model-meta" style={{ color: theme.textDim }}>
                    {model.supportsTools ? contextLabel(model) : "no tool calling"}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {showAdd ? (
        <>
          {firstRun ? (
            <p>
              Enter an OpenAI-compatible address from a server you trust. Keep secrets out of the
              URL.
            </p>
          ) : (
            <p>
              Only use a server you trust. It receives your messages and any API key you add.
              Charges may apply. Keep secrets out of the URL.
            </p>
          )}
          <div className="modal-label" style={{ color: theme.textMuted, marginTop: 4 }}>
            Endpoint URL {hint}
          </div>
          <input
            className="modal-input"
            style={{ color: theme.text, background: theme.inputBackground, width: "100%" }}
            data-modal-initial-focus={firstRun || undefined}
            aria-label="Endpoint URL"
            value={url}
            placeholder="http://127.0.0.1:1234/v1"
            autoFocus
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void add();
            }}
          />
          <div className="modal-label" style={{ color: theme.textMuted }}>
            Name (optional)
          </div>
          <input
            className="modal-input"
            style={{ color: theme.text, background: theme.inputBackground, width: "100%" }}
            aria-label="Name (optional)"
            value={label}
            placeholder="Workstation"
            onChange={(e) => setLabel(e.target.value)}
          />
          <div className="modal-label" style={{ color: theme.textMuted }}>
            API key (optional)
          </div>
          <input
            className="modal-input"
            style={{ color: theme.text, background: theme.inputBackground, width: "100%" }}
            aria-label="API key (optional)"
            value={apiKey}
            type="password"
            placeholder="Only if your server requires one"
            onChange={(e) => setApiKey(e.target.value)}
          />
          {firstRun && (
            <div className="fr-note">
              <HardDrivesIcon size={17} aria-hidden="true" />
              This server receives your messages and any key you supply. Charges may apply. Here,
              127.0.0.1 means {hostLabel}.
            </div>
          )}
          {addError && (
            <div className="login-status" role="alert" style={{ color: theme.error }}>
              {addError}
            </div>
          )}
        </>
      ) : (
        // Only about the models listed: with none, there is nothing to explain.
        totalModels > 0 && (
          <div className="modal-hint" style={{ color: theme.textDim, marginTop: 12 }}>
            {smallOllamaContext(endpoints) && (
              <>
                Ollama is running these with a small context. Raise Context length in Ollama’s
                settings, then pick the model again.{" "}
              </>
            )}
            Pick a model from the model menu in a chat. A model marked “no tool calling” can’t run
            Kleio’s tools. A “?” after the context size means it isn’t known until the model loads.
          </div>
        )
      )}

      {!showAdd && (canLaunch || getOllama || canChat) && <div className="fc-recheck">{check}</div>}
      <div className="modal-actions">
        {(!firstRun || showAdd) && (
          <button
            className="modal-btn"
            style={firstRun ? undefined : { marginRight: "auto" }}
            onClick={back}
          >
            {showAdd ? "Cancel" : "Add endpoint"}
          </button>
        )}
        {showAdd ? (
          <button
            className="modal-btn primary"
            disabled={!url.trim() || busy}
            onClick={() => void add()}
          >
            {busy ? "Saving\u2026" : firstRun ? "Connect" : "Save"}
          </button>
        ) : (
          <>
            <button
              className="modal-btn modal-btn-close"
              data-modal-initial-focus={firstRun || undefined}
              onClick={onClose}
            >
              {firstRun ? "Back" : "Close"}
            </button>
            {getOllama ? (
              <button
                className="modal-btn primary"
                disabled={scanning}
                onClick={() => void openUrl(OLLAMA_DOWNLOAD_URL)}
              >
                Get Ollama
              </button>
            ) : canLaunch ? (
              <button
                className="modal-btn primary"
                disabled={opening || scanning}
                onClick={() => void launch()}
              >
                {opening ? "Opening…" : "Open Ollama"}
              </button>
            ) : offerStarter && firstRun ? null : offerStarter ? (
              <button
                className="modal-btn primary"
                disabled={busy || scanning}
                onClick={() => void starter()}
              >
                {busy ? "Checking file…" : onStartChat ? "Download & chat" : "Download 639 MB"}
              </button>
            ) : canChat && usable ? (
              <button
                className="modal-btn primary"
                disabled={scanning}
                onClick={() => {
                  onClose();
                  onStartChat?.(usable.id);
                }}
              >
                Start chatting
              </button>
            ) : (
              check
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
