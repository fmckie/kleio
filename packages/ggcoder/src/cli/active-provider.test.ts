import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthStorage } from "../core/auth-storage.js";
import { getDefaultModel } from "../core/model-registry.js";
import { resolveActiveProvider } from "./active-provider.js";

const CLAUDE = "claude-opus-5-6";
const entry = (accessToken: string) => ({
  accessToken,
  refreshToken: "",
  expiresAt: 4_000_000_000_000,
});
const deepseek = entry("synthetic");
const signIn = entry(["sk", "ant", "oat01", "synthetic"].join("-"));

let dir: string;
let warned: string[];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "active-provider-"));
  warned = [];
  vi.spyOn(console, "warn").mockImplementation((line: string) => void warned.push(line));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});
async function storage(data: Record<string, unknown>): Promise<AuthStorage> {
  const file = path.join(dir, "auth.json");
  await fs.writeFile(file, JSON.stringify(data));
  const auth = new AuthStorage(file);
  await auth.load();
  return auth;
}

describe("starting without a person watching", () => {
  it.each([
    ["an old sign-in is left", { anthropic: signIn, deepseek }, undefined],
    ["a refused key is left", { "refused:anthropic-api": entry("k"), deepseek }, undefined],
    ["the key was removed", { deepseek }, CLAUDE],
    ["the key was removed and the model retired", { deepseek }, "claude-fable-5"],
  ])("stops instead of using another provider when %s", async (_when, data, model) => {
    await expect(resolveActiveProvider(await storage(data), "anthropic", model)).rejects.toThrow(
      "Claude needs an Anthropic API key",
    );
  });

  it("stops when Claude was asked for by name", async () => {
    await expect(
      resolveActiveProvider(await storage({ deepseek }), "anthropic", undefined, {
        claudePicked: true,
      }),
    ).rejects.toThrow("Claude needs an Anthropic API key");
  });

  it("doesn't ask for a Claude key when the model named is someone else's", async () => {
    // `serve --model deepseek-v4-pro` with no provider given or saved.
    expect(
      await resolveActiveProvider(await storage({ deepseek }), "anthropic", "deepseek-v4-pro"),
    ).toMatchObject({ provider: "deepseek" });
  });

  it("uses what is connected when Claude was never picked", async () => {
    expect(
      await resolveActiveProvider(await storage({ deepseek }), "anthropic", undefined),
    ).toMatchObject({ provider: "deepseek", model: getDefaultModel("deepseek").id });
  });
});

describe("starting in the terminal", () => {
  it("says so when it uses another provider in Claude's place", async () => {
    const auth = await storage({ anthropic: signIn, deepseek });
    const started = await resolveActiveProvider(auth, "anthropic", CLAUDE, { attended: true });
    expect(started.provider).toBe("deepseek");
    expect(warned.join()).toMatch(/no longer uses Claude sign-ins.*Anthropic API key.*DeepSeek/s);
  });

  it("says nothing to someone who never picked Claude", async () => {
    const started = await resolveActiveProvider(await storage({ deepseek }), "anthropic", CLAUDE, {
      attended: true,
      claudePicked: false,
    });
    expect(started.provider).toBe("deepseek");
    expect(warned).toEqual([]);
  });
});
