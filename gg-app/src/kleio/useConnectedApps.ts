// Your apps through Composio: which are connected, signing in to one in the browser,
// and noticing when that is done. Connections belong to the whole install, so every
// specialist can use each one. The Apps page and a specialist's form and chat share this.
//
// Logos come from Composio's logo CDN, addressed by the app's slug, never from the
// catalogue's free-form logo links, which can point anywhere. The app's content
// security policy allows images from that one origin only.

import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "../agent";
import { connectionState } from "./connectionState";
import {
  connectToolkit,
  disconnect as disconnectAccount,
  errorText,
  getSetupStatus,
  KleioApiError,
  listConnections,
  listToolkits,
  removeSetupKey,
  type Connection,
  type SetupStatus,
  type Toolkit,
} from "./kleioApi";

/** The one image origin the CSP allows (src-tauri/tauri.conf.json). */
export const LOGO_ORIGIN = "https://logos.composio.dev";
/** Where an app's own developer keys are added (Composio's auth configs). */
export const COMPOSIO_AUTH_CONFIGS_URL = "https://dashboard.composio.dev/~/project/auth-configs";

/** What went wrong with an app, in words. Older hosts pass Composio's raw
 *  JSON as the detail; its own message is the readable part. */
export function appErrorText(e: unknown): string {
  if (!(e instanceof KleioApiError) || e.message !== "composio") return errorText(e);
  let detail = e.detail?.trim() ?? "";
  if (detail.startsWith("{")) {
    try {
      const err = (JSON.parse(detail) as { error?: { message?: unknown } }).error;
      if (typeof err?.message === "string") detail = err.message;
    } catch {
      // Not JSON after all: show it as it came.
    }
  }
  if (/does not require authentication/i.test(detail))
    return "This app doesn't need a sign-in. Kleio and your specialists can already use it.";
  if (/does not manage auth/i.test(detail))
    return "Composio has no ready-made sign-in for this app. Add your own developer keys for it in Composio, then connect again.";
  return detail ? `Composio couldn't do that: ${detail}` : "Composio couldn't do that.";
}

/** A failed connect that only your own keys in Composio can fix. */
function needsSetup(e: unknown): boolean {
  if (!(e instanceof KleioApiError)) return false;
  return e.code === "needs_setup" || /does not manage auth/i.test(e.detail ?? "");
}

/** A connect refused because the app needs no sign-in at all. */
function needsNoSignIn(e: unknown): boolean {
  if (!(e instanceof KleioApiError)) return false;
  return e.code === "no_auth" || /does not require authentication/i.test(e.detail ?? "");
}

const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** Composio's logo for an app, or null for a slug that isn't one. */
export function logoUrl(slug: string): string | null {
  return SLUG.test(slug) ? `${LOGO_ORIGIN}/api/${slug.toLowerCase()}` : null;
}

const ACRONYMS = new Set(["ai", "api", "ats", "cms", "crm", "erp", "hr", "it", "seo", "sms"]);

/**
 * An app's first category in sentence case, acronyms kept whole:
 * "developer tools" → "Developer tools", "ai" → "AI".
 */
