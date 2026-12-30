import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anthropicCredentialKind } from "@kleio/ai";
import fixture from "./__fixtures__/anthropic-credentials.json" with { type: "json" };
import {
  ANTHROPIC_API_KEY,
  AuthStorage,
  NotLoggedInError,
  readStoredBaseUrlSync,
} from "./auth-storage.js";
import { checkApiKey } from "./key-check.js";
import { getAuthStorageKeys } from "./model-registry.js";
import { blockNetwork, type NetworkBlock } from "./test-support/block-network.js";
import type { OAuthCredentials } from "./oauth/types.js";

const KEY = "sk-ant-api03-synthetic";
const SIGN_IN: OAuthCredentials = {
  accessToken: "sk-ant-oat01-synthetic",
  refreshToken: "sk-ant-ort01-synthetic",
  expiresAt: 1,
};
const storageKeys = getAuthStorageKeys("anthropic", "claude-opus-5-6");
const apiKey = (accessToken = KEY): OAuthCredentials => ({
  accessToken,
  refreshToken: "",
  expiresAt: 4_000_000_000_000,
});

let dir: string;
let file: string;
let network: NetworkBlock;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "kleio-anthropic-credentials-"));
  file = path.join(dir, "auth.json");
  network = blockNetwork();
});
afterEach(async () => {
  network.restore();
  // Nothing in this file may reach a provider, whatever it asserts.
  expect(network.attempts).toEqual([]);
  await fs.rm(dir, { recursive: true, force: true });
});

async function storageWith(data: unknown): Promise<AuthStorage> {
  await fs.writeFile(file, JSON.stringify(data));
  return new AuthStorage(file);
}
async function onDisk(): Promise<Record<string, OAuthCredentials>> {
  return JSON.parse(await fs.readFile(file, "utf-8")) as Record<string, OAuthCredentials>;
}

it("the network block stops a real request before it leaves", async () => {
  await expect(fetch("https://api.anthropic.com/v1/models")).rejects.toThrow();
  expect(network.attempts.splice(0)).toEqual(["api.anthropic.com"]);
});

// Rust reads the same fixture (gg-app/src-tauri/src/auth.rs), so the two can't drift.
describe("the credentials shared with the desktop app's own code", () => {
  it.each(fixture.keys)("reads $text as $kind", ({ text, kind }) => {
    expect(anthropicCredentialKind(text)).toBe(kind);
  });

  it.each(fixture.files)("$name", async (row) => {
    const storage = await storageWith(row.file);
    expect(await storage.hasProviderAuth("anthropic")).toBe(row.connected);
    expect(await storage.hasRetiredSignIn()).toBe(row.signInRetired);
    expect((await storage.pickStorageKey(storageKeys)) !== undefined).toBe(row.connected);
    expect(storage.getModelAccess().storageKeys.some((k) => k.startsWith("anthropic"))).toBe(
      row.connected,
    );
    for (const options of [{}, { storageKeys }, { storageKeys, forceRefresh: true }]) {
      const resolved = storage.resolveCredentials("anthropic", options);
      if (row.connected) expect((await resolved).accessToken).toBe(row.uses);
      else await expect(resolved).rejects.toBeInstanceOf(NotLoggedInError);
    }
    // Asking changed nothing.
    expect(await onDisk()).toEqual(row.file);

    await storage.clearCredentials("anthropic");
    expect(await onDisk()).toEqual(row.afterDisconnect);

    await fs.writeFile(file, JSON.stringify(row.file));
    await storage.removeRetiredSignIn();
    expect(await onDisk()).toEqual(row.afterRemovingSignIn);
  });
});

