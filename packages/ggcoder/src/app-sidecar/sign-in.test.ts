import { describe, expect, it, vi } from "vitest";
import {
  SIGN_IN_LIMIT_MS,
  createSignIn,
  signInCallbacks,
  signInEnded,
  signInLimitMs,
  stopSignIn,
  waitForHandover,
} from "./sign-in.js";

describe("sign-in record", () => {
  it("limits a sign-in to ten minutes unless the env names a whole number of ms", () => {
    expect(SIGN_IN_LIMIT_MS).toBe(600_000);
    expect(signInLimitMs({})).toBe(600_000);
    expect(signInLimitMs({ GG_APP_SIGN_IN_LIMIT_MS: "1500" })).toBe(1500);
    for (const bad of ["", "0", "-5", "1.5", "soon", "99999999999999"]) {
      expect(signInLimitMs({ GG_APP_SIGN_IN_LIMIT_MS: bad })).toBe(600_000);
    }
  });

  it("reports the first reason it was stopped for, in plain words", () => {
    const signIn = createSignIn("xai");
    expect(stopSignIn(signIn, "timeout")).toBe(true);
    // Already stopped: a later Cancel doesn't rewrite why.
    expect(stopSignIn(signIn, "cancelled")).toBe(false);
    expect(signIn.controller.signal.aborted).toBe(true);
    expect(signInEnded(signIn, new Error("Sign-in was cancelled."))).toEqual({
      provider: "xai",
      reason: "timeout",
      message: "The sign-in ran out of time. Try again.",
    });
  });

  it("passes a provider's own failure through as `failed`", () => {
    const signIn = createSignIn("moonshot");
    expect(signInEnded(signIn, new Error("Kimi authorization was denied."))).toEqual({
      provider: "moonshot",
      reason: "failed",
      message: "Kimi authorization was denied.",
    });
  });

  it("goes quiet once stopped or once the window has a newer sign-in", async () => {
    const broadcast = vi.fn();
    const signIn = createSignIn("openai");
    let current = true;
    const cb = signInCallbacks(signIn, () => current, broadcast);

    cb.onOpenUrl("https://auth.example/1");
    cb.onStatus("Waiting");
    void cb.onPromptCode("Paste it");
    expect(broadcast.mock.calls).toEqual([
      ["auth_url", { provider: "openai", url: "https://auth.example/1" }],
      ["auth_status", { provider: "openai", message: "Waiting" }],
      ["auth_need_code", { provider: "openai", message: "Paste it" }],
    ]);
    expect(signIn.pendingCode).toBeTypeOf("function");
    expect(cb.signal).toBe(signIn.controller.signal);

    broadcast.mockClear();
    signIn.pendingCode = null;
    current = false;
    cb.onOpenUrl("https://auth.example/2");
    cb.onStatus("Late");
    void cb.onPromptCode("Late prompt");
    expect(broadcast).not.toHaveBeenCalled();
    expect(signIn.pendingCode).toBeNull();

    current = true;
    stopSignIn(signIn, "cancelled");
    cb.onStatus("After cancel");
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("waits for a replaced sign-in to let go before the next one starts", async () => {
    const older = createSignIn("openai");
    let handedOver = false;
    const waiting = waitForHandover([older]).then(() => {
      handedOver = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(handedOver).toBe(false);
    older.release();
    await waiting;
    expect(handedOver).toBe(true);
    await expect(waitForHandover([])).resolves.toBeUndefined();
  });
});

it("stops accepting pastes as soon as the browser returns", () => {
  const signIn = createSignIn("openai");
  const callbacks = signInCallbacks(signIn, () => true, vi.fn());
  const done = new AbortController();
  void callbacks.onPromptCode("Paste", done.signal);
  expect(signIn.pendingCode).not.toBeNull();
  done.abort();
  expect(signIn.pendingCode).toBeNull();
});
