import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import React, { useEffect, useRef } from "react";
import { render } from "ink";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as AgentModule from "@kleio/agent";
import { ProviderError, type Message, type Provider } from "@kleio/ai";
import { AuthStorage } from "../../core/auth-storage.js";
import { setAsideRefusedAnthropicKey } from "../../core/auth/anthropic-key.js";
import { useAgentLoop } from "./useAgentLoop.js";

const agentLoop = vi.hoisted(() => vi.fn());
vi.mock("@kleio/agent", async () => ({
  ...(await vi.importActual<typeof AgentModule>("@kleio/agent")),
  agentLoop,
}));

function Harness(props: {
  provider: Provider;
  auth: AuthStorage;
  followUp?: string;
  onError: (error: unknown) => void;
}): React.ReactNode {
  const messages = useRef<Message[]>([]);
  const { run, queueMessage } = useAgentLoop(messages, {
    provider: props.provider,
    model: "test-model",
    tools: [],
    maxTokens: 100,
    resolveCredentials: async () => ({
      apiKey: (await props.auth.resolveCredentials(props.provider)).accessToken,
    }),
    onKeyRefused: (error, rejectedToken) =>
      setAsideRefusedAnthropicKey(props.auth, error, rejectedToken),
  });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (props.followUp) queueMessage(props.followUp);
    run("hi").then(() => props.onError(undefined), props.onError);
  });
  return null;
}

let dir: string;
let auth: AuthStorage;
const key = (accessToken: string) => ({
  accessToken,
  refreshToken: "",
  expiresAt: 4_000_000_000_000,
});
const failureOf = async (provider: Provider, followUp?: string): Promise<unknown> => {
  let app: ReturnType<typeof render> | undefined;
  try {
    return await new Promise((resolve) => {
      app = render(
        <Harness provider={provider} auth={auth} followUp={followUp} onError={resolve} />,
        { patchConsole: false },
      );
    });
  } finally {
    app?.unmount();
  }
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "refused-key-"));
  auth = new AuthStorage(path.join(dir, "auth.json"));
  agentLoop.mockReset();
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe("useAgentLoop when the provider answers 401", () => {
  it("sends a refused Anthropic key once, sets it aside and says whose it was", async () => {
    await auth.setCredentials("anthropic-api", key("refused-key"));
    agentLoop.mockImplementation(() => {
      throw new ProviderError("anthropic", "invalid x-api-key", { statusCode: 401 });
    });
    const error = await failureOf("anthropic");
    expect(error).toMatchObject({ statusCode: 401, keyRefused: true });
    expect(agentLoop).toHaveBeenCalledTimes(1);
    expect(await auth.hasProviderAuth("anthropic")).toBe(false);
    expect(await auth.refusedKey("anthropic-api")).toMatchObject({ status: 401 });
  });

  it("sets it aside when it is refused on a queued message too", async () => {
    await auth.setCredentials("anthropic-api", key("refused-key"));
    agentLoop
      .mockImplementationOnce(async function* () {
        yield* [];
      })
      .mockImplementationOnce(() => {
        throw new ProviderError("anthropic", "invalid x-api-key", { statusCode: 401 });
      });
    expect(await failureOf("anthropic", "and this")).toMatchObject({ keyRefused: true });
    expect(agentLoop).toHaveBeenCalledTimes(2);
    expect(await auth.hasProviderAuth("anthropic")).toBe(false);
  });

  it("leaves a key another window saved meanwhile in use", async () => {
    await auth.setCredentials("anthropic-api", key("old-key"));
    agentLoop.mockImplementation(async function* () {
      yield* [];
      await new AuthStorage(path.join(dir, "auth.json")).setCredentials(
        "anthropic-api",
        key("new-key"),
      );
      throw new ProviderError("anthropic", "invalid x-api-key", { statusCode: 401 });
    });
    const error = await failureOf("anthropic");
    expect(error).not.toHaveProperty("keyRefused", true);
    expect((await auth.resolveCredentials("anthropic")).accessToken).toBe("new-key");
  });

  it("still retries once for the other providers", async () => {
    await auth.setCredentials("glm", key("glm-key"));
    agentLoop.mockImplementation(() => {
      throw new ProviderError("glm", "expired", { statusCode: 401 });
    });
    expect(await failureOf("glm")).toMatchObject({ statusCode: 401 });
    expect(agentLoop).toHaveBeenCalledTimes(2);
    expect(await auth.hasProviderAuth("glm")).toBe(true);
  });
});
