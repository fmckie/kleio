import { describe, expect, it } from "vitest";
import {
  ENDED_WORDS,
  accountName,
  codePrompt,
  endedWords,
  isSignInEndReason,
  requestFailedWords,
  restartedWords,
  sessionLostWords,
  startingWords,
  statusWords,
} from "./sign-in-words";

const ANTHROPIC = { value: "anthropic", label: "Anthropic" };
const OPENAI = { value: "openai", label: "OpenAI" };
const XAI = { value: "xai", label: "xAI (Grok)" };
const MOONSHOT = { value: "moonshot", label: "Moonshot" };

// Every message below is the host's real text (gg-core's oauth/*.ts).
const HOST_TERMINAL_WORDS = /code#state|SSH|headless|callback|run login|authoriz/i;

describe("sign-in words", () => {
  it("names the account people know", () => {
    expect([ANTHROPIC, OPENAI, XAI, MOONSHOT].map(accountName)).toEqual([
      "Claude",
      "ChatGPT",
      "Grok",
      "Kimi",
    ]);
    expect(accountName({ value: "glm", label: "Z.AI (GLM)" })).toBe("Z.AI (GLM)");
    expect(startingWords(ANTHROPIC)).toBe("Opening Claude's sign-in page in your browser…");
  });

  it("keeps a device code and drops the rest of the host's status line", () => {
    expect(statusWords(XAI, "Visit https://accounts.x.ai/device and enter code: ABCD-1234")).toBe(
      "If Grok asks for a code, enter ABCD-1234.",
    );
    for (const hostLine of [
      "Waiting for you to authorize in the browser...",
      "Waiting for browser callback...",
    ]) {
      const words = statusWords(MOONSHOT, hostLine);
      expect(words).toBe("Waiting for you to finish signing in to Kimi in your browser…");
      expect(words).not.toMatch(HOST_TERMINAL_WORDS);
    }
  });

  it("asks Anthropic for its code without the terminal's format", () => {
    const prompt = codePrompt(
      ANTHROPIC,
      "Paste the code from the browser (format: code#state):",
      true,
    );
    expect(prompt.label).toBe(
      "Sign in to Claude in your browser. It then shows a code: copy it and paste it here.",
    );
    expect(prompt.label).not.toMatch(HOST_TERMINAL_WORDS);
  });

  it("tells an OpenAI sign-in on this Mac that Kleio finishes by itself", () => {
    const hostLine =
      "If the browser is on another machine (SSH/headless), paste the callback URL or code here:";
    const here = codePrompt(OPENAI, hostLine, true);
    expect(here.label).toContain("Kleio finishes by itself");
    expect(here.label).not.toMatch(HOST_TERMINAL_WORDS);
    // From another device the browser can't reach the host's port: the address is the way in.
    const away = codePrompt(OPENAI, hostLine, false);
    expect(away.label).toContain("copy that page's address");
    expect(away.label).not.toMatch(HOST_TERMINAL_WORDS);
    const again = codePrompt(
      OPENAI,
      "That didn't contain an authorization code. Paste the full callback URL:",
      false,
    );
    expect(again.label).toContain("That wasn't the address Kleio needs");
    expect(again.label).not.toMatch(HOST_TERMINAL_WORDS);
  });

  it("says why a sign-in ended, and nothing for a cancel", () => {
    expect(endedWords("cancelled", "Sign-in cancelled.")).toBeNull();
    expect(endedWords("timeout", "x")).toBe("The sign-in ran out of time. Try again.");
    expect(endedWords("replaced", "x")).toBe("Sign-in was started again in another window.");
    expect(endedWords("failed", "Invalid code or state mismatch. Please try again.")).toBe(
      "That code belongs to a different sign-in. Try again.",
    );
    expect(endedWords("failed", "Grok authorization was denied.")).toBe(
      "The sign-in was refused in the browser. Try again.",
    );
    expect(endedWords("failed", "Kimi device code expired. Please run login again.")).toBe(
      "The sign-in ran out of time. Try again.",
    );
    expect(endedWords("failed", "Anthropic token exchange failed (500): upstream")).toBe(
      "Anthropic token exchange failed (500): upstream. Try again.",
    );
    expect(endedWords("failed", "")).toBe("The sign-in failed. Try again.");
    expect(isSignInEndReason("timeout")).toBe(true);
    expect(isSignInEndReason("already in progress")).toBe(false);
  });

  it("names the host that restarted, and words a refused request", () => {
    expect(restartedWords("this Mac")).toBe(
      "The sign-in stopped because Kleio restarted on this Mac. Try again.",
    );
    expect(sessionLostWords("mac-mini")).toBe(
      "The sign-in stopped because Kleio restarted on mac-mini. Reconnecting…",
    );
    expect(requestFailedWords("Error: unknown session", "mac-mini")).toBe(
      "The sign-in stopped because Kleio restarted on mac-mini. Reconnecting…",
    );
    expect(requestFailedWords(new Error("no login is awaiting a code"), "mac-mini")).toBe(
      ENDED_WORDS,
    );
    expect(requestFailedWords("Error: session not ready", "mac-mini")).toBe(
      "Kleio is still connecting to mac-mini. Try again in a moment.",
    );
    expect(requestFailedWords(new Error("Your host answered 502"), "mac-mini")).toBe(
      "Your host answered 502",
    );
  });
});
