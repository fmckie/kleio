import net from "node:net";
import { once } from "node:events";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginCancelledError } from "./cancel.js";
import { loginOpenAI, planModels, refreshOpenAIToken } from "./openai.js";
import { AuthStorage } from "../auth-storage.js";
import { getDefaultModel, getModel, modelAccessProblem } from "../model-registry.js";
import type { OAuthLoginCallbacks } from "./types.js";

const originalFetch = globalThis.fetch;
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const clientId = "oaiapp_test";
let home: string;
let opened: URL[];
const current = () => opened.at(-1)!.searchParams;
const claims: Record<string, unknown> = {};

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "kleio-chatgpt-"));
  vi.spyOn(os, "homedir").mockReturnValue(home);
  opened = [];
  for (const key of Object.keys(claims)) delete claims[key];
});

function signedId() {
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const body = [
    encode({ alg: "RS256", kid: "test" }),
    encode({
      sub: "acct-123",
      iss: "https://auth.openai.com",
      aud: clientId,
      nonce: current().get("nonce"),
      iat: now,
      exp: now + 300,
      ...claims,
    }),
  ].join(".");
  return `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
}

function mockTokenExchange(
  options: { scope?: string; retry?: boolean; badSignature?: boolean } = {},
) {
  const exchange = vi.fn(async (form: URLSearchParams): Promise<Response> => {
    if (options.retry && opened.length === 1)
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    const refreshing = form.get("grant_type") === "refresh_token";
    return Response.json({
      access_token: refreshing ? "renewed" : "opaque-access",
      refresh_token: refreshing ? "refresh-2" : "refresh-1",
      expires_in: 3600,
      ...(!refreshing
        ? {
            id_token: signedId() + (options.badSignature ? "bad" : ""),
            scope:
              options.scope ?? "openid offline_access resource.invoke chatgpt.tokens.use.direct",
          }
        : {}),
    });
  });
  globalThis.fetch = async (url, init) => {
    switch (String(url)) {
      case "https://auth.openai.com/api/accounts/oauth/token":
        return exchange(init?.body as URLSearchParams);
      case "https://auth.openai.com/.well-known/jwks.json":
        return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test" }] });
      case "https://api.openai.com/v1/models":
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer opaque-access");
        return Response.json({
          models: [
            { slug: "gpt-6.2-sol", visibility: "hidden" },
            { slug: "gpt-6-luna", visibility: "list" },
          ],
        });
      default:
        throw new Error("Unexpected network request");
    }
  };
  return exchange;
}

function callbackUrl() {
  const params = current();
  const url = new URL(params.get("redirect_uri")!);
  url.searchParams.set("code", "abc123");
  url.searchParams.set("state", params.get("state")!);
  if (params.get("client_id") === "dynamic_agent_client")
    url.searchParams.set("client_id", clientId);
  return url;
}

/** Capture the authorize URL the flow asks the browser to open. */
function callbacksWithPaste(paste: (message: string) => Promise<string>): {
  callbacks: OAuthLoginCallbacks;
  authUrl: () => string;
  prompts: string[];
} {
  const prompts: string[] = [];
  return {
    prompts,
    authUrl: () => opened.at(-1)!.toString(),
    callbacks: {
      onOpenUrl: (url) => {
        opened.push(new URL(url));
      },
      onStatus: () => {},
      onPromptCode: async (message) => {
        prompts.push(message);
        return paste(message);
      },
    },
  };
}

afterEach(async () => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
  await fs.rm(home, { recursive: true, force: true });
});

it("keeps only listed ChatGPT models and advertised Fast and effort choices", async () => {
  globalThis.fetch = vi.fn(async () =>
    Response.json({
      models: [
        {
          slug: "gpt-6.2-astra",
          visibility: "list",
          service_tiers: [{ id: "priority" }],
          supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }],
        },
        {
          slug: "gpt-6.3-astra",
          visibility: "list",
          service_tiers: [],
          additional_speed_tiers: ["fast"],
        },
        { slug: "gpt-6.1-sol", visibility: "list", service_tiers: [{ id: "ultrafast" }] },
        { slug: "gpt-6.2-sol", visibility: "hidden", additional_speed_tiers: ["fast"] },
        { slug: "gpt-6-luna" },
      ],
    }),
  );
  expect(await planModels("offline")).toEqual({
    models: ["gpt-6.2-astra", "gpt-6.3-astra", "gpt-6.1-sol"],
    fastModels: ["gpt-6.2-astra", "gpt-6.3-astra"],
    efforts: { "gpt-6.2-astra": ["low", "medium"] },
  });
});

it("distinguishes an empty catalog from a transient invalid response", async () => {
  globalThis.fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ models: [] }))
    .mockResolvedValueOnce(Response.json({ data: [] }));
  expect((await planModels("offline")).models).toEqual([]);
  await expect(planModels("offline")).rejects.toThrow(/models/);
});

describe("loginOpenAI on a headless host", () => {
  /**
   * Regression for #20. Over SSH the loopback listener binds fine (port 1455 is
   * free on the server) but no browser will ever hit it, so waiting on it alone
   * meant a two-minute silence. The paste route must be offered immediately.
   */
  it("offers the paste prompt immediately instead of waiting out the listener", async () => {
    mockTokenExchange();
    let promptedAt = 0;
    const startedAt = Date.now();

    const holder = callbacksWithPaste(async () => {
      promptedAt = Date.now();
      const state = new URL(holder.authUrl()).searchParams.get("state");
      return `http://127.0.0.1:1455/auth/callback?code=abc123&state=${state}&client_id=${clientId}`;
    });

    // Nothing will ever hit the listener here; the paste route drives this
    // login, and it has to be offered without waiting for the listener to lapse.
    const creds = await loginOpenAI(holder.callbacks);

    expect(promptedAt).toBeGreaterThan(0);
    expect(promptedAt - startedAt).toBeLessThan(5_000);
    expect(creds.chatgpt?.subject).toBe("acct-123");
    expect(creds.accountId).toBe("chatgpt:acct-123");
  }, 20_000);

  it("does not blame a local server that started fine", async () => {
    mockTokenExchange();
    const holder = callbacksWithPaste(async () => {
      const state = new URL(holder.authUrl()).searchParams.get("state");
      return `http://127.0.0.1:1455/auth/callback?code=abc123&state=${state}&client_id=${clientId}`;
    });

    await loginOpenAI(holder.callbacks);

    // The listener bound fine — the browser is simply elsewhere. Saying the
    // server failed sent people chasing a port problem they did not have.
    expect(holder.prompts.length).toBeGreaterThan(0);
    expect(holder.prompts[0]).not.toContain("Could not start local server");
    expect(holder.prompts[0]).toContain("SSH/headless");
  }, 20_000);

  it("completes the login from a pasted callback URL", async () => {
    const fetchMock = mockTokenExchange();
    let pasted: string | null = null;

    const holder = callbacksWithPaste(async () => {
      // The operator copies the whole URL the browser landed on, state included.
      const state = new URL(holder.authUrl()).searchParams.get("state");
      pasted = `http://127.0.0.1:1455/auth/callback?code=abc123&state=${state}&client_id=${clientId}`;
      return pasted;
    });

    const creds = await loginOpenAI(holder.callbacks);

    expect(pasted).not.toBeNull();
    expect(creds.accessToken).toBe("opaque-access");
    expect(creds.chatgpt?.subject).toBe("acct-123");
    expect(creds.accountId).toBe("chatgpt:acct-123");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }, 20_000);

  // The listener enforces this; a pasted URL must not be a way around it.
  it("rejects a pasted callback whose state belongs to another attempt", async () => {
    mockTokenExchange();
    const { callbacks } = callbacksWithPaste(
      async () => "http://localhost:1455/auth/callback?code=abc123&state=not-my-state",
    );

    await expect(loginOpenAI(callbacks)).rejects.toThrow(/state mismatch/i);
  }, 20_000);

  it("re-asks when the paste contains no code rather than failing the login", async () => {
    mockTokenExchange();
    let attempt = 0;

    const holder = callbacksWithPaste(async () => {
      attempt++;
      if (attempt === 1) return "oops wrong clipboard";
      const state = new URL(holder.authUrl()).searchParams.get("state");
      return `http://127.0.0.1:1455/auth/callback?code=abc123&state=${state}&client_id=${clientId}`;
    });

    const creds = await loginOpenAI(holder.callbacks);

    expect(attempt).toBe(2);
    expect(holder.prompts[1]).toContain("didn't contain an authorization code");
    expect(creds.chatgpt?.subject).toBe("acct-123");
    expect(creds.accountId).toBe("chatgpt:acct-123");
  }, 20_000);
});

