import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthStorage, checkApiKey as realCheck, type KeyCheckResult } from "@kleio/core";
import { blockNetwork } from "../test-support/block-network.js";
import { handleAuthRoutes } from "./auth-routes.js";
import { createSignIn, signInCallbacks } from "./sign-in.js";
import type { SessionRouteContext } from "./route-context.js";

/**
 * The key routes against a real AuthStorage on a temp file, with the provider's
 * answer faked: what `/auth/apikey` saves must follow that answer exactly.
 */
let dir: string;
let authFile: string;
let auth: AuthStorage;
let server: http.Server;
let base: string;
let verdict: KeyCheckResult;
const checkApiKey = vi.fn(async () => verdict);
const broadcastAll = vi.fn();
let ctx: SessionRouteContext;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gg-auth-routes-"));
  authFile = path.join(dir, "auth.json");
  auth = new AuthStorage(authFile);
  verdict = { verdict: "accepted" };
  checkApiKey.mockClear();
  broadcastAll.mockClear();
  ctx = {
    auth,
    checkApiKey,
    broadcastAll,
    broadcast: vi.fn(),
  } as unknown as SessionRouteContext;
  server = http.createServer((req, res) => {
    if (!handleAuthRoutes(ctx, req, res, req.url ?? "", req.method ?? "GET")) {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
});

async function saveKey(body: Record<string, unknown>): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${base}/auth/apikey`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function onDisk(): Promise<Record<string, Record<string, unknown>>> {
  try {
    return JSON.parse(await fs.readFile(authFile, "utf-8")) as Record<
      string,
      Record<string, unknown>
    >;
  } catch {
    return {};
  }
}

describe("POST /auth/apikey", () => {
  it("saves nothing when the provider refuses the key, and says who refused it", async () => {
    verdict = { verdict: "refused" };
    const res = await saveKey({ provider: "glm", key: "  made-up-key  " });

    expect(res.status).toBe(422);
    expect(res.json).toEqual({
      error: "Z.AI refused this key. Check you copied all of it.",
      reason: "key_refused",
    });
    expect(checkApiKey).toHaveBeenCalledWith("glm", "made-up-key", undefined);
    expect(await onDisk()).toEqual({});
    expect(await auth.hasProviderAuth("glm")).toBe(false);
    // Nothing changed, so no window is told anything did.
    expect(broadcastAll).not.toHaveBeenCalled();
  });

  it("leaves a key already on file alone when its replacement is refused", async () => {
    await saveKey({ provider: "deepseek", key: "good-key" });
    verdict = { verdict: "refused" };
    const res = await saveKey({ provider: "deepseek", key: "typo-key" });
    expect(res.status).toBe(422);
    expect((await onDisk()).deepseek?.accessToken).toBe("good-key");
  });

  it("saves a key the provider accepts, with no mark", async () => {
    const res = await saveKey({ provider: "deepseek", key: "good-key" });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, checked: true });
    const saved = (await onDisk()).deepseek;
    expect(saved?.accessToken).toBe("good-key");
    expect(saved).not.toHaveProperty("unchecked");
    expect(broadcastAll.mock.calls.map(([type]) => type)).toEqual([
      "auth_done",
      "auth_change",
      "models_change",
    ]);
  });

  it("saves a key it couldn't ask about, marked as not checked", async () => {
    verdict = { verdict: "unknown" };
    const res = await saveKey({ provider: "sakana", key: "a-key" });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, checked: false });
    expect((await onDisk()).sakana).toMatchObject({ accessToken: "a-key", unchecked: true });
    // Usable at once: the key has to be tried to be proved.
    expect(await auth.hasProviderAuth("sakana")).toBe(true);
  });

  it("sends a regional key to the endpoint that knew it", async () => {
    verdict = { verdict: "accepted", baseUrl: "https://token-plan-ams.xiaomimimo.com/v1" };
    await saveKey({ provider: "xiaomi", key: "tp-key", variant: "xiaomi" });
    expect(checkApiKey).toHaveBeenCalledWith("xiaomi", "tp-key", "xiaomi");
    expect((await onDisk()).xiaomi?.baseUrl).toBe("https://token-plan-ams.xiaomimimo.com/v1");

    verdict = { verdict: "accepted" };
    await saveKey({ provider: "xiaomi", key: "credits-key", variant: "xiaomi-credits" });
    expect(checkApiKey).toHaveBeenLastCalledWith("xiaomi", "credits-key", "xiaomi-credits");
    expect((await onDisk())["xiaomi-credits"]?.baseUrl).toBe("https://api.xiaomimimo.com/v1");
  });

  it("asks nobody about a request it refuses itself", async () => {
    expect((await saveKey({ provider: "openai", key: "x" })).status).toBe(400);
    expect((await saveKey({ provider: "glm", key: "   " })).status).toBe(400);
    expect(checkApiKey).not.toHaveBeenCalled();
  });
});

describe("a key the provider refused, set aside on the host", () => {
  async function post(route: string, body: Record<string, unknown>) {
    const res = await fetch(`${base}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }
  async function setAside(storageKey: string): Promise<void> {
    await auth.setCredentials(storageKey, {
      accessToken: "the-key",
      refreshToken: "",
      expiresAt: Date.now() + 60_000,
    });
    await auth.setAsideRejectedApiKey(storageKey, { status: 401 });
  }

  it("puts it back in use when the provider accepts it on Check again", async () => {
    await setAside("glm");
    const res = await post("/auth/key/recheck", { provider: "glm" });

    expect(res).toEqual({ status: 200, json: { ok: true, result: "accepted" } });
    expect(checkApiKey).toHaveBeenCalledWith("glm", "the-key", "glm");
    expect(Object.keys(await onDisk())).toEqual(["glm"]);
    expect(await auth.hasProviderAuth("glm")).toBe(true);
    expect(broadcastAll.mock.calls.map(([type]) => type)).toEqual(["auth_change", "models_change"]);
  });

  it("leaves it set aside, and tells no window, when the answer isn't yes", async () => {
    await setAside("glm");
    for (const v of ["refused", "unknown"] as const) {
      verdict = { verdict: v };
      expect((await post("/auth/key/recheck", { provider: "glm" })).json).toEqual({
        ok: true,
        result: v,
      });
    }
    expect(Object.keys(await onDisk())).toEqual(["refused:glm"]);
    expect(broadcastAll).not.toHaveBeenCalled();
  });

  it("says when the provider can't be asked, or nothing is set aside", async () => {
    await setAside("sakana");
    expect((await post("/auth/key/recheck", { provider: "sakana" })).json.result).toBe("no_check");
    // A MiniMax pay-as-you-go key: its balance endpoint can't tell a good key from a bad one.
    await auth.setCredentials("minimax", {
      accessToken: "sk-api-payg",
      refreshToken: "",
      expiresAt: Date.now() + 60_000,
    });
    await auth.setAsideRejectedApiKey("minimax", { status: 401 });
    expect((await post("/auth/key/recheck", { provider: "minimax" })).json.result).toBe("no_check");
    expect((await post("/auth/key/recheck", { provider: "deepseek" })).json.result).toBe("missing");
    expect(checkApiKey).not.toHaveBeenCalled();
  });

  it("finds the kind of key that was refused, for a provider with two", async () => {
    await setAside("xiaomi-credits");
    const res = await post("/auth/key/recheck", { provider: "xiaomi" });
    expect(res.json.result).toBe("accepted");
    expect(checkApiKey).toHaveBeenCalledWith("xiaomi", "the-key", "xiaomi-credits");
    expect(Object.keys(await onDisk())).toEqual(["xiaomi-credits"]);
  });

  it("deletes it on Remove key, and only it", async () => {
    await setAside("glm");
    await setAside("deepseek");
    const res = await post("/auth/key/remove", { provider: "glm" });

    expect(res).toEqual({ status: 200, json: { ok: true, removed: true } });
    expect(Object.keys(await onDisk())).toEqual(["refused:deepseek"]);
    expect(broadcastAll.mock.calls).toEqual([["auth_change", { provider: "glm" }]]);
    // Nothing left to remove: still fine, and nobody is told.
    broadcastAll.mockClear();
    expect((await post("/auth/key/remove", { provider: "glm" })).json).toEqual({
      ok: true,
      removed: false,
    });
    expect(broadcastAll).not.toHaveBeenCalled();
  });

  it("only acts on a provider that takes a key, never on a name from the request", async () => {
    await setAside("glm");
    expect((await post("/auth/key/remove", { provider: "openai" })).status).toBe(400);
    expect((await post("/auth/key/remove", { provider: "refused:glm" })).status).toBe(400);
    // A variant that isn't this provider's is ignored, not looked up.
    expect(
      (await post("/auth/key/remove", { provider: "deepseek", variant: "glm" })).json.removed,
    ).toBe(false);
    expect(Object.keys(await onDisk())).toEqual(["refused:glm"]);
  });
});