describe("an old Claude sign-in on file", () => {
  it("is never handed out by any reader", async () => {
    const storage = await storageWith({ anthropic: { ...SIGN_IN, baseUrl: "https://old.test" } });
    expect(await storage.hasCredentials("anthropic")).toBe(false);
    expect(await storage.getCredentials("anthropic")).toBeUndefined();
    expect(await storage.listProviders()).toEqual([]);
    expect(storage.getStoredBaseUrl("anthropic")).toBeUndefined();
    expect(readStoredBaseUrlSync(file, "anthropic")).toBeUndefined();
    await expect(storage.resolveToken("anthropic")).rejects.toBeInstanceOf(NotLoggedInError);
  });

  it("says what to do now, without the token", async () => {
    const storage = await storageWith({ anthropic: SIGN_IN });
    const error = await storage.resolveCredentials("anthropic").catch((e: unknown) => e);
    const words = (error as Error).message;
    expect(words).toMatch(/no longer uses Claude sign-ins/);
    expect(words).toMatch(/needs an Anthropic API key, billed separately/);
    expect(words).toMatch(/another provider/);
    expect(words).not.toContain("sk-ant-");
  });

  it("isn't set aside, marked or overwritten", async () => {
    const storage = await storageWith({ anthropic: SIGN_IN });
    expect(await storage.setAsideRejectedApiKey("anthropic", { status: 401 })).toBe(false);
    await storage.setCredentials("anthropic", apiKey());
    expect(await onDisk()).toEqual({ anthropic: SIGN_IN, [ANTHROPIC_API_KEY]: apiKey() });
  });

  it("stays out of use when the key beside it is refused, replaced or removed", async () => {
    const storage = await storageWith({ anthropic: SIGN_IN, [ANTHROPIC_API_KEY]: apiKey() });
    expect(await storage.isStaticApiKey("anthropic", storageKeys)).toBe(true);
    await storage.setAsideRejectedApiKey(ANTHROPIC_API_KEY, { status: 401, rejectedToken: KEY });
    await expect(storage.resolveCredentials("anthropic", { storageKeys })).rejects.toThrow();
    expect(await storage.refusedKey(ANTHROPIC_API_KEY)).toMatchObject({ checkable: true });

    await storage.setCredentials(ANTHROPIC_API_KEY, apiKey("sk-ant-api03-newer"));
    expect((await storage.resolveCredentials("anthropic")).accessToken).toBe("sk-ant-api03-newer");

    await storage.clearCredentials(ANTHROPIC_API_KEY);
    await expect(storage.resolveCredentials("anthropic")).rejects.toThrow();
    expect(await onDisk()).toEqual({ anthropic: SIGN_IN });
  });
});

