// kleio: the host's engine restarted (an update, a crash) and forgot this
// window's session. Until Rust starts it again from its conversation, every
// call for the window answers "unknown session"; once it has, Rust says
// `window-session-renewed`. Pages say "Reconnecting to <host>…" meanwhile, and
// read again then.

import { useEffect, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useKleioRemote } from "./kleio/useKleioRemote";
import { shortHost } from "./kleio/host-name";

const listeners = new Set<() => void>();
let listening = false;

function listenOnce(): void {
  if (listening) return;
  listening = true;
  try {
    void getCurrentWebviewWindow()
      .listen("window-session-renewed", () => announceSessionRenewed())
      .catch(() => {});
  } catch {
    // Not in a Tauri window (a browser, a test): nothing renews.
  }
}

/** Tell this window's pages that its session was started again. */
export function announceSessionRenewed(): void {
  for (const fn of [...listeners]) fn();
}

/** Called each time this window's session is started again. */
export function onSessionRenewed(fn: () => void): () => void {
  listenOnce();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Resolves true at the next renewal, or false after `timeoutMs`. */
export function whenSessionRenewed(timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      stop();
      resolve(false);
    }, timeoutMs);
    const stop = onSessionRenewed(() => {
      clearTimeout(timer);
      stop();
      resolve(true);
    });
  });
}

/** How many times this window's session was started again: an effect's dep to read again. */
export function useSessionRenewals(): number {
  const [count, setCount] = useState(0);
  useEffect(() => onSessionRenewed(() => setCount((n) => n + 1)), []);
  return count;
}

/** The host answered for a session it no longer has (its engine restarted). */
export function isSessionLost(error: unknown): boolean {
  return /unknown session/i.test(error instanceof Error ? error.message : String(error));
}

/** Said while this window's session is being started again. */
export function reconnectingWords(hostLabel: string): string {
  return `Reconnecting to ${hostLabel}…`;
}

/** The host as people know it ("mac-mini-1", "this Mac"), or "your host". */
export function useHostLabel(): string {
  const host = useKleioRemote().status?.active?.host;
  return host ? shortHost(host) : "your host";
}
