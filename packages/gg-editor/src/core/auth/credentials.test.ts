import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthStorage } from "@kleio/coder/auth";
import type { VideoHost } from "../hosts/types.js";
import { createReviewEditTool } from "../../tools/review-edit.js";
import { runReview } from "../review.js";
import { liveCredential } from "./credentials.js";

vi.mock("../review.js", () => ({
  runReview: vi.fn(async () => ({ critique: "", flags: [], turns: 1, usage: {} })),
}));

const saved = (accessToken: string, baseUrl?: string) => ({
  accessToken,
  refreshToken: "",
  expiresAt: 4_000_000_000_000,
  ...(baseUrl ? { baseUrl } : {}),
});

let dir: string;
let auth: AuthStorage;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gg-editor-credentials-"));
  auth = new AuthStorage(path.join(dir, "auth.json"));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe("the credential the editor sends", () => {
  it("keeps a Claude gateway key with its gateway, and a Console key without one", async () => {
    await auth.setCredentials("anthropic", saved("gateway-key", "https://gateway.test"));
    expect(await liveCredential(auth, "anthropic")).toEqual({
      apiKey: "gateway-key",
      baseUrl: "https://gateway.test",
    });
    await auth.setCredentials("anthropic-api", saved("console-key"));
    // Present but undefined: the run must leave the gateway it started with.
    const live = await liveCredential(auth, "anthropic");
    expect(live).toMatchObject({ apiKey: "console-key" });
    expect("baseUrl" in live && live.baseUrl === undefined).toBe(true);
  });

  it("says nothing about the endpoint for the other providers", async () => {
    await auth.setCredentials("glm", saved("glm-key", "https://glm.test"));
    expect(await liveCredential(auth, "glm")).not.toHaveProperty("baseUrl");
  });

  it("is read again for each review, endpoint included", async () => {
    await auth.setCredentials("anthropic", saved("gateway-key", "https://gateway.test"));
    const tool = createReviewEditTool({} as VideoHost, dir, {
      provider: "anthropic",
      model: "m",
      apiKey: "startup-key",
      resolveCredential: () => liveCredential(auth, "anthropic"),
    });
    await tool.execute({ intent: "x" }, { signal: new AbortController().signal } as never);
    expect(vi.mocked(runReview).mock.calls[0]?.[0].config).toMatchObject({
      apiKey: "gateway-key",
      baseUrl: "https://gateway.test",
    });
  });
});