describe("an Anthropic API key", () => {
  it("never shows up in the error for a damaged credentials file", async () => {
    const quoted = "visible-part";
    await fs.writeFile(file, `{"anthropic-api":{"accessToken":"${quoted}"${quoted}}}`);
    const storage = new AuthStorage(file);
    const error = await storage.resolveCredentials("anthropic").catch((e: unknown) => e);
    expect(String(error)).toContain("not valid JSON");
    expect(String(error)).not.toContain("visible");
  });

  it.each(["sk-ant-oat01-synthetic", "sk-ant-ort01-synthetic", "sk-ant-admin01-synthetic"])(
    "is refused at save when it is really %s",
    async (token) => {
      const storage = await storageWith({});
      for (const slot of [ANTHROPIC_API_KEY, "anthropic"]) {
        const error = await storage.setCredentials(slot, apiKey(token)).catch((e: unknown) => e);
        expect((error as Error).message).toMatch(/Claude Console/);
        expect((error as Error).message).not.toContain(token);
      }
      const check = await checkApiKey("anthropic", token, ANTHROPIC_API_KEY);
      expect(check.verdict).toBe("refused");
      expect(check.problem).toMatch(/Claude Console/);
      expect(await onDisk()).toEqual({});
    },
  );

  it("survives a restart and reaches every open window", async () => {
    const open = await storageWith({});
    await expect(open.resolveCredentials("anthropic")).rejects.toThrow();
    await new AuthStorage(file).setCredentials(ANTHROPIC_API_KEY, apiKey());
    expect((await open.resolveCredentials("anthropic")).accessToken).toBe(KEY);
    // Disconnected in another window: this one must stop using it at once.
    await new AuthStorage(file).clearCredentials("anthropic");
    await expect(open.resolveCredentials("anthropic")).rejects.toThrow();
    expect(await open.hasProviderAuth("anthropic")).toBe(false);
  });

  it("in the old place is set aside like any other, and comes back checked", async () => {
    const storage = await storageWith({ anthropic: apiKey("sk-ant-api03-older") });
    expect(await storage.pickStorageKey(storageKeys)).toBe("anthropic");
    expect(await storage.setAsideRejectedApiKey("anthropic", { status: 401 })).toBe(true);
    expect(Object.keys(await onDisk())).toEqual(["refused:anthropic-api"]);
    const check = vi.fn(async () => ({ verdict: "accepted" as const }));
    expect(await storage.recheckRefusedKey(ANTHROPIC_API_KEY, { check })).toBe("accepted");
    expect((await storage.resolveCredentials("anthropic")).accessToken).toBe("sk-ant-api03-older");
  });

  it("isn't reported missing because one read of the file failed", async () => {
    const storage = await storageWith({ [ANTHROPIC_API_KEY]: apiKey("old") });
    await storage.resolveCredentials("anthropic");
    await fs.writeFile(file, JSON.stringify({ [ANTHROPIC_API_KEY]: apiKey("other") }));
    const read = vi.spyOn(fs, "readFile").mockRejectedValueOnce(new Error("EMFILE"));
    try {
      expect((await storage.resolveCredentials("anthropic")).accessToken).toBe("other");
    } finally {
      read.mockRestore();
    }
    // Still broken: not "no key", which would end a run that has one.
    await fs.writeFile(file, "{");
    await expect(storage.resolveCredentials("anthropic")).rejects.not.toBeInstanceOf(
      NotLoggedInError,
    );
  });

  it("made for a gateway is never sent to Anthropic to be checked again", async () => {
    const storage = await storageWith({
      anthropic: { ...apiKey("gateway-key"), baseUrl: "https://gateway.test" },
    });
    await storage.setAsideRejectedApiKey("anthropic", { status: 401 });
    const check = vi.fn(async () => ({ verdict: "accepted" as const }));
    expect(await storage.recheckRefusedKey(ANTHROPIC_API_KEY, { check })).toBe("no_check");
    expect(check).not.toHaveBeenCalled();
    for (const slot of ["anthropic", ANTHROPIC_API_KEY])
      expect((await storage.refusedKey(slot))?.checkable).toBe(false);
  });

  it("removed after a refusal doesn't let an older key take over", async () => {
    const storage = await storageWith({
      anthropic: apiKey("sk-ant-api03-older"),
      "refused:anthropic-api": { ...apiKey(), refusedAt: 1 },
    });
    expect(await storage.hasProviderAuth("anthropic")).toBe(false);
    expect(await storage.removeRefusedKey(ANTHROPIC_API_KEY)).toBe(true);
    expect(await onDisk()).toEqual({});
  });
});

it("knows when Claude stopped working here, as opposed to never being set up", async () => {
  const waits = async (data: unknown): Promise<boolean> =>
    (await storageWith(data)).awaitsAnthropicKey();
  expect(await waits({})).toBe(false);
  expect(await waits({ anthropic: { type: "other-app" } })).toBe(false);
  expect(await waits({ anthropic: SIGN_IN })).toBe(true);
  expect(await waits({ anthropic: SIGN_IN, [ANTHROPIC_API_KEY]: apiKey() })).toBe(false);
  expect(await waits({ [`refused:${ANTHROPIC_API_KEY}`]: apiKey() })).toBe(true);
});

it("signing out of everything leaves another app's record alone", async () => {
  const other = { type: "other-app" };
  const storage = await storageWith({ anthropic: other, [ANTHROPIC_API_KEY]: apiKey() });
  await storage.clearAll();
  expect(await onDisk()).toEqual({ anthropic: other });
});
