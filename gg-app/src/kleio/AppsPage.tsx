// Apps: the services Kleio and every Blob can use for you (Gmail, Calendar,
// Notion…), through Composio on the Mac mini. Sign-in happens in the browser,
// and the page notices when it's done.
//
// This file loads, searches, connects and disconnects; the markup is the shelf
// (AppsShelf.tsx).
//
// Logos come from Composio's logo CDN, addressed by the app's slug — never
// from the catalogue's free-form logo links, which can point anywhere. The
// app's content security policy allows images from that one origin only.

import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "../agent";
import { Badge } from "../Badge";
import { SettingsHeaderStatus } from "../settings-header";
import { theme } from "../theme";
import {
  connectToolkit,
  disconnect,
  listConnections,
  listToolkits,
  errorText,
  getSetupStatus,
  KleioApiError,
  removeSetupKey,
  type Connection,
  type SetupStatus,
  type Toolkit,
} from "./kleioApi";
import { connectionState, type ConnectionState } from "./connectionState";
import { AppsShelf } from "./AppsShelf";
import { takeSettingsIntent } from "./settingsIntent";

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
const SEARCH_DEBOUNCE_MS = 300;
/** While a sign-in is open in the browser, check back this often. */
const PENDING_POLL_MS = 4_000;

/** Composio's logo for an app, or null for a slug that isn't one. */
export function logoUrl(slug: string): string | null {
  return SLUG.test(slug) ? `${LOGO_ORIGIN}/api/${slug.toLowerCase()}` : null;
}

// In its own file so Overview can read an app's state without loading this page.
export { connectionState, type ConnectionState };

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

export function AppsPage(): React.ReactElement {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [search, setSearch] = useState("");
  const [toolkits, setToolkits] = useState<Toolkit[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const listRequest = useRef(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [connectError, setConnectError] = useState<{
    target: string;
    text: string;
    needsKeys: boolean;
  } | null>(null);
  /** Apps found to need no sign-in after a connect was refused (older hosts). */
  const [noSignIn, setNoSignIn] = useState<ReadonlySet<string>>(new Set());
  const query = useRef(0);
  // Who may change the Composio key, and where it is kept. Null until the host
  // says, and for an older host that can't: as before then.
  const [keys, setKeys] = useState<SetupStatus | null>(null);
  const loadKeys = useCallback(async (): Promise<void> => {
    try {
      setKeys(await getSetupStatus());
    } catch {
      setKeys(null);
    }
  }, []);
  useEffect(() => void loadKeys(), [loadKeys]);

  const load = useCallback(async (): Promise<void> => {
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
    void load();
    // Back from the browser's sign-in: refresh when the window regains focus,
    // or is on screen again (the iPhone, coming back from Safari).
    const again = (): void => {
      if (document.visibilityState !== "hidden") void load();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  const waiting = connections.some((c) => connectionState(c.status) === "pending");
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => void load(), PENDING_POLL_MS);
    return () => window.clearInterval(id);
  }, [waiting, load]);

  useEffect(() => {
    const request = ++query.current;
    setToolkits(null);
    setCursor(null);
    setLoadingMore(false);
    setSearchError(null);
    if (!configured) return;
    const text = search.trim();
    const timer = window.setTimeout(() => {
      listToolkits(text ? { search: text } : {})
        .then((page) => {
          if (request !== query.current) return;
          setToolkits(page.toolkits);
          setCursor(page.nextCursor);
        })
        .catch((e: unknown) => {
          if (request === query.current) setSearchError(errorText(e));
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [configured, search, attempt]);

  async function more(): Promise<void> {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setSearchError(null);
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
      if (request === query.current) setSearchError(errorText(e));
    } finally {
      if (request === query.current) setLoadingMore(false);
    }
  }

  async function connect(slug: string, target: string): Promise<void> {
    if (pending) return;
    setPending(target);
    setConnectError(null);
    try {
      const r = await connectToolkit(slug);
      await openUrl(r.redirectUrl);
      await load();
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

  // What Overview's Fix asked this page for, if it did: read once.
  const [toReconnect] = useState(() => takeSettingsIntent() === "apps-fix");
  const connected = connections.filter((c) => connectionState(c.status) === "connected");
  return (
    <>
      <SettingsHeaderStatus>
        {configured === true && (
          <Badge color={connected.length > 0 ? theme.success : undefined}>
            {`${connected.length} connected`}
          </Badge>
        )}
      </SettingsHeaderStatus>
      <AppsShelf
        words={{ logoUrl, categoryLabel, authConfigsUrl: COMPOSIO_AUTH_CONFIGS_URL }}
        configured={configured}
        connections={connections}
        listFailed={listFailed}
        connectError={connectError}
        searchError={searchError}
        onRetrySearch={() => {
          if (cursor) void more();
          else setAttempt((n) => n + 1);
        }}
        search={search}
        onSearch={setSearch}
        toolkits={toolkits}
        hasMore={cursor !== null}
        loadingMore={loadingMore}
        onMore={() => void more()}
        pending={pending}
        noSignIn={noSignIn}
        keys={keys}
        focusReconnect={toReconnect}
        onConnect={(slug, target) => void connect(slug, target)}
        onRetry={() => void load()}
        onDisconnect={async (c) => {
          await disconnect(c.id);
          await load();
        }}
        onKeySaved={(status) => {
          setKeys(status);
          void load();
        }}
        onRemoveKey={async () => {
          setKeys(await removeSetupKey("composio"));
          await load();
        }}
      />
    </>
  );
}