it("delivers a desktop ChatGPT callback only to its own sign-in and only once", async () => {
  const signIn = createSignIn("openai");
  ctx.signIn = signIn;
  const callback = signInCallbacks(signIn, () => true, vi.fn());
  callback.onOpenUrl("https://auth.openai.com/api/accounts/authorize?state=current");
  const waiting = callback.onPromptCode("Paste");
  const deliver = async (state: string, browserState = state) => {
    const code = `http://127.0.0.1:1455/auth/callback?code=test&state=${state}`;
    return (
      await fetch(`${base}/auth/oauth/code`, {
        method: "POST",
        body: JSON.stringify({ code, browserState }),
      })
    ).status;
  };
  expect(await deliver("old")).toBe(409);
  expect(await deliver("old", "current")).toBe(409);
  expect(await deliver("current")).toBe(200);
  expect(await waiting).toContain("code=test&state=current");
  expect(await deliver("current")).toBe(409);
});

describe("Anthropic", () => {
  const token = (kind: string, name = "synthetic"): string => ["sk", "ant", kind, name].join("-");
  const signIn = { accessToken: token("oat01"), refreshToken: token("ort01"), expiresAt: 1 };
  const post = async (route: string, body: Record<string, unknown>) => {
    const res = await fetch(`${base}${route}`, { method: "POST", body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };

  it("has no sign-in to start", async () => {
    expect(await post("/auth/oauth/start", { provider: "anthropic" })).toEqual({
      status: 400,
      json: { error: "provider does not support OAuth" },
    });
    expect(ctx.signIn).toBeFalsy();
  });

  it("saves a key beside an old sign-in and never writes over it", async () => {
    await fs.writeFile(authFile, JSON.stringify({ anthropic: signIn }));
    const res = await saveKey({ provider: "anthropic", key: ` ${token("api03")} ` });
    expect(res.json).toEqual({ ok: true, checked: true });
    expect(await onDisk()).toEqual({
      anthropic: signIn,
      "anthropic-api": expect.objectContaining({ accessToken: token("api03"), refreshToken: "" }),
    });
  });

  it("refuses sign-in tokens and admin keys itself, without asking anyone", async () => {
    checkApiKey.mockImplementation(realCheck as never);
    const network = blockNetwork();
    try {
      for (const pasted of [
        token("oat01"),
        `Bearer ${token("oat01")}`,
        token("sid01"),
        JSON.stringify({ claudeAiOauth: { accessToken: token("oat01") } }),
        token("admin01"),
      ]) {
        const res = await saveKey({ provider: "anthropic", key: pasted });
        expect(res.status).toBe(422);
        expect(JSON.stringify(res.json)).toMatch(/Claude Console/);
        expect(JSON.stringify(res.json)).not.toContain("synthetic");
      }
      expect(await onDisk()).toEqual({});
      expect(network.attempts).toEqual([]);
    } finally {
      network.restore();
      checkApiKey.mockImplementation(async () => verdict);
    }
  });

  it("disconnects keys and the old sign-in separately, each only when asked", async () => {
    const other = { accessToken: "other", refreshToken: "", expiresAt: 1 };
    await fs.writeFile(authFile, JSON.stringify({ anthropic: signIn, deepseek: other }));
    await saveKey({ provider: "anthropic", key: token("api03") });

    await post("/auth/logout", { provider: "anthropic" });
    expect(await onDisk()).toEqual({ anthropic: signIn, deepseek: other });
    expect(await auth.hasProviderAuth("anthropic")).toBe(false);

    await post("/auth/logout", { provider: "anthropic", method: "oauth" });
    expect(await onDisk()).toEqual({ deepseek: other });
  });
});
