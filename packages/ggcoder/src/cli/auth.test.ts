import { checkApiKey } from "@kleio/core";
import { describe, expect, it, vi } from "vitest";
import { blockNetwork } from "../test-support/block-network.js";
import { askAnthropicKey } from "../core/auth/anthropic-key.js";
import { describeStoredCredential } from "./auth.js";

const token = (kind: string): string => ["sk", "ant", kind, "synthetic"].join("-");

/** Answer the prompt with `pasted`, keeping everything shown before and after it. */
function terminal(pasted: string) {
  const shown: string[] = [];
  const add = (line: string): void => void shown.push(line);
  return {
    shown,
    print: add,
    ask: async (question: string) => {
      add(question);
      return pasted;
    },
  };
}

describe("adding an Anthropic key in the terminal", () => {
  it("says what it costs, and that the old sign-in is unused, before asking for it", async () => {
    const t = terminal(` ${token("api03")} `);
    const check = vi.fn(async () => ({ verdict: "accepted" as const }));
    const creds = await askAnthropicKey({ ...t, signInRetired: true, check });

    const asked = t.shown.findIndex((line) => line.startsWith("Paste your Anthropic API key"));
    const before = t.shown.slice(0, asked).join("\n");
    expect(before).toContain("Kleio no longer uses Claude sign-ins.");
    expect(before).toMatch(/bills this key per token.*separately from any Claude plan/);
    expect(before).toContain("https://platform.claude.com/");
    expect(check).toHaveBeenCalledWith("anthropic", token("api03"), "anthropic-api");
    expect(creds).toMatchObject({ accessToken: token("api03"), refreshToken: "" });
    expect(creds).not.toHaveProperty("unchecked");
  });

  it("marks a key it couldn't check", async () => {
    const t = terminal(token("api03"));
    const check = async () => ({ verdict: "unknown" as const });
    expect(await askAnthropicKey({ ...t, signInRetired: false, check })).toMatchObject({
      unchecked: true,
    });
  });

  it.each([
    ["a sign-in token", token("oat01"), /sign-in token.*Nothing saved/],
    ["an admin key", token("admin01"), /admin key.*Nothing saved/],
    ["nothing", "  ", /No API key provided/],
  ])("saves nothing for %s, and asks nobody about it", async (_what, pasted, words) => {
    const network = blockNetwork();
    try {
      const t = terminal(pasted);
      expect(
        await askAnthropicKey({ ...t, signInRetired: false, check: checkApiKey }),
      ).toBeUndefined();
      expect(t.shown.at(-1)).toMatch(words);
      expect(t.shown.join("\n")).not.toContain("synthetic");
      expect(network.attempts).toEqual([]);
    } finally {
      network.restore();
    }
  });
});

describe("what doctor says about a stored entry", () => {
  it("leaves another app's record alone", () => {
    expect(describeStoredCredential("anthropic", { type: "other-app" })).toEqual({
      ok: false,
      text: "anthropic: not a Kleio credential, left as it is",
    });
  });

  it("explains an old Claude sign-in without showing any of it", () => {
    const { ok, text } = describeStoredCredential("anthropic", {
      accessToken: token("oat01"),
      refreshToken: token("ort01"),
      expiresAt: 1,
    });
    expect(ok).toBe(false);
    expect(text).toMatch(/old Claude sign-in, not used\. Add an Anthropic API key/);
    expect(text).not.toMatch(/sk-ant|etic/);
  });

  it("never prints a whole key", () => {
    const entry = { accessToken: token("api03"), refreshToken: "", expiresAt: 4_000_000_000_000 };
    const { ok, text } = describeStoredCredential("anthropic-api", entry);
    expect(ok).toBe(true);
    expect(text).not.toContain(token("api03"));
  });

  it("never calls an API key expired: Kleio uses it whatever its date", () => {
    const entry = { accessToken: token("api03"), refreshToken: "", expiresAt: 1 };
    for (const name of ["anthropic", "anthropic-api"])
      expect(describeStoredCredential(name, entry)).toMatchObject({ ok: true });
    expect(describeStoredCredential("openai", entry)).toMatchObject({ ok: false });
  });
});
