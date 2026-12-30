import type { OAuthLoginCallbacks } from "../core/oauth/types.js";

/** Why a sign-in ended without connecting. `failed` is the provider's own failure. */
export type SignInEndReason = "cancelled" | "timeout" | "replaced" | "failed";

/** The longest any sign-in may wait: a flow asking for a pasted code may have no limit of its own. */
export const SIGN_IN_LIMIT_MS = 10 * 60 * 1000;

/** Overrides the limit (ms), e.g. a short one for a real check. */
export const SIGN_IN_LIMIT_ENV = "GG_APP_SIGN_IN_LIMIT_MS";

/** setTimeout's largest delay; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export function signInLimitMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[SIGN_IN_LIMIT_ENV]?.trim() ?? "";
  const ms = /^\d+$/.test(raw) ? Number(raw) : 0;
  return ms > 0 && ms <= MAX_TIMER_MS ? ms : SIGN_IN_LIMIT_MS;
}

/** One sign-in a window has in progress. Held in memory only. */
export interface SignIn {
  readonly provider: string;
  readonly controller: AbortController;
  readonly startedAt: number;
  /** Why it was stopped. Unset while it runs, and when it failed by itself. */
  stopReason?: Exclude<SignInEndReason, "failed">;
  /** Stopped by this same window's newer sign-in: the window has moved on. */
  silent?: boolean;
  /** Takes the pasted code, while the flow is waiting for one. */
  pendingCode: ((code: string) => void) | null;
  browserState?: string;
  /** Resolves once the flow has let go of what it held (a poll, port 1455). */
  readonly settled: Promise<void>;
  /** Resolves `settled`. Called once, by the flow's own `finally`. */
  readonly release: () => void;
}

export function createSignIn(provider: string): SignIn {
  let release: () => void = () => {};
  const settled = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    provider,
    controller: new AbortController(),
    startedAt: Date.now(),
    pendingCode: null,
    settled,
    release,
  };
}

/** Stop a running sign-in. The first reason given is the one reported. */
export function stopSignIn(
  signIn: SignIn,
  reason: Exclude<SignInEndReason, "failed">,
  opts: { silent?: boolean } = {},
): boolean {
  if (signIn.controller.signal.aborted) return false;
  signIn.stopReason = reason;
  if (opts.silent) signIn.silent = true;
  signIn.controller.abort();
  return true;
}

const STOP_WORDS: Record<Exclude<SignInEndReason, "failed">, string> = {
  cancelled: "Sign-in cancelled.",
  timeout: "The sign-in ran out of time. Try again.",
  replaced: "Sign-in was started again in another window.",
};

/** The `auth_error` a window is sent when its sign-in ends without connecting. */
export function signInEnded(
  signIn: SignIn,
  err: unknown,
): { provider: string; reason: SignInEndReason; message: string } {
  const reason = signIn.stopReason ?? "failed";
  return {
    provider: signIn.provider,
    reason,
    message:
      reason === "failed" ? (err instanceof Error ? err.message : String(err)) : STOP_WORDS[reason],
  };
}

/** How long a newer sign-in waits for the one it replaced to let go. */
const HANDOVER_WAIT_MS = 3_000;

/** Wait for replaced sign-ins to free what they held, but never for long. */
export async function waitForHandover(older: Iterable<SignIn>): Promise<void> {
  const waits = [...older].map((signIn) => signIn.settled);
  if (waits.length === 0) return;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(waits),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, HANDOVER_WAIT_MS);
    }),
  ]);
  if (timer) clearTimeout(timer);
}

/**
 * Callbacks for one sign-in. Each goes quiet once the sign-in is stopped or is
 * no longer the window's own, so a replaced flow's late step can't reach the
 * window that has moved on to a newer one.
 */
export function signInCallbacks(
  signIn: SignIn,
  isCurrent: () => boolean,
  broadcast: (type: string, data: unknown) => void,
): OAuthLoginCallbacks {
  const live = (): boolean => isCurrent() && !signIn.controller.signal.aborted;
  const { provider } = signIn;
  return {
    onOpenUrl: (url) => {
      if (!live()) return;
      if (provider === "openai")
        signIn.browserState = URL.parse(url)?.searchParams.get("state") ?? undefined;
      broadcast("auth_url", { provider, url });
    },
    onStatus: (message) => {
      if (live()) broadcast("auth_status", { provider, message });
    },
    onPromptCode: (message, signal) =>
      new Promise<string>((resolve) => {
        if (!live()) return;
        signIn.pendingCode = resolve;
        signal?.addEventListener(
          "abort",
          () => {
            if (signIn.pendingCode === resolve) signIn.pendingCode = null;
          },
          { once: true },
        );
        broadcast("auth_need_code", { provider, message });
      }),
    signal: signIn.controller.signal,
  };
}
