import {
  formatError,
  ProviderError,
  ResponseStalledError,
  VideoUnsupportedError,
  type ErrorDisplayOptions,
  type FormattedError,
} from "./errors.js";
import { parseFastModeRejection } from "./fast-mode.js";

/** Display meaning is separate from retry policy: a hard stop is not always a plan limit. */
export type ChatErrorReason =
  | "usage_limit"
  | "billing"
  | "quota"
  | "rate_limit"
  | "model_access"
  | "auth"
  | "key_refused"
  | "network"
  | "capability"
  | "context"
  | "update"
  | "provider"
  | "unknown";

export interface FormattedChatError extends FormattedError {
  reason: ChatErrorReason;
}

function causeCode(error: unknown): string {
  if (!(error instanceof Error) || !error.cause || typeof error.cause !== "object") return "";
  const cause = error.cause;
  if ("code" in cause && typeof cause.code === "string") return cause.code;
  if ("type" in cause && typeof cause.type === "string") return cause.type;
  return "";
}

/** Compact, factual desktop copy. Raw provider detail never becomes an executable action. */
export function formatChatError(error: unknown, display?: ErrorDisplayOptions): FormattedChatError {
  const base = formatError(error, display);
  const raw = error instanceof Error ? error.message : "";
  const code = causeCode(error);
  const text = `${code} ${raw}`.toLowerCase();
  const named = /chatgpt/i.test(raw) ? "ChatGPT" : providerName(base.provider);
  const provider = named ?? "The provider";
  const present = (
    reason: ChatErrorReason,
    headline: string,
    guidance: string,
  ): FormattedChatError => ({
    ...base,
    ...(raw ? { message: raw } : {}),
    reason,
    headline,
    guidance,
  });

  if (error instanceof VideoUnsupportedError) {
    return present(
      "capability",
      "This model can’t read this video",
      "Choose a model that supports video.",
    );
  }
  if (base.source === "capability") {
    return present(
      "unknown",
      "This request isn’t supported",
      "Open details to check the request requirements.",
    );
  }
  if (/requires a newer version of codex/.test(text)) {
    return present(
      "update",
      `${display?.productName ?? "The application"} needs an update`,
      "Update the app, or choose another model.",
    );
  }
  // Anthropic fast mode bills usage credits only. Its refusals arrive as 429s,
  // but waiting never clears them, so name the actual cause (credits off, empty,
  // capped, or blocked by an admin) instead of "limiting requests".
  const fastRejection = base.provider === "anthropic" ? parseFastModeRejection(raw) : undefined;
  if (fastRejection) {
    return present(
      fastRejection.kind === "billing" ? "billing" : "model_access",
      fastRejection.headline,
      fastRejection.guidance,
    );
  }
  // The stored API key was refused and has been set aside: say whose, and where to fix it.
  if (error instanceof ProviderError && error.keyRefused) {
    return present(
      "key_refused",
      `${provider} refused your API key`,
      error.keyCheckable === false
        ? `${provider} can’t check a key without using it. Replace or remove it in AI Providers.`
        : "Check it again or replace it in AI Providers.",
    );
  }
  // Check billing and entitlement BEFORE the canonical hard-stop token stamped by adapters.
  if (
    /insufficient.*(?:balance|credits?)|(?:balance|credits?).*(?:insufficient|exhausted|depleted)|credit balance is too low|payment_required/.test(
      text,
    )
  ) {
    return present(
      "billing",
      `${provider} credits are unavailable`,
      "Check your balance and billing, or use another provider.",
    );
  }
  if (
    /usage_not_included|does not yet include access|not supported when using codex with a chatgpt account|(?:model[^\n]*(?:not found|not available|does not exist))|model_not_found/.test(
      text,
    )
  ) {
    return present(
      "model_access",
      named
        ? `${named} doesn’t offer this model to your account`
        : "This model isn’t available to this account",
      "Choose another model available to your account.",
    );
  }
  if (
    /insufficient_quota|exceeded your current quota|billing.?limit|spend.?limit|quota.?exceeded/.test(
      text,
    )
  ) {
    return present(
      "quota",
      `${provider} quota is unavailable`,
      "Check your plan or billing, or use another provider.",
    );
  }
  if (/^rate_limit_exceeded$/i.test(code)) {
    return present(
      "rate_limit",
      `${provider} is limiting requests`,
      "Wait a moment before trying again.",
    );
  }
  if (/usage limit reached|usage_limit_reached/.test(text)) {
    return present(
      "usage_limit",
      `${provider} usage limit reached`,
      "Wait for the reset, or use another provider.",
    );
  }
  // Connected, but the reply never finished: saying "couldn't reach the
  // provider" sends the user to debug a network that was working.
  if (error instanceof ResponseStalledError) {
    return present(
      "network",
      "The response kept stalling",
      error.inToolCall
        ? "Ask for the change in smaller pieces, then try again."
        : "Try again, or choose another model if it keeps happening.",
    );
  }
  if (base.source === "network") {
    return present(
      "network",
      "Couldn’t reach the provider",
      "Check your connection before trying again.",
    );
  }
  if (base.provider === "local" && (base.source === "auth" || base.statusCode === 401)) {
    return present(
      "auth",
      "The local server rejected its key",
      "Check the endpoint's key under Local models in AI Providers settings.",
    );
  }
  const needsAuth = base.source === "auth" || base.statusCode === 401;
  if (
    /not logged in to anthropic/i.test(raw) ||
    (base.provider === "anthropic" &&
      (needsAuth || (error instanceof ProviderError && error.source === "auth")))
  ) {
    return present(
      "auth",
      "Claude needs an Anthropic API key",
      "Add one in AI Providers, or choose another provider. Anthropic bills it separately from any Claude plan.",
    );
  }
  if (needsAuth) {
    return present(
      "auth",
      `${provider} sign-in needs attention`,
      "Reconnect your account in provider settings.",
    );
  }
  if (
    base.statusCode === 413 ||
    /context[_ ](?:length|window)|maximum context|request_too_large|prompt is too long/.test(text)
  ) {
    return present(
      "context",
      named ? `This conversation is too large for ${named}` : "This conversation is too large",
      "Compact the conversation or send a smaller request.",
    );
  }
  if (base.statusCode === 429 || /rate_limit|rate limit|too many requests/.test(text)) {
    return present(
      "rate_limit",
      `${provider} is limiting requests`,
      "Wait a moment before trying again.",
    );
  }
  if (base.statusCode === 403) {
    // A web page instead of an API answer is an edge block (Sakana answers every
    // request from the EU this way), not something the account can fix.
    return present(
      "model_access",
      named ? `${named} refused this request` : "The provider refused this request",
      /html error page/i.test(base.message)
        ? `${provider} answered with a web page, not its API. It may not serve your region or network. Use another provider.`
        : "Check account access or choose another model.",
    );
  }
  if (error instanceof ProviderError) {
    if (base.statusCode != null && base.statusCode >= 500) {
      return present(
        "provider",
        `${provider} couldn’t complete the request`,
        "Try again later. Check details if it keeps happening.",
      );
    }
    return present(
      "provider",
      `${provider} didn’t accept the request`,
      "Check the details before trying again.",
    );
  }
  return present("unknown", "Something went wrong", "Open details to see what was reported.");
}

/** A provider's name for people to read, or undefined for one it doesn't know. */
export function providerName(provider: string | undefined): string | undefined {
  switch (provider) {
    case "openai":
      return "OpenAI";
    case "anthropic":
      return "Anthropic";
    case "gemini":
      return "Gemini";
    case "xai":
      return "xAI";
    case "glm":
      return "Z.AI";
    case "moonshot":
      return "Moonshot";
    case "deepseek":
      return "DeepSeek";
    case "openrouter":
      return "OpenRouter";
    case "huggingface":
      return "Hugging Face";
    case "xiaomi":
      return "Xiaomi";
    case "minimax":
      return "MiniMax";
    case "sakana":
      return "Sakana";
    case "local":
      return "The local server";
    default:
      return undefined;
  }
}
