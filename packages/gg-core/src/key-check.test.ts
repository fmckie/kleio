import { describe, expect, it, vi } from "vitest";
import { canCheckKey, checkApiKey, hasKeyCheck } from "./key-check.js";
import { MINIMAX_CN_BASE_URL } from "./minimax-region.js";

type Reply = { status: number; body?: unknown; html?: string } | "network-error";

/** A fetch that answers by the request's host and path, and records what it was sent. */
function fakeFetch(answer: (url: URL) => Reply) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    void init;
    const reply = answer(new URL(String(input)));
    if (reply === "network-error") throw new TypeError("fetch failed");
    if (reply.html !== undefined) {
      return new Response(reply.html, {
        status: reply.status,
        headers: { "content-type": "text/html" },
      });
    }
    return new Response(JSON.stringify(reply.body ?? {}), {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

function sent(fetch: ReturnType<typeof fakeFetch>): { url: string; auth: string | undefined }[] {
  return fetch.mock.calls.map((call) => ({
    url: String(call[0]),
    auth: (call[1] as { headers?: Record<string, string> } | undefined)?.headers?.Authorization,
  }));
}

/** Each provider with one endpoint: where its key is checked. */
const SINGLE: { provider: string; variant?: string; url: string }[] = [
  {
    provider: "anthropic",
    variant: "anthropic-api",
    url: "https://api.anthropic.com/v1/models?limit=1",
  },
  { provider: "xai", url: "https://api.x.ai/v1/api-key" },
  { provider: "deepseek", url: "https://api.deepseek.com/user/balance" },
  { provider: "openrouter", url: "https://openrouter.ai/api/v1/key" },
  { provider: "huggingface", url: "https://huggingface.co/api/whoami-v2" },
  { provider: "moonshot", url: "https://api.moonshot.ai/v1/models" },
  { provider: "glm", url: "https://api.z.ai/api/coding/paas/v4/models" },
  { provider: "xiaomi", variant: "xiaomi-credits", url: "https://api.xiaomimimo.com/v1/models" },
];

describe("checkApiKey: providers with one endpoint", () => {
  for (const { provider, variant, url } of SINGLE) {
    const name = variant ?? provider;

    it(`${name}: accepted on 200, with the key sent only to the provider's own host`, async () => {
      const fetch = fakeFetch(() => ({ status: 200 }));
      expect(await checkApiKey(provider, "the-key", variant, { fetch })).toEqual({
        verdict: "accepted",
      });
      expect(sent(fetch)).toEqual([{ url, auth: "Bearer the-key" }]);
    });

    it(`${name}: refused on 401`, async () => {
      const fetch = fakeFetch(() => ({ status: 401, body: { error: "Invalid API Key" } }));
      expect((await checkApiKey(provider, "made-up", variant, { fetch })).verdict).toBe("refused");
    });

    it(`${name}: unknown when offline, rate-limited, failing or blocked`, async () => {
      for (const reply of [
        "network-error",
        { status: 429 },
        { status: 500 },
        { status: 503 },
        { status: 404 },
        // A region block or firewall page: about where you are, not about the key.
        { status: 403, html: "<title>403</title>403 Forbidden" },
        { status: 403, body: { error: "forbidden" } },
      ] satisfies Reply[]) {
        const fetch = fakeFetch(() => reply);
        expect((await checkApiKey(provider, "a-key", variant, { fetch })).verdict).toBe("unknown");
      }
    });
  }

  it("xai: refused on its own 400 for a key it doesn't know, unknown on any other 400", async () => {
    const badKey = fakeFetch(() => ({
      status: 400,
      body: {
        code: "invalid-argument",
        error: "Incorrect API key provided. You can obtain an API key from https://console.x.ai.",
      },
    }));
    expect((await checkApiKey("xai", "made-up", undefined, { fetch: badKey })).verdict).toBe(
      "refused",
    );
    const other = fakeFetch(() => ({ status: 400, body: { error: "Bad request" } }));
    expect((await checkApiKey("xai", "a-key", undefined, { fetch: other })).verdict).toBe(
      "unknown",
    );
    // Only xAI's 400 means that: another provider saying the same words is not trusted.
    expect((await checkApiKey("deepseek", "a-key", undefined, { fetch: badKey })).verdict).toBe(
      "unknown",
    );
  });
});

describe("checkApiKey: Anthropic", () => {
  it("names the API version, which Anthropic requires", async () => {
    const fetch = fakeFetch(() => ({ status: 200 }));
    await checkApiKey("anthropic", "a-key", "anthropic-api", { fetch });
    const init = fetch.mock.calls[0]?.[1] as { headers: Record<string, string> };
    expect(init.headers["anthropic-version"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("refuses a Claude sign-in token or an admin key without sending it anywhere", async () => {
    const fetch = fakeFetch(() => ({ status: 200 }));
    for (const pasted of ["sk-ant-oat01-synthetic", "sk-ant-admin01-synthetic"]) {
      for (const variant of ["anthropic-api", undefined]) {
        const result = await checkApiKey("anthropic", pasted, variant, { fetch });
        expect(result.verdict).toBe("refused");
        expect(result.problem).toMatch(/Claude Console/);
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("explains a key that needs a workspace, instead of saving it as unchecked", async () => {
    const fetch = fakeFetch(() => ({
      status: 400,
      body: {
        type: "error",
        error: {
          type: "invalid_request_error",
          message:
            "This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header.",
        },
      },
    }));
    const result = await checkApiKey("anthropic", "a-key", "anthropic-api", { fetch });
    expect(result.verdict).toBe("refused");
    expect(result.problem).toMatch(/single workspace/);
  });

  it("keeps a key when Anthropic can't say: another 400, no permission, a limit", async () => {
    for (const status of [400, 402, 403, 429, 500]) {
      const fetch = fakeFetch(() => ({ status, body: { error: { message: "spend limit" } } }));
      expect(await checkApiKey("anthropic", "a-key", "anthropic-api", { fetch })).toEqual({
        verdict: "unknown",
      });
    }
  });
});

describe("checkApiKey: Xiaomi Token Plan (three clusters)", () => {
  const AMS = "https://token-plan-ams.xiaomimimo.com/v1";

  it("accepts a key one cluster knows, and says which", async () => {
    const fetch = fakeFetch((url) =>
      url.hostname === "token-plan-ams.xiaomimimo.com" ? { status: 200 } : { status: 401 },
    );
    expect(await checkApiKey("xiaomi", "tp-key", "xiaomi", { fetch })).toEqual({
      verdict: "accepted",
      baseUrl: AMS,
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("refuses only when all three clusters do", async () => {
    const all = fakeFetch(() => ({ status: 401 }));
    expect((await checkApiKey("xiaomi", "made-up", "xiaomi", { fetch: all })).verdict).toBe(
      "refused",
    );
    // With no variant named, Xiaomi's first one (Token Plan) is checked.
    expect((await checkApiKey("xiaomi", "made-up", undefined, { fetch: all })).verdict).toBe(
      "refused",
    );
    // One cluster unreachable: the key may be its.
    const two = fakeFetch((url) =>
      url.hostname === "token-plan-cn.xiaomimimo.com" ? "network-error" : { status: 401 },
    );
    expect((await checkApiKey("xiaomi", "tp-key", "xiaomi", { fetch: two })).verdict).toBe(
      "unknown",
    );
  });
});

describe("checkApiKey: MiniMax (two regions)", () => {
  const code = (status_code: number): Reply => ({
    status: 200,
    body: { base_resp: { status_code } },
  });

  it("accepts a key one region knows, and says which", async () => {
    const fetch = fakeFetch((url) => (url.hostname === "api.minimax.cn" ? code(0) : code(1004)));
    expect(await checkApiKey("minimax", "sk-cp-key", undefined, { fetch })).toEqual({
      verdict: "accepted",
      baseUrl: MINIMAX_CN_BASE_URL,
    });
  });

  it("refuses a key both regions reject with MiniMax's own code", async () => {
    // What both regions really answer to a made-up key: 200 with code 1004.
    const fetch = fakeFetch(() => code(1004));
    expect((await checkApiKey("minimax", "made-up", undefined, { fetch })).verdict).toBe("refused");
  });

  it("can't tell for a pay-as-you-go key: the balance call answers 400 either way", async () => {
    const fetch = fakeFetch(() => ({ status: 400, body: { base_resp: { status_code: 1004 } } }));
    expect((await checkApiKey("minimax", "sk-api-made-up", undefined, { fetch })).verdict).toBe(
      "unknown",
    );
    expect(sent(fetch).every((call) => call.url.endsWith("/account/query_balance"))).toBe(true);
  });

  it("is unknown when one region is unreachable or forbidden", async () => {
    const offline = fakeFetch((url) =>
      url.hostname === "api.minimax.cn" ? "network-error" : code(1004),
    );
    expect((await checkApiKey("minimax", "a-key", undefined, { fetch: offline })).verdict).toBe(
      "unknown",
    );
    const blocked = fakeFetch((url) =>
      url.hostname === "api.minimax.cn" ? { status: 403, html: "blocked" } : code(1004),
    );
    expect((await checkApiKey("minimax", "a-key", undefined, { fetch: blocked })).verdict).toBe(
      "unknown",
    );
  });
});

describe("checkApiKey: providers with no check", () => {
  it("is unknown for Sakana and for a name it has never heard of, without any request", async () => {
    const fetch = fakeFetch(() => ({ status: 401 }));
    for (const provider of ["sakana", "gemini", "constructor", "toString"]) {
      expect(hasKeyCheck(provider)).toBe(false);
      expect(await checkApiKey(provider, "a-key", undefined, { fetch })).toEqual({
        verdict: "unknown",
      });
    }
    expect(await checkApiKey("xai", "", undefined, { fetch })).toEqual({ verdict: "unknown" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("knows which providers it can check", () => {
    for (const provider of [
      "xai",
      "deepseek",
      "openrouter",
      "huggingface",
      "moonshot",
      "glm",
      "minimax",
      "xiaomi",
    ]) {
      expect(hasKeyCheck(provider)).toBe(true);
    }
    expect(hasKeyCheck("xiaomi", "xiaomi-credits")).toBe(true);
  });

  it("never throws, whatever the fetch does", async () => {
    const fetch = vi.fn(() => {
      throw new Error("boom");
    }) as unknown as typeof globalThis.fetch;
    expect(await checkApiKey("glm", "a-key", undefined, { fetch })).toEqual({ verdict: "unknown" });
  });

  it("can tell nothing about a Sakana key or a MiniMax pay-as-you-go key", () => {
    expect(canCheckKey("sakana", "sk-anything")).toBe(false);
    expect(canCheckKey("minimax", "sk-api-payg")).toBe(false);
    expect(canCheckKey("minimax", "sk-cp-plan")).toBe(true);
    expect(canCheckKey("deepseek", "sk-api-looks-alike")).toBe(true);
    expect(canCheckKey("xiaomi-credits", "k")).toBe(true);
  });
});
