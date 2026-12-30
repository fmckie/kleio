import { ProviderError } from "./errors.js";

/**
 * What a string given to Kleio as an Anthropic credential really is. Kleio may
 * only use API keys: a Claude sign-in token belongs to Anthropic's own apps,
 * and an admin key can't call Claude.
 */
export type AnthropicCredentialKind = "api_key" | "sign_in" | "admin_key" | "unknown";

// Matched anywhere: people paste "Bearer …" and whole credential files.
const SIGN_IN_TOKEN = /sk-ant-(?:oat|ort|sid)/i;
const ADMIN_KEY = /sk-ant-(?:admin|api01-)/i;
const API_KEY = /^sk-ant-api/i;

export function anthropicCredentialKind(credential: string): AnthropicCredentialKind {
  const text = credential.trim();
  if (SIGN_IN_TOKEN.test(text)) return "sign_in";
  if (ADMIN_KEY.test(text)) return "admin_key";
  return API_KEY.test(text) ? "api_key" : "unknown";
}

/** Why Kleio won't use this credential, in words for the user, or undefined when it may. */
export function anthropicCredentialProblem(credential: string): string | undefined {
  switch (anthropicCredentialKind(credential)) {
    case "sign_in":
      return "That's a Claude sign-in token, not an API key. Kleio only works with an Anthropic API key, which is billed separately from any Claude plan. Create one in the Claude Console.";
    case "admin_key":
      return "That's an Anthropic admin key, which can't run Claude. Create a regular API key in the Claude Console.";
    default:
      return undefined;
  }
}

/** The key to send, or an error raised before anything reaches the network. */
export function requireAnthropicApiKey(credential: string | undefined): string {
  const key = credential?.trim();
  if (!key) {
    throw new ProviderError(
      "anthropic",
      "Anthropic needs an API key. Add one in AI Providers; it is billed separately from any Claude plan.",
      { source: "auth" },
    );
  }
  const problem = anthropicCredentialProblem(key);
  if (problem) throw new ProviderError("anthropic", problem, { source: "auth" });
  return key;
}