/** Whether something is listening on the loopback callback port. */
function port1455Listening(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(1455, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

describe("loginOpenAI cancel", () => {
  it("frees port 1455 at once, so the next sign-in can start", async () => {
    const fetchMock = mockTokenExchange();
    const controller = new AbortController();
    // The prompt never answers and no browser calls back: only cancel ends this.
    const login = loginOpenAI({
      onOpenUrl: () => {},
      onStatus: () => {},
      onPromptCode: () => new Promise<string>(() => {}),
      signal: controller.signal,
    });
    await vi.waitFor(async () => expect(await port1455Listening()).toBe(true));

    const cancelledAt = Date.now();
    controller.abort();
    await expect(login).rejects.toBeInstanceOf(LoginCancelledError);
    await vi.waitFor(async () => expect(await port1455Listening()).toBe(false));
    expect(Date.now() - cancelledAt).toBeLessThan(2_000);
    expect(fetchMock).not.toHaveBeenCalled();

    // A second sign-in binds the port the first one held.
    const again = new AbortController();
    const second = loginOpenAI({
      onOpenUrl: () => {},
      onStatus: () => {},
      onPromptCode: () => new Promise<string>(() => {}),
      signal: again.signal,
    });
    await vi.waitFor(async () => expect(await port1455Listening()).toBe(true));
    again.abort();
    await expect(second).rejects.toBeInstanceOf(LoginCancelledError);
    await vi.waitFor(async () => expect(await port1455Listening()).toBe(false));
  }, 20_000);
});

describe("ChatGPT plan sign-in", () => {
  function automatic() {
    const holder = callbacksWithPaste(() => new Promise<string>(() => {}));
    const controller = new AbortController();
    const login = loginOpenAI({ ...holder.callbacks, signal: controller.signal });
    return { controller, login };
  }

  it("accepts the first loopback request, ignores wrong paths and states and exchanges the same redirect", async () => {
    const exchange = mockTokenExchange();
    const { controller, login } = automatic();
    try {
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      const params = current();
      expect(opened[0].origin + opened[0].pathname).toBe(
        "https://auth.openai.com/api/accounts/authorize",
      );
      expect(params.get("client_id")).toBe("dynamic_agent_client");
      expect(params.get("agent_name_hint")).toBe("Kleio");
      expect(params.has("originator")).toBe(false);
      expect(params.get("ext_agent_host_id")).toMatch(/^urn:uuid:/);
      expect(params.get("scope")?.split(" ")).toContain("chatgpt.tokens.use.direct");
      expect(params.get("redirect_uri")).toBe("http://127.0.0.1:1455/auth/callback");
      const url = callbackUrl();
      expect((await originalFetch(new URL("/favicon.ico", url))).status).toBe(404);
      expect((await originalFetch(`${url}&state=stale`)).status).toBe(400);
      expect((await originalFetch(`${url.origin}${url.pathname}?state=stale&code=x`)).status).toBe(
        400,
      );
      expect(exchange).not.toHaveBeenCalled();
      const response = await originalFetch(url);
      expect(response.status).toBe(200);
      expect(await response.text()).not.toContain("abc123");
      const creds = await login;
      expect(creds.chatgpt).toMatchObject({
        clientId,
        subject: "acct-123",
        models: ["gpt-6-luna"],
      });
      expect(exchange).toHaveBeenCalledOnce();
      const form = exchange.mock.calls[0][0];
      expect(form.get("redirect_uri")).toBe(params.get("redirect_uri"));
      expect(form.get("client_id")).toBe(clientId);
      expect(form.get("resource")).toBe("https://api.openai.com/v1");
      expect(params.get("code_challenge")).toBe(
        crypto.createHash("sha256").update(form.get("code_verifier")!).digest("base64url"),
      );
      expect(await port1455Listening()).toBe(false);
    } finally {
      controller.abort();
      await login.catch(() => {});
    }
  });

  it("reuses the verified registration across logout and can receive a browser callback when 1455 is busy", async () => {
    const exchange = mockTokenExchange();
    const first = await loginOpenAI(
      callbacksWithPaste(async () => callbackUrl().toString()).callbacks,
    );
    const auth = new AuthStorage();
    await auth.setCredentials("openai", first);
    const access = auth.getModelAccess();
    expect(getDefaultModel("openai", access).id).toBe("gpt-6-luna");
    expect(modelAccessProblem(getModel("gpt-6.2-sol")!, access)).toMatch(/not available/);
    await auth.clearCredentials("openai");
    const busy = net.createServer();
    busy.listen(1455, "127.0.0.1");
    await once(busy, "listening");
    const { login, controller } = automatic();
    try {
      await vi.waitFor(() => expect(opened).toHaveLength(2));
      const params = current();
      const url = callbackUrl();
      expect(url.hostname).toBe("127.0.0.1");
      expect(url.port).not.toBe("1455");
      expect(params.get("client_id")).toBe(clientId);
      expect(params.has("agent_name_hint")).toBe(false);
      expect(params.get("ext_agent_host_id")).toBe(opened[0].searchParams.get("ext_agent_host_id"));
      expect((await originalFetch(url)).status).toBe(200);
      const second = await login;
      expect(exchange.mock.calls[1][0].get("redirect_uri")).toBe(params.get("redirect_uri"));
      await auth.setCredentials("openai", second);
      const refreshed = await auth.resolveCredentials("openai", { forceRefresh: true });
      expect(exchange.mock.calls[2][0].get("client_id")).toBe(clientId);
      expect(exchange.mock.calls[2][0].get("refresh_token")).toBe("refresh-1");
      expect(refreshed.chatgpt).toEqual(first.chatgpt);
      expect((await new AuthStorage().getCredentials("openai"))?.refreshToken).toBe("refresh-2");
    } finally {
      controller.abort();
      await login.catch(() => {});
      busy.close();
    }
  });

  it("does not pin a failed sign-in to the host or replace a verified registration", async () => {
    const file = path.join(home, "host.json");
    const callbacks = callbacksWithPaste(async () => callbackUrl().toString()).callbacks;
    mockTokenExchange();
    const fetch = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      String(url).endsWith("/models")
        ? Promise.resolve(Response.json({ models: [] }))
        : fetch(url, init);
    await expect(loginOpenAI(callbacks, { registrationFile: file })).rejects.toThrow(
      /No chat models/,
    );
    expect(JSON.parse(await fs.readFile(file, "utf8")).registrations).toEqual([]);
    globalThis.fetch = fetch;
    claims.sub = "different-account";
    const login = await loginOpenAI(callbacks, { registrationFile: file });
    expect(current().get("client_id")).toBe("dynamic_agent_client");
    expect(login.chatgpt?.subject).toBe("different-account");
    expect(JSON.parse(await fs.readFile(file, "utf8")).registrations).toEqual([
      { clientId, subject: "different-account" },
    ]);
  });

  it("retries a rejected code once using the issued client but fresh state, nonce and PKCE", async () => {
    const exchange = mockTokenExchange({ retry: true });
    await loginOpenAI(callbacksWithPaste(async () => callbackUrl().toString()).callbacks);
    expect(exchange).toHaveBeenCalledTimes(2);
    expect(current().get("client_id")).toBe(clientId);
    for (const name of ["state", "nonce", "code_challenge"])
      expect(current().get(name)).not.toBe(opened[0].searchParams.get(name));
  });

  it.each(["client_id", "state", "denied"])(
    "rejects a missing or denied %s before exchange",
    async (field) => {
      const exchange = mockTokenExchange();
      const holder = callbacksWithPaste(async () => {
        const url = callbackUrl();
        if (field === "denied") url.searchParams.set("error", "access_denied");
        else url.searchParams.delete(field);
        return url.toString();
      });
      await expect(loginOpenAI(holder.callbacks)).rejects.toThrow(
        /registering Kleio|state mismatch|Allow Kleio/,
      );
      expect(exchange).not.toHaveBeenCalled();
    },
  );

  it.each(["iss", "aud", "nonce", "exp", "signature", "scope"])(
    "doesn't trust a bad %s",
    async (field) => {
      mockTokenExchange({
        badSignature: field === "signature",
        scope: field === "scope" ? "openid" : undefined,
      });
      claims[field] = field === "exp" ? 0 : "wrong";
      await expect(
        loginOpenAI(callbacksWithPaste(async () => callbackUrl().toString()).callbacks),
      ).rejects.toThrow(/verify|Allow Kleio/);
    },
  );

  it("rejects another registration or account before replacing the selected connection", async () => {
    const exchange = mockTokenExchange();
    const paste = callbacksWithPaste(async () => callbackUrl().toString());
    const previous = await loginOpenAI(paste.callbacks);
    await expect(
      loginOpenAI(callbacksWithPaste(async () => `${callbackUrl()}&client_id=other`).callbacks, {
        previous,
      }),
    ).rejects.toThrow(/different client/);
    expect(exchange).toHaveBeenCalledOnce();
    claims.sub = "someone-else";
    await expect(loginOpenAI(paste.callbacks, { previous })).rejects.toThrow(
      /original ChatGPT account/,
    );
  });

  it("continues refreshing existing Codex logins separately", async () => {
    const payload = Buffer.from(
      JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-old" } }),
    ).toString("base64url");
    globalThis.fetch = async (url) => {
      expect(url).toBe("https://auth.openai.com/oauth/token");
      return Response.json({
        access_token: `header.${payload}.sig`,
        refresh_token: "new",
        expires_in: 3600,
      });
    };
    expect(await refreshOpenAIToken("old")).toMatchObject({
      accountId: "acct-old",
      refreshToken: "new",
    });
  });
});

it("does not open a browser or adopt an occupied callback in Kleio Dev", async () => {
  const busy = net.createServer();
  busy.listen(1455, "127.0.0.1");
  await once(busy, "listening");
  vi.stubEnv("KLEIO_DEV_SESSION", "1");
  try {
    const holder = callbacksWithPaste(async () => "");
    await expect(loginOpenAI(holder.callbacks)).rejects.toMatchObject({ code: "EADDRINUSE" });
    expect(opened).toHaveLength(0);
  } finally {
    vi.unstubAllEnvs();
    busy.close();
  }
});
