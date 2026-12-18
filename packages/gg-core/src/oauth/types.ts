export interface ChatGPTCatalog {
  models: string[];
  fastModels?: string[];
  efforts?: Record<string, string[]>;
}

export interface OAuthCredentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // ms timestamp
  /** Original token lifetime in seconds (the provider's `expires_in`). Used to
   *  scale the proactive-refresh threshold: short-lived tokens (e.g. Kimi's
   *  15-min access token) must refresh well before expiry, not 60s prior. */
  expiresIn?: number;
  accountId?: string; // Legacy Codex account or namespaced ChatGPT identity
  chatgpt?: ChatGPTCatalog & {
    clientId: string;
    subject: string;
    scopes: string[];
  };
  projectId?: string; // Google Cloud/Code Assist project ID for Gemini OAuth
  baseUrl?: string; // Custom API base URL (e.g. Xiaomi token plan endpoint)
  /** ms timestamp until which this credential's usage window is exhausted.
   *  Set by AuthStorage.markUsageExhausted() when the provider rejects with a
   *  usage/quota stop; while in the future, resolution may skip this credential
   *  in favor of a configured fallback (e.g. Kimi OAuth → Moonshot API key). */
  usageExhaustedUntil?: number;
  /**
   * An API key saved without the provider confirming it (no free check exists,
   * or the check couldn't be reached). Cleared by the first reply that
   * succeeds. Absent on every key saved before this field existed: those count
   * as checked.
   */
  unchecked?: boolean;
  /** Set on a `refused:<key>` entry: when the provider refused this API key (ms). */
  refusedAt?: number;
  /** Set on a `refused:<key>` entry: the HTTP status it was refused with. */
  refusedStatus?: number;
}

export interface OAuthLoginCallbacks {
  onOpenUrl: (url: string) => void;
  /**
   * Collect a pasted authorization code or callback URL.
   *
   * `signal` aborts when the code already arrived another way (the local
   * callback listener won the race) and the prompt should be torn down.
   * Implementations may ignore it — an abandoned promise is simply never
   * awaited — but a terminal prompt should honour it so the line does not
   * linger after login already succeeded.
   */
  onPromptCode: (message: string, signal?: AbortSignal) => Promise<string>;
  onStatus: (message: string) => void;
  /**
   * Aborts when the caller gives up on this sign-in. The login then rejects
   * with `LoginCancelledError` at once and frees what it holds (a polling
   * loop, a local callback port). Omitted by the CLI, which has Ctrl-C.
   */
  signal?: AbortSignal;
}
