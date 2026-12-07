import { stripVTControlCharacters } from "node:util";
import { ProviderError } from "@kleio/ai";
import { describe, expect, it } from "vitest";
import { formatUserError } from "./error-handler.js";

const words = (err: unknown): string => stripVTControlCharacters(formatUserError(err));

describe("formatUserError names the provider that refused", () => {
  it.each([
    ["xai", "xAI"],
    ["deepseek", "DeepSeek"],
    ["openrouter", "OpenRouter"],
    ["huggingface", "Hugging Face"],
    ["xiaomi", "Xiaomi"],
    ["minimax", "MiniMax"],
    ["sakana", "Sakana"],
    ["gemini", "Gemini"],
  ])("%s", (provider, name) => {
    expect(words(new ProviderError(provider, "Forbidden", { statusCode: 403 }))).toBe(
      `${name} refused this request (403). Check your account's access, or use another provider.`,
    );
    expect(words(new ProviderError(provider, "Unauthorized", { statusCode: 401 }))).toMatch(
      new RegExp(`^${name} refused your sign-in or key\\. Run ".+ login" to re-authenticate\\.$`),
    );
    expect(words(new ProviderError(provider, "slow down", { statusCode: 429 }))).toBe(
      `Rate limited by ${name}. Wait a moment and try again.`,
    );
  });

  it("keeps its own words where no provider is known", () => {
    expect(words(Object.assign(new Error("Unauthorized"), { statusCode: 401 }))).toMatch(
      /^Session expired or invalid\./,
    );
  });
});
