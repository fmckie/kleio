import { json, readBody } from "./http.js";
import { log } from "../core/logger.js";
import { AUTH_PROVIDERS, type AuthMethod } from "../core/auth-providers.js";
import type { OAuthCredentials } from "../core/oauth/types.js";
import { loginOpenAI } from "../core/oauth/openai.js";
import { loginGemini } from "../core/oauth/gemini.js";
import { loginKimi } from "../core/oauth/kimi.js";
import { loginXai } from "../core/oauth/xai.js";
import {
  dualAuthProvider,
  GEMINI_API_KEY,
  throwIfCancelled,
  XIAOMI_CREDITS_KEY,
} from "@kleio/core";
import type { ElicitResult } from "@modelcontextprotocol/client";
import type { AskUserResult } from "../core/ask-user.js";
import type { SessionRouteContext } from "./route-context.js";
import {
  createSignIn,
  signInEnded,
  signInLimitMs,
  stopSignIn,
  waitForHandover,
  type SignIn,
} from "./sign-in.js";
import type http from "node:http";

export function handleAuthRoutes(
  ctx: SessionRouteContext,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: string,
  method: string,
): boolean {
  // ── Provider auth (login) ───────────────────────────────
  if (method === "GET" && url === "/auth/status") {
    void ctx.authStatusPayload().then((payload) => json(res, 200, payload));
    return true;
  }

  if (method === "POST" && url === "/auth/apikey") {
    void readBody(req, res).then(async (raw) => {
      if (raw === null) return;
      let provider = "";
      let key: string;
      let variant: string | undefined;
      try {
        const body = JSON.parse(raw) as { provider?: string; key?: string; variant?: string };
        provider = body.provider ?? "";
        key = (body.key ?? "").trim();
        variant = body.variant;
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      const meta = AUTH_PROVIDERS.find((p) => p.value === provider);
      if (!meta || !meta.methods.includes("apikey")) {
        json(res, 400, { error: "provider does not support API key auth" });
        return;
      }
      if (!key) {
        json(res, 400, { error: "API key is required" });
        return;
      }
      // Providers with multiple API-key variants (currently only Xiaomi: Token
      // Plan vs. API Credits) store under the chosen variant's key/baseUrl,
      // defaulting to the first variant. Single-variant providers fall back to
      // the legacy provider-id storage key + flat apiKeyBaseUrl.
      const chosenVariant =
        meta.apiKeyVariants?.find((v) => v.key === variant) ?? meta.apiKeyVariants?.[0];
      const storageKey = chosenVariant?.key ?? provider;
      // Ask the provider before saving. A key it refuses is not saved at all:
      // it could only fail later, in the middle of a chat. A key it couldn't
      // be asked about (no free check, or no answer) is saved and marked.
      const check = await ctx.checkApiKey(provider, key, chosenVariant?.key);
      if (check.verdict === "refused") {
        log("INFO", "auth", "API key refused at save", { provider: storageKey });
        json(res, 422, {
          error:
            check.problem ??
            `${meta.apiKeyLabel ?? meta.label} refused this key. Check you copied all of it.`,
          reason: "key_refused",
        });
        return;
      }
      // A regional key (MiniMax, Xiaomi Token Plan) goes to the endpoint that knew it.
      const baseUrl = check.baseUrl ?? chosenVariant?.baseUrl ?? meta.apiKeyBaseUrl;
      const creds: OAuthCredentials = {
        accessToken: key,
        refreshToken: "",
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000 * 100, // ~100y
        ...(baseUrl ? { baseUrl } : {}),
        ...(check.verdict === "unknown" ? { unchecked: true } : {}),
      };
      await ctx.auth.setCredentials(storageKey, creds);
      // auth.json is shared by every window, so this is a global change:
      // close their login modals and refresh their provider lists too.
      ctx.broadcastAll("auth_done", { provider });
      // `auth_done` means "a login succeeded" (modals close on it).
      // `auth_change` means "auth.json changed" — which a DISCONNECT also is,
      // so connection state has one signal that covers both directions.
      ctx.broadcastAll("auth_change", { provider });
      // A newly connected provider unlocks its models. `/models` filters on
      // who is logged in, so every window's picker is now stale — without
      // this the new models don't appear until the session is reopened.
      ctx.broadcastAll("models_change", {});
      json(res, 200, { ok: true, checked: check.verdict === "accepted" });
    });
    return true;
  }

  // A key the provider refused mid-chat is set aside, not deleted. These two
  // act on it: ask the provider again (only "accepted" puts it back), or delete it.
  if (method === "POST" && (url === "/auth/key/recheck" || url === "/auth/key/remove")) {
    void readBody(req, res).then(async (raw) => {
      if (raw === null) return;
      let provider = "";
      let variant: string | undefined;
      try {
        const body = JSON.parse(raw) as { provider?: string; variant?: string };
        provider = body.provider ?? "";
        variant = body.variant;
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      const meta = AUTH_PROVIDERS.find((p) => p.value === provider);
      if (!meta || !meta.methods.includes("apikey")) {
        json(res, 400, { error: "provider does not support API key auth" });
        return;
      }
      // Only this provider's own storage keys: the body never names a file entry.
      const keys = meta.apiKeyVariants?.map((v) => v.key) ?? [provider];
      const candidates = variant && keys.includes(variant) ? [variant] : keys;
      let storageKey: string | undefined;
      for (const k of candidates) {
        if (await ctx.auth.refusedKey(k)) {
          storageKey = k;
          break;
        }
      }
      if (url === "/auth/key/remove") {
        const removed = storageKey ? await ctx.auth.removeRefusedKey(storageKey) : false;
        if (removed) {
          log("INFO", "auth", "Refused API key removed", { provider: storageKey ?? provider });
          ctx.broadcastAll("auth_change", { provider });
        }
        json(res, 200, { ok: true, removed });
        return;
      }
      const result = storageKey
        ? await ctx.auth.recheckRefusedKey(storageKey, {
            check: (k, key) => ctx.checkApiKey(provider, key, k),
          })
        : "missing";
      log("INFO", "auth", "Refused API key checked again", {
        provider: storageKey ?? provider,
        result,
      });
      if (result === "accepted") {
        // Back in use: the provider is connected again and its models are back.
        ctx.broadcastAll("auth_change", { provider });
        ctx.broadcastAll("models_change", {});
      }
      json(res, 200, { ok: true, result });
    });
    return true;
  }

  if (method === "POST" && url === "/auth/oauth/start") {
    void readBody(req, res).then((raw) => {
      if (raw === null) return;
      let provider = "";
      try {
        provider = (JSON.parse(raw) as { provider?: string }).provider ?? "";
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      const meta = AUTH_PROVIDERS.find((p) => p.value === provider);
      if (!meta || !meta.methods.includes("oauth")) {
        json(res, 400, { error: "provider does not support OAuth" });
        return;
      }
      // The newest sign-in wins. An older one (this window's, or another
      // window's for the same provider: both would write the same auth.json
      // entry) is stopped first, so a start is never refused as "already in
      // progress" on account of a sign-in nobody is finishing.
      const older = new Set<SignIn>();
      const mine = ctx.signIn;
      if (mine) {
        stopSignIn(mine, "replaced", { silent: true });
        older.add(mine);
      }
      const theirs = ctx.signIns.get(provider);
      if (theirs && theirs !== mine) {
        stopSignIn(theirs, "replaced");
        older.add(theirs);
      }
      const signIn = createSignIn(provider);
      ctx.signIn = signIn;
      ctx.signIns.set(provider, signIn);
      const limit = setTimeout(() => stopSignIn(signIn, "timeout"), signInLimitMs());
      limit.unref();
      json(res, 202, { accepted: true });
      void (async () => {
        const cb = ctx.authCallbacks(signIn);
        try {
          // The one it replaced must have let go first: OpenAI's holds port 1455.
          await waitForHandover(older);
          throwIfCancelled(signIn.controller.signal);
          let creds: OAuthCredentials;
          let storageKey = provider;
          if (provider === "openai") {
            const previous = await ctx.auth.getCredentials(provider);
            creds = await loginOpenAI(cb, {
              previous,
              // A disconnect ends the account pin, not the host identity.
              newAccount: !previous,
              registrationFile: `${ctx.auth.path}.kleio-chatgpt`,
            });
          } else if (provider === "gemini") creds = await loginGemini(cb);
          else if (provider === "moonshot" || provider === "xai") {
            // Subscription OAuth (Kimi plan / SuperGrok-X Premium) stores under
            // a distinct key so it can coexist with the provider's API key.
            creds = provider === "moonshot" ? await loginKimi(cb) : await loginXai(cb);
            storageKey = dualAuthProvider(provider)!.oauthKey;
          } else {
            throw new Error(`OAuth not implemented for ${provider}`);
          }
          // Stopped while its last request was in the air: don't connect.
          throwIfCancelled(signIn.controller.signal);
          await ctx.auth.setCredentials(storageKey, creds);
          // Terminal outcome of a GLOBAL change: every window's login modal
          // should close and its provider list refresh, not just the one
          // that started the flow.
          ctx.broadcastAll("auth_done", { provider });
          ctx.broadcastAll("auth_change", { provider });
          // The OAuth provider's models just became selectable everywhere.
          ctx.broadcastAll("models_change", {});
        } catch (err) {
          // Deliberately session-scoped: this is the outcome of ONE window's
          // attempt. Another window that never pressed Connect has nothing to
          // show an error about, and its modal correctly still offers login.
          const ended = signInEnded(signIn, err);
          log("INFO", "auth", "sign-in ended", { provider, reason: ended.reason });
          if (!signIn.silent) ctx.broadcast("auth_error", ended);
        } finally {
          clearTimeout(limit);
          signIn.pendingCode = null;
          // Only its own entries: a newer sign-in may already hold these.
          if (ctx.signIn === signIn) ctx.signIn = null;
          if (ctx.signIns.get(provider) === signIn) ctx.signIns.delete(provider);
          signIn.release();
        }
      })();
    });
    return true;
  }

  // Stop this window's sign-in. Naming the provider keeps a late cancel for an
  // older sign-in from stopping the newer one that replaced it.
  if (method === "POST" && url === "/auth/oauth/cancel") {
    void readBody(req, res).then((raw) => {
      if (raw === null) return;
      let provider: string | undefined;
      try {
        const parsed = (raw.trim() ? JSON.parse(raw) : {}) as { provider?: unknown };
        provider = typeof parsed.provider === "string" ? parsed.provider : undefined;
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      const signIn = ctx.signIn;
      const cancelled =
        signIn !== null &&
        (provider === undefined || signIn.provider === provider) &&
        stopSignIn(signIn, "cancelled");
      // Nothing to stop is not an error: the window calls this as it closes.
      json(res, 200, { ok: true, cancelled });
    });
    return true;
  }

  if (method === "POST" && url === "/auth/oauth/code") {
    void readBody(req, res).then((raw) => {
      if (raw === null) return;
      let code: string;
      let browserState: unknown;
      try {
        const body = JSON.parse(raw) as { code?: unknown; browserState?: unknown };
        if (typeof body.code !== "string") {
          json(res, 400, { error: "missing code" });
          return;
        }
        code = body.code;
        browserState = body.browserState;
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      const signIn = ctx.signIn;
      const deliver = signIn?.pendingCode;
      // An automatic browser return must not consume a replacement sign-in's prompt.
      if (
        !signIn ||
        !deliver ||
        signIn.controller.signal.aborted ||
        (browserState !== undefined &&
          (signIn.provider !== "openai" ||
            !signIn.browserState ||
            browserState !== signIn.browserState ||
            URL.parse(code)?.searchParams.get("state") !== browserState))
      ) {
        json(res, 409, { error: "no login is awaiting a code" });
        return;
      }
      signIn.pendingCode = null;
      deliver(code.trim());
      json(res, 200, { ok: true });
    });
    return true;
  }

  if (method === "POST" && url.startsWith("/mcp/elicit/")) {
    const id = decodeURIComponent(url.slice("/mcp/elicit/".length));
    void readBody(req, res).then((raw) => {
      if (raw === null) return;
      let result: ElicitResult;
      try {
        const parsed = JSON.parse(raw) as {
          action?: string;
          content?: Record<string, unknown>;
        };
        if (
          parsed.action !== "accept" &&
          parsed.action !== "decline" &&
          parsed.action !== "cancel"
        ) {
          json(res, 400, { error: "action must be accept, decline, or cancel" });
          return;
        }
        result =
          parsed.action === "accept"
            ? ({ action: "accept", content: parsed.content ?? {} } as ElicitResult)
            : { action: parsed.action };
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      // Unknown id means it already timed out or was cancelled by an abort —
      // the tool call has moved on, so the answer has nowhere to go.
      if (!ctx.elicitations.settle(id, result)) {
        json(res, 409, { error: "no elicitation is awaiting a response" });
        return;
      }
      json(res, 200, { ok: true });
    });
    return true;
  }

  // Answer (or dismiss) an `ask_user` question band. The turn is blocked on
  // this, so both paths must land: "answer" carries the picked values,
  // "cancel" releases the tool call with no answer.
  if (method === "POST" && url.startsWith("/ask/")) {
    const id = decodeURIComponent(url.slice("/ask/".length));
    void readBody(req, res).then((raw) => {
      if (raw === null) return;
      let result: AskUserResult;
      try {
        const parsed = JSON.parse(raw) as {
          action?: string;
          answers?: Record<string, unknown>;
        };
        if (parsed.action !== "answer" && parsed.action !== "cancel") {
          json(res, 400, { error: "action must be answer or cancel" });
          return;
        }
        if (parsed.action === "cancel") {
          result = { action: "cancel" };
        } else {
          // Only strings and string arrays are answers; anything else is a
          // malformed client, not a value to hand the model.
          const answers: Record<string, string | string[]> = {};
          for (const [key, value] of Object.entries(parsed.answers ?? {})) {
            if (typeof value === "string") answers[key] = value;
            else if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
              answers[key] = value as string[];
            }
          }
          result = { action: "answer", answers };
        }
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      if (!ctx.asks.settle(id, result)) {
        json(res, 409, { error: "no question is awaiting an answer" });
        return;
      }
      json(res, 200, { ok: true });
    });
    return true;
  }

  if (method === "POST" && url === "/auth/logout") {
    void readBody(req, res).then(async (raw) => {
      if (raw === null) return;
      let provider: string;
      let logoutMethod: AuthMethod | undefined;
      try {
        const body = JSON.parse(raw) as { provider?: string; method?: string };
        provider = body.provider ?? "";
        logoutMethod =
          body.method === "oauth" || body.method === "apikey" ? body.method : undefined;
      } catch {
        json(res, 400, { error: "invalid JSON body" });
        return;
      }
      if (provider === "anthropic") {
        // "oauth" here only ever means the retired sign-in, removed because the
        // user asked. Disconnecting removes API keys and leaves it alone.
        if (logoutMethod === "oauth") await ctx.auth.removeRetiredSignIn();
        else await ctx.auth.clearCredentials(provider);
        ctx.broadcast("auth_done", { provider });
        json(res, 200, { ok: true });
        return;
      }
      const dual = dualAuthProvider(provider);
      // A dual-auth provider can be disconnected one method at a time: dropping
      // a spent API key should not sign the user out of their subscription, and
      // vice versa. Omitting `method` still clears everything (the plain
      // "Disconnect" action).
      if (logoutMethod !== "apikey") {
        await ctx.auth.clearCredentials(dual ? dual.oauthKey : provider);
      }
      if (logoutMethod !== "oauth") {
        // Non-dual providers store their only credential under the provider id,
        // so this covers both them and a dual provider's API key — except
        // Gemini, whose provider id holds the OAuth login and whose API key
        // lives under its own key.
        if (provider === "gemini") await ctx.auth.clearCredentials(GEMINI_API_KEY);
        else await ctx.auth.clearCredentials(provider);
        // Xiaomi's API Credits credential lives under a distinct key — clear it
        // too so "disconnect" fully removes both the Token Plan and Credits keys.
        if (provider === "xiaomi") await ctx.auth.clearCredentials(XIAOMI_CREDITS_KEY);
      }
      ctx.broadcast("auth_done", { provider });
      json(res, 200, { ok: true });
    });
    return true;
  }

  return false;
}
