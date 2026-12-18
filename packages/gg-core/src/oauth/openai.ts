import crypto from "node:crypto";
import { getAppPaths } from "../paths.js";
import { KLEIO_PRODUCT_PROFILE } from "../product-profile.js";
import { authorize } from "./openai-callback.js";
import { chatgptHost, ISSUER, verifiedSubject } from "./openai-registration.js";
import { generatePKCE } from "./pkce.js";
import { oauthRequestSignal } from "./request-timeout.js";
import { throwIfCancelled } from "./cancel.js";
import type { ChatGPTCatalog, OAuthCredentials, OAuthLoginCallbacks } from "./types.js";

const JWT_CLAIM_PATH = "https://api.openai.com/auth";
const RESOURCE = "https://api.openai.com/v1";
const REGISTER = "dynamic_agent_client";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const PLAN_REQUIRED = "Allow Kleio to use your ChatGPT plan in the browser.";

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope?: string;
  id_token?: string;
}

class InvalidGrant extends Error {}

function requestSignal(signal?: AbortSignal): AbortSignal {
  return signal ? AbortSignal.any([signal, oauthRequestSignal()]) : oauthRequestSignal();
}

async function tokenRequest(
  fields: Record<string, string>,
  signal?: AbortSignal,
): Promise<TokenResponse> {
  const response = await fetch(`${ISSUER}/api/accounts/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({ ...fields, resource: RESOURCE }),
    redirect: "error",
    signal: requestSignal(signal),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const reason = typeof data?.error === "string" ? data.error : data?.error?.code;
    if (reason === "invalid_grant")
      throw new InvalidGrant("ChatGPT rejected this sign-in (invalid_grant).");
    if (
      fields.grant_type === "refresh_token" &&
      [
        "invalid_refresh_token",
        "token_expired",
        "refresh_token_expired",
        "refresh_token_invalidated",
        "refresh_token_reused",
      ].includes(reason)
    ) {
      throw new InvalidGrant("Invalid ChatGPT refresh token. Sign in again.");
    }
    throw new Error(`ChatGPT token request failed: HTTP ${response.status}.`);
  }
  if (
    typeof data?.access_token !== "string" ||
    !data.access_token ||
    typeof data.refresh_token !== "string" ||
    !data.refresh_token ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 0 ||
    (data.scope !== undefined && typeof data.scope !== "string")
  ) {
    throw new Error("ChatGPT returned incomplete credentials.");
  }
  return data as TokenResponse;
}

function sessionTokens(data: TokenResponse) {
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}

function grantedScopes(scope = ""): string[] {
  const scopes = scope.split(/\s+/).filter(Boolean);
  if (!scopes.includes(PLAN_SCOPE)) throw new Error(PLAN_REQUIRED);
  return scopes;
}

interface PlanModel {
  slug?: string;
  visibility?: string;
  service_tiers?: { id?: string }[];
  additional_speed_tiers?: string[];
  supported_reasoning_levels?: { effort?: string }[];
}

export async function planModels(token: string, signal?: AbortSignal): Promise<ChatGPTCatalog> {
  const response = await fetch(`${RESOURCE}/models`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
    signal: requestSignal(signal),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    // A 401 can race normal token renewal; only a refusal revokes the catalog.
    if (response.status === 403) return { models: [] };
    throw new Error(`Couldn't confirm available ChatGPT models (HTTP ${response.status}).`);
  }
  const catalog = (await response.json().catch(() => null)) as { models?: PlanModel[] } | null;
  if (!Array.isArray(catalog?.models)) throw new Error("Invalid ChatGPT models response.");
  const models: string[] = [];
  const fastModels: string[] = [];
  const efforts: Record<string, string[]> = Object.create(null);
  for (const entry of catalog.models) {
    if (entry?.visibility !== "list" || typeof entry.slug !== "string" || !entry.slug) continue;
    models.push(entry.slug);
    if (
      (Array.isArray(entry.service_tiers) &&
        entry.service_tiers.some((tier) => tier?.id === "priority" || tier?.id === "fast")) ||
      (Array.isArray(entry.additional_speed_tiers) && entry.additional_speed_tiers.includes("fast"))
    ) {
      fastModels.push(entry.slug);
    }
    if (Array.isArray(entry.supported_reasoning_levels)) {
      const levels = entry.supported_reasoning_levels.flatMap((level) =>
        typeof level?.effort === "string" ? [level.effort] : [],
      );
      if (levels.length) efforts[entry.slug] = levels;
    }
  }
  return { models, fastModels, efforts };
}

