/**
 * Ask a provider, for free, whether it knows an API key before the key is
 * saved. Every call here is an account or model-list read on the provider's own
 * host: none is billed, and the key is sent nowhere else.
 *
 * The answer is `refused` only on the provider's own "I don't know this key":
 * a 401, or the provider's specific bad-key reply. Anything else (offline, a
 * timeout, a 403, a 429, a 5xx) is `unknown`, so a check can never keep a good
 * key out. A 403 is deliberately not a refusal: it is what a region block or a
 * firewall answers (Sakana's API answers 403 to every request from the EU), and
 * what a key that is known but restricted gets.
 */
import { anthropicCredentialProblem } from "@kleio/ai";
import { probeMiniMaxKey } from "./minimax-region.js";
import { probeXiaomiTokenPlanKey } from "./xiaomi-region.js";

export type KeyCheckVerdict = "accepted" | "refused" | "unknown";

export interface KeyCheckResult {
  verdict: KeyCheckVerdict;
  /** The endpoint that accepted a regional key (MiniMax, Xiaomi Token Plan). */
  baseUrl?: string;
  /** Why the key was refused, in words for the user, when more is known than "no". */
  problem?: string;
}

export interface KeyCheckOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 8000;

/** One GET with the key as a Bearer token. */
async function bearerGet(
  url: string,
  key: string,
  options: KeyCheckOptions,
  /** The provider's own bad-key reply when it isn't a 401. */
  alsoRefused?: (status: number, body: string) => boolean,
  headers: Record<string, string> = {},
): Promise<KeyCheckResult> {
  let res: Response;
  try {
    res = await (options.fetch ?? fetch)(url, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch {
    return { verdict: "unknown" };
  }
  if (res.ok) return { verdict: "accepted" };
  if (res.status === 401) return { verdict: "refused" };
  if (alsoRefused) {
    const body = await res.text().catch(() => "");
    if (alsoRefused(res.status, body)) return { verdict: "refused" };
  }
  return { verdict: "unknown" };
}

/** xAI answers a key it doesn't know with a 400, not a 401. */
function xaiBadKey(status: number, body: string): boolean {
  return status === 400 && /incorrect api key/i.test(body);
}

/** Sign-in tokens and admin keys are refused here, unsent. */
async function checkAnthropicKey(key: string, options: KeyCheckOptions): Promise<KeyCheckResult> {
  const problem = anthropicCredentialProblem(key);
  if (problem) return { verdict: "refused", problem };
  // A key for the whole organization works only when each request names a workspace.
  let needsWorkspace = false;
  const result = await bearerGet(
    "https://api.anthropic.com/v1/models?limit=1",
    key,
    options,
    (status, body) => (needsWorkspace = status === 400 && /anthropic-workspace-id/i.test(body)),
    { "anthropic-version": "2026-10-21" },
  );
  if (result.verdict !== "refused") return result;
  return {
    verdict: "refused",
    problem: needsWorkspace
      ? "This key isn't tied to one workspace, so Kleio can't use it. Create a key for a single workspace in the Claude Console."
      : "Anthropic doesn't accept this key. It may be incomplete, expired or turned off. Check it in the Claude Console.",
  };
}

type Check = (key: string, options: KeyCheckOptions) => Promise<KeyCheckResult>;

/** By storage key, so Xiaomi's two kinds of key each get their own check. */
const CHECKS: Record<string, Check> = {
  anthropic: checkAnthropicKey,
  "anthropic-api": checkAnthropicKey,
  xai: (key, o) => bearerGet("https://api.x.ai/v1/api-key", key, o, xaiBadKey),
  deepseek: (key, o) => bearerGet("https://api.deepseek.com/user/balance", key, o),
  openrouter: (key, o) => bearerGet("https://openrouter.ai/api/v1/key", key, o),
  huggingface: (key, o) => bearerGet("https://huggingface.co/api/whoami-v2", key, o),
  moonshot: (key, o) => bearerGet("https://api.moonshot.ai/v1/models", key, o),
  glm: (key, o) => bearerGet("https://api.z.ai/api/coding/paas/v4/models", key, o),
  "xiaomi-credits": (key, o) => bearerGet("https://api.xiaomimimo.com/v1/models", key, o),
  xiaomi: (key, o) => probeXiaomiTokenPlanKey(key, o),
  minimax: (key, o) => probeMiniMaxKey(key, o),
};

function checkFor(provider: string, variant: string | undefined): Check | undefined {
  // A variant names its own storage key (Xiaomi: `xiaomi` or `xiaomi-credits`).
  const target = variant && Object.hasOwn(CHECKS, variant) ? variant : provider;
  return Object.hasOwn(CHECKS, target) ? CHECKS[target] : undefined;
}

/** Whether `provider` has a free check at all. Sakana has none. */
export function hasKeyCheck(provider: string, variant?: string): boolean {
  return checkFor(provider, variant) !== undefined;
}

/**
 * Whether a check can tell anything about this particular key. False where the
 * provider has no free check (Sakana), and for MiniMax pay-as-you-go keys
 * (`sk-api-`), whose balance endpoint answers a good key and a bad one alike.
 * A Claude key with its own endpoint belongs to a gateway: only Anthropic could
 * be asked, and it must not be sent someone else's key.
 */
export function canCheckKey(storageKey: string, key: string, baseUrl?: string): boolean {
  if (!hasKeyCheck(storageKey)) return false;
  if (storageKey === "anthropic-api" && baseUrl) return false;
  return !(storageKey === "minimax" && key.startsWith("sk-api-"));
}

/** `unknown` for a provider with no check. Never throws. */
export async function checkApiKey(
  provider: string,
  key: string,
  variant?: string,
  options: KeyCheckOptions = {},
): Promise<KeyCheckResult> {
  const check = checkFor(provider, variant);
  if (!check || !key) return { verdict: "unknown" };
  try {
    return await check(key, options);
  } catch {
    return { verdict: "unknown" };
  }
}
