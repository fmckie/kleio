import type { ProviderError } from "@kleio/ai";
import {
  ANTHROPIC_API_KEY,
  CLAUDE_SIGN_IN_RETIRED,
  checkApiKey,
  providerStorageKeys,
} from "@kleio/core";
import { describeAuthMethods, getAuthProvider } from "../auth-providers.js";
import type { AuthStorage } from "../auth-storage.js";
import type { OAuthCredentials } from "../oauth/types.js";

/** API keys never expire on their own; this is far enough away to mean that. */
export const API_KEY_TTL_MS = 365 * 24 * 60 * 60 * 1000 * 100;

export interface AskAnthropicKeyOptions {
  ask: (question: string) => Promise<string>;
  print: (line: string, tone: "note" | "warn" | "error") => void;
  /** An old Claude sign-in is on file: say why a key is needed now. */
  signInRetired: boolean;
  check?: typeof checkApiKey;
}

/**
 * Ask for an Anthropic API key in a terminal, saying what it costs first.
 * Undefined when there is nothing to save: no key, or one that can't be used.
 */
export async function askAnthropicKey({
  ask,
  print,
  signInRetired,
  check = checkApiKey,
}: AskAnthropicKeyOptions): Promise<OAuthCredentials | undefined> {
  if (signInRetired)
    print(`${CLAUDE_SIGN_IN_RETIRED} Your old one is still on file, unused.`, "warn");
  const billing = describeAuthMethods("anthropic")[0]?.billing;
  if (billing) print(billing, "note");
  const page = getAuthProvider("anthropic")?.apiKeyUrl;
  if (page) print(`Create a key at ${page}\n`, "note");
  const key = (await ask("Paste your Anthropic API key: ")).trim();
  if (!key) {
    print("No API key provided. Login cancelled.", "error");
    return undefined;
  }
  const result = await check("anthropic", key, ANTHROPIC_API_KEY);
  if (result.verdict === "refused") {
    print(`${result.problem ?? "Anthropic refused this key."} Nothing saved.`, "error");
    return undefined;
  }
  return {
    accessToken: key,
    refreshToken: "",
    expiresAt: Date.now() + API_KEY_TTL_MS,
    ...(result.verdict === "unknown" ? { unchecked: true } : {}),
  };
}

/**
 * Stop using an Anthropic key the API refused. It stays on file, set aside, and
 * the error is marked so its words say whose key it was. A key another window
 * saved meanwhile is left alone.
 */
export async function setAsideRefusedAnthropicKey(
  auth: Pick<AuthStorage, "pickStorageKey" | "setAsideRejectedApiKey">,
  error: ProviderError,
  rejectedToken: string | undefined,
): Promise<void> {
  const storageKey = await auth.pickStorageKey(providerStorageKeys("anthropic"));
  if (!storageKey) return;
  const setAside = await auth.setAsideRejectedApiKey(storageKey, {
    ...(error.statusCode !== undefined ? { status: error.statusCode } : {}),
    ...(rejectedToken !== undefined ? { rejectedToken } : {}),
  });
  if (setAside) error.keyRefused = true;
}