export async function loginOpenAI(
  callbacks: OAuthLoginCallbacks,
  options: {
    registrationFile?: string;
    previous?: OAuthCredentials;
    newAccount?: boolean;
  } = {},
): Promise<OAuthCredentials> {
  const { signal } = callbacks;
  throwIfCancelled(signal);
  const file = options.registrationFile ?? `${getAppPaths().authFile}.kleio-chatgpt`;
  const host = await chatgptHost(file);
  const saved = options.newAccount
    ? undefined
    : (options.previous?.chatgpt ?? host.registrations[0]);
  let clientId = saved?.clientId;
  for (let attempt = 0; ; attempt++) {
    throwIfCancelled(signal);
    const { verifier, challenge } = await generatePKCE();
    const state = crypto.randomBytes(32).toString("hex");
    const nonce = crypto.randomBytes(32).toString("hex");
    const url = new URL(`${ISSUER}/api/accounts/authorize`);
    url.search = new URLSearchParams({
      client_id: clientId ?? REGISTER,
      ...(!clientId ? { agent_name_hint: KLEIO_PRODUCT_PROFILE.brandName } : {}),
      ext_agent_host_id: host.hostId,
      response_type: "code",
      scope: `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`,
      resource: RESOURCE,
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    const callback = await authorize(url, state, callbacks, attempt > 0);
    throwIfCancelled(signal);
    if (callback.has("error")) {
      throw new Error(
        callback.get("error") === "access_denied"
          ? PLAN_REQUIRED
          : "ChatGPT sign-in failed in the browser.",
      );
    }
    const code = callback.get("code");
    const issued = callback.get("client_id");
    if (!code) throw new Error("No authorization code returned by ChatGPT.");
    if (clientId && issued !== null && issued !== clientId)
      throw new Error("ChatGPT returned a different client registration.");
    clientId ??= issued ?? undefined;
    if (!clientId || clientId === REGISTER || !/^[A-Za-z0-9._-]{1,256}$/.test(clientId)) {
      throw new Error(
        "ChatGPT didn't finish registering Kleio. Use the full address from the browser.",
      );
    }
    let tokens: TokenResponse;
    try {
      tokens = await tokenRequest(
        {
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          redirect_uri: url.searchParams.get("redirect_uri")!,
          code_verifier: verifier,
        },
        signal,
      );
    } catch (error) {
      if (attempt === 0 && error instanceof InvalidGrant) continue;
      throw error;
    }
    if (!tokens.id_token || typeof tokens.id_token !== "string")
      throw new Error("ChatGPT didn't return an identity token.");
    const subject = await verifiedSubject(tokens.id_token, clientId, nonce, signal);
    throwIfCancelled(signal);
    if (saved && saved.subject !== subject)
      throw new Error("Sign in with the original ChatGPT account for this connection.");
    const scopes = grantedScopes(tokens.scope);
    const catalog = await planModels(tokens.access_token, signal);
    throwIfCancelled(signal);
    if (!catalog.models.length)
      throw new Error("No chat models are available on this ChatGPT plan.");
    await chatgptHost(file, { clientId, subject });
    throwIfCancelled(signal);
    return {
      ...sessionTokens(tokens),
      accountId: `chatgpt:${subject}`,
      baseUrl: RESOURCE,
      chatgpt: { clientId, subject, scopes, ...catalog },
    };
  }
}

/**
 * The ChatGPT plan from the access token's auth claim (`chatgpt_plan_type`), or
 * undefined when the token is not a readable JWT. Only the plan name is read;
 * nothing from the token is logged or returned.
 */
export function chatgptPlan(token: string): string | undefined {
  const payload = token.split(".")[1];
  if (!payload) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const auth = claims[JWT_CLAIM_PATH];
    if (auth && typeof auth === "object" && "chatgpt_plan_type" in auth) {
      const plan = (auth as { chatgpt_plan_type?: unknown }).chatgpt_plan_type;
      return typeof plan === "string" ? plan : undefined;
    }
  } catch {
    // Not a JWT we can read; fall through to the generic message.
  }
  return undefined;
}

function getAccountId(accessToken: string): string | null {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const auth = payload?.[JWT_CLAIM_PATH] as { chatgpt_account_id?: string } | undefined;
  const accountId = auth?.chatgpt_account_id;
  return typeof accountId === "string" && accountId.length > 0 ? accountId : null;
}

export async function refreshOpenAIToken(
  refreshToken: string,
  previous?: OAuthCredentials,
): Promise<OAuthCredentials> {
  if (previous?.chatgpt) {
    const tokens = await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: previous.chatgpt.clientId,
    });
    const scopes = grantedScopes(tokens.scope ?? previous.chatgpt.scopes.join(" "));
    return { ...previous, ...sessionTokens(tokens), chatgpt: { ...previous.chatgpt, scopes } };
  }
  // Only existing Codex sessions use this grant. Never mix registrations.
  const response = await fetch("https://auth.openai.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: "app_EMoamEEZ73f0CkXaXp7hrann",
    }),
    signal: oauthRequestSignal(),
  });

  if (!response.ok) {
    const reason = await response.json().catch(() => null);
    const invalid = reason?.error === "invalid_grant" || reason?.error === "invalid_token";
    throw new Error(
      `OpenAI token refresh failed (${response.status})${invalid ? ": invalid_grant" : ""}`,
    );
  }

  const data = (await response.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };

  const creds: OAuthCredentials = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };

  const accountId = getAccountId(creds.accessToken);
  if (accountId) {
    creds.accountId = accountId;
  }

  return creds;
}
