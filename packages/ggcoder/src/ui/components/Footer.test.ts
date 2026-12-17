import { describe, expect, it } from "vitest";
import { getFooterContextPercent } from "./Footer.js";

describe("Footer route-aware context percentage", () => {
  it("uses the larger public window for API-key OpenAI routes", () => {
    expect(
      getFooterContextPercent("gpt-6.1-sol", 64_000, {
        provider: "openai",
      }),
    ).toBe(6);
  });

  it.each([
    ["gpt-6.1-sol", 13],
    ["gpt-6.2-sol", 13],
    ["gpt-6.1-terra", 13],
    ["gpt-6.3-astra", 24],
  ] as const)("uses the Codex product cap for OAuth %s", (model, percent) => {
    expect(
      getFooterContextPercent(model, 64_000, {
        provider: "openai",
        accountId: "acct_123",
      }),
    ).toBe(percent);
  });
});