export function categoryLabel(categories: readonly string[]): string | null {
  const words = (categories[0] ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return words
    .map((w, i) =>
      ACRONYMS.has(w) ? w.toUpperCase() : i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w,
    )
    .join(" ");
}

const SEARCH_DEBOUNCE_MS = 300;
/** While a sign-in is open in the browser, check back this often. */
const PENDING_POLL_MS = 4_000;

export interface ConnectError {
  target: string;
  text: string;
  needsKeys: boolean;
}

export interface ConnectedApps {
  /** Whether the host has a Composio key; null until it says. */
  configured: boolean | null;
  connections: Connection[];
  /** The host couldn't be asked the last time. What was read before stays. */
  listFailed: boolean;
  /** What is being connected: the `target` given to `connect`. */
  pending: string | null;
  connectError: ConnectError | null;
  /** Apps found to need no sign-in after a connect was refused (older hosts). */
  noSignIn: ReadonlySet<string>;
  /** Who may change the Composio key, and where it is kept. Null when the host can't say. */
  keys: SetupStatus | null;
  refresh: () => Promise<void>;
  /** Opens the app's sign-in in the browser. `target` says where a failure is shown. */
  connect: (slug: string, target?: string) => Promise<void>;
  /** Throws when it couldn't. */
  disconnect: (connection: Connection) => Promise<void>;
  keySaved: (status: SetupStatus) => void;
  /** Throws when it couldn't. */
  removeKey: () => Promise<void>;
}

/** Reads nothing until `on`. */
export function useConnectedApps(on = true): ConnectedApps {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const listRequest = useRef(0);
  const [connectError, setConnectError] = useState<ConnectError | null>(null);
  const [noSignIn, setNoSignIn] = useState<ReadonlySet<string>>(new Set());
  const [keys, setKeys] = useState<SetupStatus | null>(null);

  useEffect(() => {
    if (!on) return;
    getSetupStatus().then(setKeys, () => setKeys(null));
  }, [on]);

  const refresh = useCallback(async (): Promise<void> => {
    const request = ++listRequest.current;
    try {
      const r = await listConnections();
      if (request !== listRequest.current) return;
      setConfigured(r.configured);
      setConnections(r.connections);
      setListFailed(false);
    } catch {
      if (request === listRequest.current) setListFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!on) return;
    void refresh();
    // Back from the browser's sign-in: refresh when the window regains focus,
    // or is on screen again (the iPhone, coming back from Safari).
    const again = (): void => {
      if (document.visibilityState !== "hidden") void refresh();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [on, refresh]);

  const waiting = on && connections.some((c) => connectionState(c.status) === "pending");
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => void refresh(), PENDING_POLL_MS);
    return () => window.clearInterval(id);
  }, [waiting, refresh]);

  async function connect(slug: string, target = slug): Promise<void> {
    if (pending) return;
    setPending(target);
    setConnectError(null);
    try {
      const r = await connectToolkit(slug);
      await openUrl(r.redirectUrl);
      await refresh();
    } catch (e) {
      if (needsNoSignIn(e)) {
        // Nothing to connect: show the app as ready instead of an error.
        setNoSignIn((s) => new Set(s).add(slug));
      } else {
        setConnectError({ target, text: appErrorText(e), needsKeys: needsSetup(e) });
      }
    } finally {
      setPending(null);
    }
  }

  return {
    configured,
    connections,
    listFailed,
    pending,
    connectError,
    noSignIn,
    keys,
    refresh,
    connect,
    disconnect: async (connection) => {
      await disconnectAccount(connection.id);
      await refresh();
    },
    keySaved: (status) => {
      setKeys(status);
      void refresh();
    },
    removeKey: async () => {
      setKeys(await removeSetupKey("composio"));
      await refresh();
    },
  };
}

export interface AppCatalogue {
  search: string;
  setSearch: (text: string) => void;
  /** The page of apps found; null while it loads. */
  toolkits: Toolkit[] | null;
  hasMore: boolean;
  loadingMore: boolean;
  more: () => void;
  error: string | null;
  retry: () => void;
}

/** Every app that could be connected, searched on the host. Reads nothing until `on`. */
export function useAppCatalogue(on: boolean | null): AppCatalogue {
  const [search, setSearch] = useState("");
  const [toolkits, setToolkits] = useState<Toolkit[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const query = useRef(0);

  useEffect(() => {
    const request = ++query.current;
    setToolkits(null);
    setCursor(null);
    setLoadingMore(false);
    setError(null);
    if (!on) return;
    const text = search.trim();
    const timer = window.setTimeout(() => {
      listToolkits(text ? { search: text } : {})
        .then((page) => {
          if (request !== query.current) return;
          setToolkits(page.toolkits);
          setCursor(page.nextCursor);
        })
        .catch((e: unknown) => {
          if (request === query.current) setError(errorText(e));
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [on, search, attempt]);

  async function more(): Promise<void> {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    const request = query.current;
    const text = search.trim();
    try {
      const p = await listToolkits({ ...(text ? { search: text } : {}), cursor });
      if (request !== query.current) return;
      setToolkits((cur) => {
        const seen = new Set((cur ?? []).map((t) => t.slug));
        return [...(cur ?? []), ...p.toolkits.filter((t) => !seen.has(t.slug))];
      });
      setCursor(p.nextCursor);
    } catch (e) {
      if (request === query.current) setError(errorText(e));
    } finally {
      if (request === query.current) setLoadingMore(false);
    }
  }

  return {
    search,
    setSearch,
    toolkits,
    hasMore: cursor !== null,
    loadingMore,
    more: () => void more(),
    error,
    retry: () => {
      if (cursor) void more();
      else setAttempt((n) => n + 1);
    },
  };
}
