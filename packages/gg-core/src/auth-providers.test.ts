import { describe, expect, it } from "vitest";
import type { Provider } from "@kleio/ai";
import { getListedModels, getModelsForProvider, isHiddenProvider } from "./model-registry.js";
import { AUTH_PROVIDERS, authPriorityNote, describeAuthMethods } from "./auth-providers.js";

/**
 * The login screen advertises each provider's models in prose. Nothing else
 * ties that prose to the registry, so a model added or retired there silently
 * leaves the login copy lying (Fable 5 lingered on the list after retirement).
 * These tests are that tie.
 */
describe("AUTH_PROVIDERS descriptions match the model registry", () => {
  /**
   * Descriptions abbreviate after the first mention ("Claude Fable 5.2, Opus 5.5"
   * — not "Claude Opus 5"), so a model counts as listed when either its full
   * registry name or that name minus its leading brand word appears.
   */
  function mentions(description: string, modelName: string): boolean {
    if (description.includes(modelName)) return true;
    const withoutBrand = modelName.split(" ").slice(1).join(" ");
    return withoutBrand.length > 0 && description.includes(withoutBrand);
  }

  it.each(AUTH_PROVIDERS.map((p) => [p.value, p.description] as const))(
    "%s lists every registered model",
    (provider, description) => {
      const models = getModelsForProvider(provider as Provider);
      expect(models.length, `${provider} has no registered models`).toBeGreaterThan(0);
      for (const model of models) {
        expect(mentions(description, model.name), `${provider} omits ${model.name}`).toBe(true);
      }
    },
  );

  it("names no model the registry has retired", () => {
    const retired = [
      "Fable 5,",
      "Fable 5.1",
      "Opus 5,",
      "Sonnet 5,",
      "Opus 4.8",
      "Opus 4.7",
      "Opus 4.6",
      "GPT-5.4",
      "GPT-6 Sol",
      "K2.7 Code",
      "M4 Highspeed",
      "Grok 4.4",
    ];
    for (const { value, description } of AUTH_PROVIDERS) {
      for (const name of retired) {
        expect(description, `${value} still advertises ${name}`).not.toContain(name);
      }
    }
  });
});

describe("hidden providers", () => {
  it("are left out of the login list and the unfiltered model lists", () => {
    // Gemini is hidden until a sign-in path works for personal accounts.
    expect(isHiddenProvider("gemini")).toBe(true);
    expect(AUTH_PROVIDERS.map((p) => p.value)).not.toContain("gemini");
    expect(getListedModels().some((m) => m.provider === "gemini")).toBe(false);
    // The registry itself keeps the models, so un-hiding is a one-line change.
    expect(getModelsForProvider("gemini").length).toBeGreaterThan(0);
    expect(AUTH_PROVIDERS.map((p) => p.value)).toContain("anthropic");
  });
});

describe("where an API key comes from", () => {
  // The site each provider's key page must be on: a link in the key form
  // opens it in the browser, so it can never point anywhere else.
  const SITE: Record<string, string> = {
    anthropic: "claude.com",
    xai: "x.ai",
    moonshot: "kimi.ai",
    glm: "z.ai",
    minimax: "minimax.io",
    xiaomi: "xiaomimimo.com",
    deepseek: "deepseek.com",
    sakana: "sakana.ai",
    openrouter: "openrouter.ai",
    huggingface: "huggingface.co",
  };
  const onSite = (url: string | undefined, site: string): boolean => {
    if (!url) return false;
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === site || parsed.hostname.endsWith(`.${site}`))
    );
  };

  it("gives every listed key provider an https page on its own site", () => {
    // AUTH_PROVIDERS is the listed ones: hidden providers are already left out.
    const keyProviders = AUTH_PROVIDERS.filter((p) => p.methods.includes("apikey"));
    expect(keyProviders.map((p) => p.value).sort()).toEqual(Object.keys(SITE).sort());
    for (const p of keyProviders) {
      expect(onSite(p.apiKeyUrl, SITE[p.value]!), `${p.value}: ${p.apiKeyUrl}`).toBe(true);
      for (const v of p.apiKeyVariants ?? []) {
        expect(onSite(v.apiKeyUrl, SITE[p.value]!), `${v.key}: ${v.apiKeyUrl}`).toBe(true);
      }
    }
  });

  it("sends each kind of Xiaomi key to its own page", () => {
    const xiaomi = AUTH_PROVIDERS.find((p) => p.value === "xiaomi");
    expect(xiaomi?.apiKeyVariants?.map((v) => v.apiKeyUrl)).toEqual([
      "https://platform.xiaomimimo.com/console/plan-manage",
      "https://platform.xiaomimimo.com/console/api-keys",
    ]);
  });

  it("names no page for a provider that only signs in by account", () => {
    for (const p of AUTH_PROVIDERS.filter((x) => !x.methods.includes("apikey"))) {
      expect(p.apiKeyUrl).toBeUndefined();
    }
  });
});

describe("Anthropic", () => {
  it("takes an API key only, kept in its own place", () => {
    const anthropic = AUTH_PROVIDERS.find((p) => p.value === "anthropic");
    expect(anthropic?.methods).toEqual(["apikey"]);
    expect(anthropic?.apiKeyVariants?.map((v) => v.key)).toEqual(["anthropic-api"]);
    expect(authPriorityNote("anthropic")).toBeUndefined();
  });

  it("says the key is billed separately from a Claude plan", () => {
    const [key, ...rest] = describeAuthMethods("anthropic");
    expect(rest).toEqual([]);
    expect(key?.billing).toMatch(/per token.*separately from any Claude plan/);
  });
});
