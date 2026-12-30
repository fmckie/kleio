import { describe, it, expect, vi } from "vitest";
import type { Provider } from "@kleio/ai";
import { getDefaultModel, registerRuntimeModels, clearRuntimeModels } from "./model-registry.js";
import {
  resolveHeadlessDefault,
  resolveStartOrFallback,
  type ProviderAuthLookup,
} from "./resolve-start.js";

const ALL: Provider[] = [
  "anthropic",
  "xiaomi",
  "openai",
  "gemini",
  "glm",
  "moonshot",
  "minimax",
  "deepseek",
  "openrouter",
  "sakana",
  "xai",
];

/** Fake auth lookup: only the providers in `set` are "logged in". */
function auth(...connected: Provider[]): ProviderAuthLookup {
  const set = new Set<string>(connected);
  return { hasProviderAuth: async (p) => set.has(p) };
}

describe("resolveStartOrFallback", () => {
  it("falls back to preferred + default model when no provider is logged in", async () => {
    const res = await resolveStartOrFallback(auth(), ALL, "anthropic", undefined);
    expect(res.loggedIn).toBe(false);
    expect(res.provider).toBe("anthropic");
    expect(res.model).toBe(getDefaultModel("anthropic").id);
  });

  it("honors a non-anthropic preferred provider in the logged-out fallback", async () => {
    const res = await resolveStartOrFallback(auth(), ALL, "openai", undefined);
    expect(res.loggedIn).toBe(false);
    expect(res.provider).toBe("openai");
    expect(res.model).toBe(getDefaultModel("openai").id);
  });

  it("uses the preferred provider's default model when logged in with no saved model", async () => {
    const res = await resolveStartOrFallback(auth("anthropic"), ALL, "anthropic", undefined);
    expect(res.loggedIn).toBe(true);
    expect(res.provider).toBe("anthropic");
    expect(res.model).toBe(getDefaultModel("anthropic").id);
  });

  it("keeps a saved model that belongs to the preferred provider", async () => {
    const saved = getDefaultModel("anthropic").id;
    const res = await resolveStartOrFallback(auth("anthropic"), ALL, "anthropic", saved);
    expect(res.loggedIn).toBe(true);
    expect(res.provider).toBe("anthropic");
    expect(res.model).toBe(saved);
  });

  it("starts a session pinned to a retired model on the provider's default", async () => {
    for (const retired of ["claude-fable-5-1", "claude-fable-5"]) {
      const res = await resolveStartOrFallback(auth("anthropic"), ALL, "anthropic", retired);
      expect(res).toEqual({
        provider: "anthropic",
        model: getDefaultModel("anthropic").id,
        loggedIn: true,
      });
    }
  });

  it("ignores a saved model that belongs to a different provider", async () => {
    // Saved model is an OpenAI model but preferred is anthropic → default anthropic.
    const otherProviderModel = getDefaultModel("openai").id;
    const res = await resolveStartOrFallback(
      auth("anthropic"),
      ALL,
      "anthropic",
      otherProviderModel,
    );
    expect(res.provider).toBe("anthropic");
    expect(res.model).toBe(getDefaultModel("anthropic").id);
  });

  it("falls back to the first logged-in provider when preferred is not connected", async () => {
    // Preferred anthropic is logged out; only openai is connected.
    const res = await resolveStartOrFallback(auth("openai"), ALL, "anthropic", undefined);
    expect(res.loggedIn).toBe(true);
    expect(res.provider).toBe("openai");
    expect(res.model).toBe(getDefaultModel("openai").id);
  });

  it("stays on Claude when it stopped working, rather than moving the chat to a provider that may bill", async () => {
    const waiting = { ...auth("deepseek"), awaitsAnthropicKey: async () => true };
    expect(await resolveStartOrFallback(waiting, ALL, "anthropic", "claude-opus-5-6")).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-6",
      loggedIn: false,
      needsAnthropicKey: true,
    });
    // The key was removed, so nothing is on file: the Claude model they picked still says so.
    expect(
      await resolveStartOrFallback(auth("deepseek"), ALL, "anthropic", "claude-opus-5-6"),
    ).toMatchObject({ provider: "anthropic", loggedIn: false, needsAnthropicKey: true });
    // So does a Claude model that has since been retired.
    expect(
      await resolveStartOrFallback(auth("deepseek"), ALL, "anthropic", "claude-fable-5"),
    ).toMatchObject({
      provider: "anthropic",
      model: getDefaultModel("anthropic").id,
      needsAnthropicKey: true,
    });
    // Someone who chose another provider is unaffected.
    expect(await resolveStartOrFallback(waiting, ALL, "deepseek", undefined)).toMatchObject({
      provider: "deepseek",
      loggedIn: true,
    });
  });

  it("picks the first connected provider in registry order", async () => {
    // Both gemini and glm connected; ALL lists gemini before glm.
    const res = await resolveStartOrFallback(auth("glm", "gemini"), ALL, "anthropic", undefined);
    expect(res.provider).toBe("gemini");
  });

  describe("a project pinned to a local model (provider outside the fixed list)", () => {
    const LOCAL_ID = "local/custom-127-0-0-1-3301/kimi-k3";
    const register = (): void =>
      registerRuntimeModels([
        {
          id: LOCAL_ID,
          name: "kimi-k3",
          provider: "local",
          contextWindow: 262144,
          maxOutputTokens: 8192,
          supportsThinking: false,
          supportsImages: true,
          supportsVideo: false,
          costTier: "low",
          maxThinkingLevel: "high",
        },
      ]);
    const cleanup = (): void => clearRuntimeModels((m) => m.provider === "local");

    it("keeps the pin when the model is registered and the endpoint is authed", async () => {
      register();
      try {
        const res = await resolveStartOrFallback(auth("openai", "local"), ALL, "local", LOCAL_ID);
        expect(res).toEqual({ provider: "local", model: LOCAL_ID, loggedIn: true });
      } finally {
        cleanup();
      }
    });

    it("falls back to a cloud provider when the local model isn't discovered", async () => {
      const res = await resolveStartOrFallback(auth("openai", "local"), ALL, "local", LOCAL_ID);
      expect(res).toEqual({
        provider: "openai",
        model: getDefaultModel("openai").id,
        loggedIn: true,
      });
    });

    it("falls back when the endpoint has no credential", async () => {
      register();
      try {
        const res = await resolveStartOrFallback(auth("openai"), ALL, "local", LOCAL_ID);
        expect(res.provider).toBe("openai");
      } finally {
        cleanup();
      }
    });
  });
});

