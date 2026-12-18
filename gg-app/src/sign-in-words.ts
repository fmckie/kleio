// What a sign-in window says. The host's own messages are written for a
// terminal ("code#state", "SSH/headless"), so none of them reach the screen:
// each is turned into words for the person at the browser.

/** Why a sign-in ended without connecting, as the host reports it. */
export type SignInEndReason = "cancelled" | "timeout" | "replaced" | "failed";

export function isSignInEndReason(value: unknown): value is SignInEndReason {
  return value === "cancelled" || value === "timeout" || value === "replaced" || value === "failed";
}

/** The name people know the account by: the sign-in is to Claude, not "Anthropic". */
export function accountName(provider: { value: string; label: string }): string {
  switch (provider.value) {
    case "anthropic":
      return "Claude";
    case "openai":
      return "ChatGPT";
    case "xai":
      return "Grok";
    case "moonshot":
      return "Kimi";
    default:
      return provider.label;
  }
}

/** Shown from the press of Continue until the host has opened the browser. */
export function startingWords(provider: { value: string; label: string }): string {
  return `Opening ${accountName(provider)}'s sign-in page in your browser…`;
}

/**
 * The host's progress line, in the window's words. A device-code sign-in (Grok,
 * Kimi) carries a code the provider's page may ask for; it is the one detail
 * kept from the host's text.
 */
export function statusWords(
  provider: { value: string; label: string },
  hostMessage: string,
): string {
  const name = accountName(provider);
  const code = /enter code:\s*([A-Za-z0-9-]+)/i.exec(hostMessage)?.[1];
  if (code) return `If ${name} asks for a code, enter ${code}.`;
  return `Waiting for you to finish signing in to ${name} in your browser…`;
}

export interface CodePrompt {
  label: string;
  placeholder: string;
}

/**
 * What to ask for when the host wants something pasted. Anthropic always needs
 * its code. OpenAI finishes by itself when the browser and the host are the
 * same computer; from any other device the browser ends on a page that can't
 * load, and its address is what the host needs.
 */
export function codePrompt(
  provider: { value: string; label: string },
  hostMessage: string,
  onThisMac: boolean,
): CodePrompt {
  const name = accountName(provider);
  if (provider.value === "anthropic") {
    return {
      label: `Sign in to ${name} in your browser. It then shows a code: copy it and paste it here.`,
      placeholder: "Paste the code",
    };
  }
  if (/didn't contain an authorization code/i.test(hostMessage)) {
    return {
      label:
        "That wasn't the address Kleio needs. Copy the whole address from your browser's address bar and paste it here.",
      placeholder: "Paste the address",
    };
  }
  if (provider.value === "openai" && onThisMac) {
    return {
      label: `Sign in to ${name} in your browser and Kleio finishes by itself. If the browser ends on a page that won't load, paste that page's address here.`,
      placeholder: "Only if the page won't load",
    };
  }
  if (provider.value === "openai") {
    return {
      label: `Sign in to ${name} in your browser. If the page won't load or Kleio is still waiting, copy that page's address from the address bar and paste it here.`,
      placeholder: "Paste the address",
    };
  }
  return {
    label: `Finish signing in to ${name} in your browser, then paste what it gives you here.`,
    placeholder: "Paste it here",
  };
}

/** A sign-in the host no longer has, because it restarted mid sign-in. */
export function restartedWords(hostLabel: string): string {
  return `The sign-in stopped because Kleio restarted on ${hostLabel}. Try again.`;
}

import { isSessionLost } from "./session-renewal";

export { isSessionLost };

/**
 * A sign-in cut off by a host restart that also forgot this window, while the
 * app starts the window's session again; then it is `restartedWords`.
 */
export function sessionLostWords(hostLabel: string): string {
  return `The sign-in stopped because Kleio restarted on ${hostLabel}. Reconnecting…`;
}

/** The pasted code or address arrived after the sign-in had already ended. */
export const ENDED_WORDS = "This sign-in has ended. Try again.";

/**
 * Why the sign-in ended, in plain words. `null` for a cancel: the person
 * pressed it, so there is nothing to tell them.
 */
export function endedWords(reason: SignInEndReason, hostMessage: string): string | null {
  switch (reason) {
    case "cancelled":
      return null;
    case "timeout":
      return "The sign-in ran out of time. Try again.";
    case "replaced":
      return "Sign-in was started again in another window.";
    case "failed":
      return failureWords(hostMessage);
  }
}

function failureWords(hostMessage: string): string {
  if (/state mismatch|invalid state/i.test(hostMessage)) {
    return "That code belongs to a different sign-in. Try again.";
  }
  if (/denied/i.test(hostMessage)) return "The sign-in was refused in the browser. Try again.";
  if (/expired|timed out/i.test(hostMessage)) return "The sign-in ran out of time. Try again.";
  if (/no authorization code/i.test(hostMessage)) {
    return "That wasn't the address Kleio needs. Try again.";
  }
  // The CLI's advice ("Please run login again.") means nothing in the app.
  const cleaned = hostMessage.replace(/\s*Please run login again\.?/i, "").trim();
  return cleaned ? `${cleaned.replace(/\.$/, "")}. Try again.` : "The sign-in failed. Try again.";
}

/** A start or a paste the host refused before any sign-in event arrived. */
export function requestFailedWords(error: unknown, hostLabel: string): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, "");
  if (/no login is awaiting a code/i.test(text)) return ENDED_WORDS;
  if (isSessionLost(text)) return sessionLostWords(hostLabel);
  if (/not ready|still connecting/i.test(text)) {
    return `Kleio is still connecting to ${hostLabel}. Try again in a moment.`;
  }
  return text || "The sign-in couldn't start. Try again.";
}
