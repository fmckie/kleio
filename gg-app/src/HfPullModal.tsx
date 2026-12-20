import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { DownloadSimpleIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { theme } from "./theme";
import { Modal } from "./Modal";
import { providerLogo } from "./provider-logos";
import { ListSkeleton } from "./Skeleton";
import {
  getLocalModels,
  hfPull,
  hfPullCancel,
  hfPullStatus,
  hfSearch,
  isHfPullEvent,
  scanLocalModels,
  subscribe,
  type HfPullState,
  type HfSearchResult,
  type LocalModelsState,
  type SidecarEvent,
} from "./agent";
import { OllamaNotice } from "./OllamaNotice";
import { ollamaRunning, ollamaState } from "./ollama-state";

interface Props {
  firstRun?: boolean;
  onClose: () => void;
  onStartChat?: (id: string) => void;
  initialPull?: HfPullState;
  /** The host Ollama runs on, as people know it ("this Mac", "mac-mini"). */
  hostLabel?: string;
}

function downloadProblem(error = "") {
  if (/cancel/i.test(error)) return "Download cancelled.";
  if (/upgrade Ollama|version|manifest bug/i.test(error))
    return "Update Ollama on the host before trying again.";
  if (/space|storage|disk/i.test(error))
    return "Check available space on the host before downloading again.";
  if (/changed|size|file/i.test(error))
    return "Check the latest file and download size before trying again.";
  return "The download stopped. Check the connection and make sure Ollama is running before trying again.";
}

function formatSize(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

function DownloadProgress({ pull }: { pull: HfPullState }) {
  const percent = Math.max(0, Math.min(100, Math.round(pull.percent)));
  const [publisher, repo] = pull.repo.split("/");
  const name = (repo || pull.repo).replace(/-GGUF$/i, "").replace(/-(?=\d+(?:\.\d+)?[BM]\b)/i, " ");
  // The host sends the transfer first, then optional speed and time remaining.
  const [transfer, ...stats] = pull.detail?.trim().split(/\s+·\s+/) ?? [];
  const amount =
    transfer && !/^\d+% downloaded$/.test(transfer)
      ? transfer.replace(" / ", " of ")
      : pull.sizeBytes > 0
        ? `${formatSize(pull.sizeBytes)} total`
        : "Downloading…";
  const status =
    pull.phase === "preparing"
      ? "Contacting Ollama…"
      : pull.phase === "verifying"
        ? "Verifying download…"
        : null;
  return (
    <div className="hf-download">
      <div className="hf-download-head" title={pull.model}>
        <img src={providerLogo("huggingface")} alt="Hugging Face" width={32} height={32} />
        <div className="hf-download-model">
          <strong>{name}</strong>
          <span>
            {publisher} / GGUF{pull.tag && ` ${pull.tag}`}
          </span>
        </div>
        <strong className="hf-percent" aria-hidden="true">
          {percent}%
        </strong>
      </div>
      <div
        className="hf-progress"
        role="progressbar"
        aria-label={`Downloading ${pull.model}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="hf-progress-fill" style={{ width: `${percent}%` }} />
      </div>
      <div className="hf-progress-line">
        {status ? (
          <span role="status">{status}</span>
        ) : (
          <>
            <span>{amount}</span>
            {stats.length > 0 && (
              <span className="hf-transfer-stats">
                {stats.map((stat) => (
                  <span key={stat}>
                    {/^(?:\d+h)?(?:\d+m)?\d+s$/.test(stat)
                      ? `${stat.replace(/([hm])(?=\d)/g, "$1 ")} left`
                      : stat}
                  </span>
                ))}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  return n.toLocaleString("en-US");
}

/**
 * Search Hugging Face and pull a model through Ollama, all in one modal:
 * review the selected file, then confirm the download. Pull state lives
 * in the sidecar, so closing this modal mid-download never cancels it —
 * reopening (or any later open) reattaches to the running pull.
 */
export function HfPullModal({
  firstRun = false,
  onClose,
  hostLabel = "your host",
  initialPull,
  onStartChat,
}: Props): React.ReactElement {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<HfSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [pull, setPull] = useState<HfPullState | null>(initialPull ?? null);
  const [selected, setSelected] = useState<HfSearchResult | null>(null);
  const [verified, setVerified] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState("");
  const startRequested = useRef(initialPull?.model);
  const startIfRequested = useEffectEvent((completed: string, id: string) => {
    if (startRequested.current !== completed || !onStartChat) return;
    startRequested.current = undefined;
    onClose();
    onStartChat(id);
  });
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  // What Ollama is doing on the host. A download goes into Ollama, so with
  // Ollama missing or stopped there is nothing to search for yet. `null` until
  // the host has answered once.
  const [local, setLocal] = useState<LocalModelsState | null>(null);
  const [checking, setChecking] = useState(false);

  /** Ask the host to look again. Resolves to whether Ollama is running now. */
  const checkOllama = useCallback(async (): Promise<boolean> => {
    setChecking(true);
    try {
      const state = await scanLocalModels();
      setLocal(state);
      return ollamaRunning(ollamaState(state));
    } catch {
      // The host didn't answer: keep what was last known.
      return false;
    } finally {
      setChecking(false);
    }
  }, []);

  // The last scan at once, then a fresh look: Ollama may have been opened since.
  useEffect(() => {
    let cancelled = false;
    void getLocalModels()
      .then((state) => {
        if (!cancelled) setLocal((current) => current ?? state);
      })
      .catch(() => {});
    void checkOllama();
    return () => {
      cancelled = true;
    };
  }, [checkOllama]);

  // A progress event is newer than the opening snapshot, even if the snapshot arrives last.
  useEffect(() => {
    let acceptSnapshot = true;
    const unsubscribe = subscribe((event: SidecarEvent) => {
      if (!isHfPullEvent(event)) return;
      acceptSnapshot = false;
      setPull(event.data);
      if (event.data.phase !== "success") {
        setVerified(null);
        setVerifyError("");
      }
    });
    void hfPullStatus().then((state) => {
      if (!acceptSnapshot) return;
      if (
        state &&
        ((state.phase !== "success" && state.phase !== "error") ||
          state.model === initialPull?.model)
      )
        setPull(state);
    });
    return () => {
      acceptSnapshot = false;
      unsubscribe();
    };
  }, [initialPull]);

  // Debounced search: nothing under 2 chars, and a stale response for an older
  // query must never overwrite a newer one.
  useEffect(() => {
    const q = query.trim();
    if (selected || pull) return;
    if (q.length < 2) {
      setResults(null);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    let live = true;
    const timer = setTimeout(() => {
      void hfSearch(q)
        .then((rows) => {
          if (!live) return;
          setResults(rows);
          setHighlight(0);
          setSearchError(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          setResults([]);
          setSearchError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (live) setSearching(false);
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
      setSearching(false);
    };
  }, [query, selected, pull]);

  async function start(): Promise<void> {
    if (starting || !selected?.sizeBytes || selected.tag === undefined) return;
    setStarting(true);
    setSearchError(null);
    try {
      const started = await hfPull(selected.id, {
        sizeBytes: selected.sizeBytes,
        tag: selected.tag,
      });
      setPull((prev) => prev ?? started);
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : String(e));
      // The host refuses a download when Ollama stopped answering: look again,
      // so the window says what to do instead of leaving a search that can't work.
      void checkOllama();
    } finally {
      setStarting(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (!results || results.length === 0 || pull) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!searching) setSelected(results[highlight]);
    }
  }

  const installing = pull !== null && pull.phase !== "success" && pull.phase !== "error";
  const done = pull?.phase === "success";
  const failed = pull?.phase === "error";
  const ollama = local ? ollamaState(local) : null;
  // Known not to be running. Unknown (no answer yet) never blocks.
  const needsOllama = ollama !== null && !ollamaRunning(ollama);

  // A download that failed may have failed for want of Ollama: look, so the
  // next step offered is the one that can work.
  useEffect(() => {
    if (failed) void checkOllama();
  }, [failed, checkOllama]);

  const completed = done ? pull.model : null;
  useEffect(() => {
    if (!completed) return;
    let live = true;
    void scanLocalModels()
      .then((state) => {
        if (!live) return;
        const id = completed.toLowerCase().replace(/:latest$/, "");
        const model = state.endpoints
          .find((e) => e.reachable && e.kind === "ollama")
          ?.models.find((m) => m.rawId.toLowerCase().replace(/:latest$/, "") === id);
        if (!model?.supportsTools) {
          setVerifyError(
            !firstRun
              ? "Downloaded, but Ollama hasn’t confirmed tool support. Check Local models or choose another model."
              : model?.supportsTools === false
                ? "The model downloaded, but Ollama reports it doesn’t support Kleio’s tools."
                : "The model downloaded, but Ollama hasn’t confirmed it can use Kleio’s tools.",
          );
          return;
        }
        setVerified(model.id);
        startIfRequested(completed, model.id);
      })
      .catch(() => {
        if (!live) return;
        setVerifyError(
          firstRun
            ? "The model downloaded, but Kleio couldn’t check tool support with Ollama."
            : "Couldn't verify the download. Check Local models again.",
        );
      });
    return () => {
      live = false;
    };
  }, [completed, firstRun]);

  function searchAgain(): void {
    startRequested.current = undefined;
    setVerified(null);
    setVerifyError("");
    setSelected(null);
    setCancelFailed(false);
    setPull(null);
    setQuery("");
    setResults(null);
  }

  const firstRunRecovery = firstRun && (failed || (done && !!verifyError));
  const reviewing = firstRun && !pull && !needsOllama && !!selected;
  const reviewBack = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (reviewing) reviewBack.current?.focus();
  }, [reviewing]);
  const title = pull
    ? failed
      ? "Download interrupted"
      : done
        ? verified
          ? "Model available"
          : verifyError
            ? "Tool support not confirmed"
            : "Checking the downloaded model"
        : "Downloading model"
    : reviewing
      ? `Download ${selected.id}?`
      : "Find a model";
  return (
    <Modal
      title={
        firstRun ? (
          <>
            {pull || reviewing ? (
              <DownloadSimpleIcon aria-hidden="true" />
            ) : (
              <MagnifyingGlassIcon aria-hidden="true" />
            )}
            {title}
          </>
        ) : installing ? (
          "Downloading model"
        ) : (
          "Add a Hugging Face model"
        )
      }
      onClose={onClose}
      className={firstRun ? "hf-modal fr-sheet" : "hf-modal"}
    >
      {!pull && ollama === null && <ListSkeleton rows={2} />}

      {!pull && needsOllama && ollama && (
        <div className="mcp-empty" role="status" style={{ color: theme.textMuted }}>
          Models from Hugging Face are downloaded into Ollama.{" "}
          <OllamaNotice state={ollama} hostLabel={hostLabel} />
        </div>
      )}

      {!pull && ollama !== null && !needsOllama && (
        <>
          {!reviewing && (
            <>
              {firstRun && (
                <p>
                  Search Hugging Face for chat models with tools that work with Ollama on{" "}
                  {hostLabel}.
                </p>
              )}
              <div className="modal-label" style={{ color: theme.textMuted }}>
                {firstRun
                  ? "Search models"
                  : "Chat models with tools. Select one to review before downloading."}
              </div>
              <input
                className="modal-input"
                style={{ color: theme.text, background: theme.inputBackground, width: "100%" }}
                value={query}
                placeholder="qwen3 coder, smollm2, llama…"
                autoFocus
                role="combobox"
                aria-expanded={!selected && results !== null && results.length > 0}
                aria-controls="hf-search-results"
                aria-activedescendant={
                  !selected && results && results.length > 0 ? `hf-result-${highlight}` : undefined
                }
                aria-autocomplete="list"
                aria-label="Search Hugging Face models"
                disabled={starting}
                onChange={(e) => {
                  setSelected(null);
                  setResults(null);
                  setSearchError(null);
                  setQuery(e.target.value);
                }}
                onKeyDown={selected ? undefined : onKeyDown}
              />
            </>
          )}
          {searching && <ListSkeleton rows={3} />}

          {!searching && searchError && (
            <div className="login-status" style={{ color: theme.error }} role="alert">
              {firstRun
                ? selected
                  ? downloadProblem(searchError)
                  : "Couldn’t search Hugging Face. Check the connection and try again."
                : searchError}
            </div>
          )}

          {!searching && results && results.length === 0 && !searchError && (
            <div
              className="hf-empty"
              role={firstRun ? "status" : undefined}
              style={{ color: theme.textDim }}
            >
              No chat models with tools matched. Try a shorter search.
            </div>
          )}

          {selected && (
            <div className="fc-selection">
              {firstRun ? (
                <p>Check the publisher and how much space the model needs.</p>
              ) : (
                <strong>{selected.id}</strong>
              )}
              {selected.sizeBytes && selected.tag !== undefined ? (
                <>
                  {firstRun && (
                    <>
                      <dl>
                        <dt>Publisher</dt>
                        <dd>{selected.id.split("/")[0]}</dd>
                        <dt>Source</dt>
                        <dd>Hugging Face via Ollama</dd>
                        <dt>Download</dt>
                        <dd>
                          {formatSize(selected.sizeBytes)} · GGUF {selected.tag}
                        </dd>
                        <dt>Runs on</dt>
                        <dd>{hostLabel}</dd>
                      </dl>
                      <p className="fr-caption">
                        Kleio checks tool support after download. Running a model uses memory. Tools
                        and connected apps can still send data out.
                      </p>
                    </>
                  )}
                  <details>
                    <summary>Model details</summary>
                    <dl>
                      <dt>Publisher</dt>
                      <dd>{selected.id.split("/")[0]}</dd>
                      <dt>File format</dt>
                      <dd>GGUF {selected.tag}</dd>
                      <dt>Runs with</dt>
                      <dd>Ollama on {hostLabel}</dd>
                      <dt>Transfer time</dt>
                      <dd>
                        About {Math.max(1, Math.round(selected.sizeBytes / 375000000))} min at 50
                        Mbps
                      </dd>
                      <dt>Best for</dt>
                      <dd>
                        {selected.sizeBytes < 1e9
                          ? "Short chats and simple drafts"
                          : "Chat and tool use"}
                      </dd>
                      <dt>Limitations</dt>
                      <dd>
                        {selected.sizeBytes < 1e9
                          ? "May struggle with long tasks"
                          : "Speed depends on available memory"}
                      </dd>
                      <dt>On the Hub</dt>
                      <dd>
                        {formatCount(selected.downloads)} downloads, {formatCount(selected.likes)}{" "}
                        likes
                      </dd>
                    </dl>
                  </details>
                </>
              ) : (
                <p role="alert">
                  Update Kleio on {hostLabel} to check the file size and tool support before
                  downloading.
                </p>
              )}
            </div>
          )}
          {!searching && !selected && results && results.length > 0 && (
            <ul
              id="hf-search-results"
              role="listbox"
              aria-label="Hugging Face models"
              className="hf-results"
            >
              {results.map((r, i) => (
                <li
                  key={r.id}
                  id={`hf-result-${i}`}
                  role="option"
                  aria-selected={i === highlight}
                  className="hf-result"
                  style={{
                    borderColor: i === highlight ? theme.borderStrong : "transparent",
                    color: theme.text,
                  }}
                  onMouseEnter={() => setHighlight(i)}
                  onClick={() => setSelected(r)}
                >
                  <span className="hf-result-name">{r.id}</span>
                  <span className="hf-result-meta" style={{ color: theme.textDim }}>
                    {r.sizeBytes
                      ? formatSize(r.sizeBytes)
                      : `${formatCount(r.downloads)} downloads`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {!searching && starting && (
            <div className="login-status" style={{ color: theme.textMuted }}>
              Starting download…
            </div>
          )}
        </>
      )}

      {pull &&
        installing &&
        (firstRun &&
        (pull.phase !== "downloading" || !(pull.sizeBytes > 0 && Number.isFinite(pull.percent))) ? (
          <div className="fr-busy" role="status">
            {pull.phase === "verifying"
              ? "Verifying download"
              : pull.phase === "preparing"
                ? "Preparing download"
                : "Downloading"}{" "}
            on {hostLabel}…
          </div>
        ) : (
          <DownloadProgress pull={pull} />
        ))}
      {installing && cancelFailed && <p role="alert">Couldn’t cancel the download. Try again.</p>}
      {pull && !installing && (
        <div aria-live="polite">
          <div className="hf-install-name" style={{ color: theme.text }}>
            {pull.model}
          </div>
          <div className="hf-install-sub" style={{ color: theme.textDim }}>
            {pull.sizeBytes > 0 ? `${formatSize(pull.sizeBytes)} · ` : ""}
            {pull.tag ? `${pull.tag} quant` : "default file"}
          </div>

          {done && (
            <div
              className={firstRun && !verified && !verifyError ? "fr-busy" : "login-status"}
              role={verifyError ? "alert" : "status"}
              style={{
                color: verifyError ? theme.error : verified ? theme.success : theme.textMuted,
              }}
            >
              {verifyError ||
                (verified
                  ? "Installed. Ollama confirmed tool support."
                  : "Checking tool support in Ollama…")}
            </div>
          )}

          {failed && (
            <div className="login-status" style={{ color: theme.error }} role="alert">
              {firstRun ? downloadProblem(pull.error) : (pull.error ?? "The download failed.")}
              {firstRun &&
                !needsOllama &&
                " Search for the same model and select it to review the download."}
            </div>
          )}
          {failed && needsOllama && ollama && (
            <div className="mcp-empty" role="status" style={{ color: theme.textMuted }}>
              <OllamaNotice state={ollama} hostLabel={hostLabel} />
            </div>
          )}
        </div>
      )}

      <div className="modal-actions">
        {!pull && !needsOllama && selected && (
          <button
            type="button"
            className="modal-btn"
            ref={reviewBack}
            disabled={starting}
            onClick={() => {
              setSelected(null);
              setSearchError(null);
            }}
          >
            Back
          </button>
        )}
        {installing && (
          <button
            className="modal-btn"
            style={{ marginRight: "auto", color: theme.error }}
            disabled={firstRun && cancelling}
            onClick={() => {
              if (!firstRun) return void hfPullCancel();
              startRequested.current = undefined;
              setCancelFailed(false);
              setCancelling(true);
              void hfPullCancel()
                .catch(() => setCancelFailed(true))
                .finally(() => setCancelling(false));
            }}
          >
            {cancelling ? "Cancelling…" : "Cancel download"}
          </button>
        )}
        {/* Another download can only work with Ollama up: until it is, the
            step offered is the one that gets it there. */}
        {!needsOllama && (firstRun ? done && verified : done || failed) && (
          <button className="modal-btn" style={{ marginRight: "auto" }} onClick={searchAgain}>
            Download another
          </button>
        )}
        {/* modal-btn-close: it does what the head's × does (kleio-phone.css). */}
        {!reviewing && (
          <button className="modal-btn modal-btn-close" onClick={onClose}>
            {installing || (firstRun && done && !verified && !verifyError)
              ? "Hide"
              : firstRunRecovery
                ? "Close"
                : done
                  ? "Done"
                  : firstRun
                    ? "Back"
                    : "Close"}
          </button>
        )}
        {firstRunRecovery && !needsOllama && (
          <button type="button" className="modal-btn primary" autoFocus onClick={searchAgain}>
            {failed ? "Back to models" : "Choose another model"}
          </button>
        )}
        {!pull && !needsOllama && !!selected?.sizeBytes && selected.tag !== undefined && (
          <button
            type="button"
            className="modal-btn primary"
            disabled={starting || checking}
            onClick={() => void start()}
          >
            Download {formatSize(selected.sizeBytes)}
          </button>
        )}
        {done && verified && onStartChat && (
          <button
            className="modal-btn primary"
            onClick={() => {
              onClose();
              onStartChat(verified);
            }}
          >
            Start chatting
          </button>
        )}
        {needsOllama && !installing && !done && (
          <button
            className="modal-btn primary"
            disabled={checking}
            onClick={() =>
              void checkOllama().then((running) => {
                // Back to the search once Ollama is up, with the failure cleared.
                if (running && failed) searchAgain();
              })
            }
          >
            {checking ? "Checking…" : "Check again"}
          </button>
        )}
      </div>
    </Modal>
  );
}