describe("restoring a model against its active login", () => {
  it.each(["gpt-6.1-sol", "gpt-6.1-terra-fast", "gpt-6-astra"])(
    "keeps the working pin %s",
    async (model) => {
      expect((await resolveStartOrFallback(auth("openai"), ALL, "openai", model)).model).toBe(
        model,
      );
    },
  );
  it("prefers standard 6.3 Astra over 6.2 only when available and no model is pinned", async () => {
    const login = {
      ...auth("openai"),
      getModelAccess: () => ({
        openaiModels: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.3-astra"],
        openaiFastModels: ["gpt-6.3-astra"],
      }),
    };
    expect((await resolveStartOrFallback(login, ALL, "openai", undefined)).model).toBe(
      "gpt-6.3-astra",
    );
    expect(await resolveHeadlessDefault(login, "openai")).toBe("gpt-6.3-astra");
    expect((await resolveStartOrFallback(login, ALL, "openai", "gpt-6.2-sol")).model).toBe(
      "gpt-6.2-sol",
    );
    const restricted = { ...login, getModelAccess: () => ({ openaiModels: ["gpt-6.2-sol"] }) };
    expect(await resolveHeadlessDefault(restricted, "openai")).toBe("gpt-6.2-sol");
  });
  it("restores eligible Fast pins, never promotes a default, and filters removed models", async () => {
    const id = "gpt-6.2-astra";
    const fast = `${id}-fast`;
    let models = ["gpt-6-luna"];
    const login = {
      ...auth("openai"),
      refreshModelAccess: async () => {
        models = [id];
      },
      getModelAccess: () => ({ openaiModels: models, openaiFastModels: [id] }),
    };
    expect((await resolveStartOrFallback(login, ALL, "openai", fast)).model).toBe(fast);
    expect((await resolveStartOrFallback(login, ALL, "openai", "gpt-6-luna")).model).toBe(id);
    expect((await resolveStartOrFallback(login, ALL, "openai", undefined)).model).toBe(id);
    const restricted = { ...login, getModelAccess: () => ({ openaiModels: [id] }) };
    expect((await resolveStartOrFallback(restricted, ALL, "openai", fast)).model).toBe(id);
    const empty = { ...login, getModelAccess: () => ({ openaiModels: [] }) };
    expect((await resolveStartOrFallback(empty, ALL, "openai", fast)).loggedIn).toBe(false);
    await expect(resolveHeadlessDefault(empty, "openai")).rejects.toThrow(/not available/);
  });
  it("keeps public K3 past the Code cutoff and upgrades only retired selections", async () => {
    const now = vi.spyOn(Date, "now");
    try {
      const start = async (kimiCode: boolean, saved: string) =>
        (
          await resolveStartOrFallback(
            {
              ...auth("moonshot"),
              getModelAccess: () => ({
                kimiCode,
                storageKeys: kimiCode ? ["moonshot-oauth", "moonshot"] : ["moonshot"],
              }),
            },
            ALL,
            "moonshot",
            saved,
          )
        ).model;
      now.mockReturnValue(Date.parse("2026-12-18T11:59:59Z"));
      expect(await start(true, "kimi-k3")).toBe("kimi-k3");
      now.mockReturnValue(Date.parse("2026-12-18T12:00:00Z"));
      expect(await start(true, "kimi-k3")).toBe("kimi-k3.1-pro");
      expect(await start(false, "kimi-k3")).toBe("kimi-k3");
      expect(await start(true, "kimi-for-coding")).toBe("kimi-for-coding");
      expect(await start(false, "kimi-for-coding")).toBe("kimi-k3.1-pro");
      expect(await start(false, "kimi-k2.7-code")).toBe("kimi-k3.1-pro");
    } finally {
      now.mockRestore();
    }
  });
  it("does not infer a paid entitlement or restore a paid tier", async () => {
    const free = { ...auth("openai"), getModelAccess: () => ({ openaiPlan: "free" }) };
    expect((await resolveStartOrFallback(free, ALL, "openai", "gpt-6.3-astra-fast")).model).toBe(
      "gpt-6-luna",
    );
    expect(
      (await resolveStartOrFallback(auth("anthropic"), ALL, "anthropic", "claude-opus-5-5-fast"))
        .model,
    ).toBe("claude-opus-5-5");
    expect(
      (
        await resolveStartOrFallback(
          { ...auth("minimax"), getModelAccess: () => ({ minimaxPlan: true }) },
          ALL,
          "minimax",
          "MiniMax-M3",
        )
      ).model,
    ).toBe("MiniMax-M4");
    expect(
      (await resolveStartOrFallback(auth("minimax"), ALL, "minimax", "MiniMax-M3")).model,
    ).toBe("MiniMax-M3");
  });
});

it("loads the current plan before choosing the JSON and RPC default", async () => {
  let loaded = false;
  const login = {
    hasProviderAuth: async () => {
      loaded = true;
      return true;
    },
    getModelAccess: () => ({ openaiPlan: loaded ? "free" : undefined }),
  };
  expect(await resolveHeadlessDefault(login, "openai")).toBe("gpt-6-luna");
  expect(await resolveHeadlessDefault(auth("openai"), "openai")).toBe("gpt-6.3-astra");
  expect(await resolveHeadlessDefault(auth("anthropic"), "anthropic")).toBe("claude-opus-5-6");
});
