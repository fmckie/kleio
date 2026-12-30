import type { AuthStorage } from "@kleio/coder/auth";
import type { SupportedAuthProvider } from "./types.js";

export interface LiveCredential {
  apiKey: string;
  accountId?: string | undefined;
  /** Present for Anthropic: a gateway key must only be sent to its own gateway. */
  baseUrl?: string | undefined;
}

/** The credential to send to `provider` now, with the endpoint it belongs to. */
export async function liveCredential(
  auth: AuthStorage,
  provider: SupportedAuthProvider,
  options?: { forceRefresh?: boolean },
): Promise<LiveCredential> {
  const creds = await auth.resolveCredentials(provider, options);
  return {
    apiKey: creds.accessToken,
    accountId: creds.accountId,
    ...(provider === "anthropic" ? { baseUrl: creds.baseUrl } : {}),
  };
}
