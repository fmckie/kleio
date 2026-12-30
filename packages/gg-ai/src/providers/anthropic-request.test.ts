import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { formatChatError } from "../chat-error.js";
import type { ProviderError } from "../errors.js";
import { stream } from "../stream.js";
import { blockNetwork, type NetworkBlock } from "../test-support/block-network.js";
import type { StreamEvent, StreamOptions } from "../types.js";
import { prewarmAnthropicCache } from "./anthropic.js";

/** One request as it arrived over the socket, after every client layer had its say. */
interface Received {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
  closed: Promise<void>;
}

const KEY = "sk-ant-api03-synthetic";
const event = (e: Record<string, unknown>): string =>
  `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`;
const START = event({
  type: "message_start",
  message: { id: "m", role: "assistant", content: [], usage: { input_tokens: 7 } },
});
const TEXT = [
  event({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
  event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello " } }),
  event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "there" } }),
  event({ type: "content_block_stop", index: 0 }),
].join("");
const TOOL = [
  event({
    type: "content_block_start",
    index: 1,
    content_block: { type: "tool_use", id: "t1", name: "read", input: {} },
  }),
  event({
    type: "content_block_delta",
    index: 1,
    delta: { type: "input_json_delta", partial_json: '{"path":"a.ts"}' },
  }),
  event({ type: "content_block_stop", index: 1 }),
].join("");
const end = (reason: string): string =>
  event({ type: "message_delta", delta: { stop_reason: reason }, usage: { output_tokens: 3 } }) +
  event({ type: "message_stop" });

let network: NetworkBlock;
let server: http.Server;
let origin: string;
let received: Received[];
let reply: (res: http.ServerResponse) => void;

const sendEvents =
  (text: string) =>
  (res: http.ServerResponse): void => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(text);
  };

beforeEach(async () => {
  for (const name of ["API_KEY", "AUTH_TOKEN", "BASE_URL", "CUSTOM_HEADERS"])
    vi.stubEnv(`ANTHROPIC_${name}`, undefined);
  network = blockNetwork();
  received = [];
  reply = sendEvents(START + TEXT + end("end_turn"));
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    const closed = new Promise<void>((resolve) => res.on("close", resolve));
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as Received["body"];
      received.push({ path: req.url ?? "", headers: req.headers, body, closed });
      reply(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  network.restore();
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  expect(network.attempts).toEqual([]);
});

/**
 * Kleio's requests to api.anthropic.com, carried unchanged to the local server.
 * Direct requests get extra parameters a gateway doesn't, so both are checked.
 */
const direct: typeof fetch = (input, init) => {
  const url = new URL(String(input));
  expect(url.origin).toBe("https://api.anthropic.com");
  return fetch(origin + url.pathname + url.search, init);
};

const options = (extra: Partial<StreamOptions> = {}): StreamOptions => ({
  provider: "anthropic",
  model: "claude-opus-5-6",
  apiKey: KEY,
  messages: [
    { role: "system", content: "You are Kleio Coder." },
    { role: "user", content: "hi" },
  ],
  tools: [{ name: "read", description: "Read a file", parameters: z.object({ path: z.string() }) }],
  fetch: direct,
  ...extra,
});

/** Nothing of Claude Code's, anywhere in the request. */
function expectKleioRequest(request: Received): void {
  expect(request.headers["user-agent"]).toBe("KleioCoder/1.0");
  expect(request.headers["x-api-key"]).toBe(KEY);
  expect(request.headers).not.toHaveProperty("authorization");
  expect(request.headers).not.toHaveProperty("x-app");
  expect(request.headers["anthropic-version"]).toBeTruthy();
  const all = JSON.stringify([request.headers, request.body]);
  expect(all).not.toMatch(/claude[- ]code|claude-cli|oauth|official CLI/i);
}

describe("a Claude request as it leaves Kleio", () => {
  it.each<[string, Partial<StreamOptions>]>([
    ["to Anthropic", {}],
    ["to Anthropic, not streamed", { streaming: false }],
    ["to Anthropic, warming the cache", { prewarm: true, cacheRetention: "long" }],
    ["to Anthropic, with every optional feature", { compaction: true, clearToolUses: true }],
    ["through a gateway", { fetch: undefined, baseUrl: "gateway" }],
  ])("%s carries Kleio's name and one API key", async (_label, extra) => {
    if (extra.streaming === false || extra.prewarm) {
      reply = (res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "m",
            role: "assistant",
            content: [{ type: "text", text: "Hello there" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 7, output_tokens: 3 },
          }),
        );
      };
    }
    const response = await stream(
      options({ ...extra, ...(extra.baseUrl ? { baseUrl: origin } : {}) }),
    );
    expect(response.message.content).toEqual([{ type: "text", text: "Hello there" }]);
    expect(received).toHaveLength(1);
    expect(received[0]!.path).toMatch(/^\/v1\/messages/);
    expect(received[0]!.body.system).toEqual([
      expect.objectContaining({ type: "text", text: "You are Kleio Coder." }),
    ]);
    expectKleioRequest(received[0]!);
  });

  it("carries the same from the separate cache warm-up", async () => {
    await prewarmAnthropicCache({
      apiKey: KEY,
      model: "claude-opus-5-6",
      system: "You are Kleio Coder.",
      baseUrl: origin,
    });
    expect(received).toHaveLength(1);
    expectKleioRequest(received[0]!);
  });

  it("never picks up a Claude sign-in from the environment", async () => {
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "sk-ant-oat01-synthetic");
    vi.stubEnv("ANTHROPIC_CUSTOM_HEADERS", "Authorization: Bearer sk-ant-oat01-synthetic");
    await stream(options());
    expectKleioRequest(received[0]!);
  });

  it("uses ANTHROPIC_API_KEY when the caller passes no key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", KEY);
    await stream(options({ apiKey: undefined }));
    expectKleioRequest(received[0]!);
  });

  it("streams text and tool calls", async () => {
    reply = sendEvents(START + TEXT + TOOL + end("tool_use"));
    const events: StreamEvent[] = [];
    const result = stream(options());
    for await (const e of result) events.push(e);
    expect(events.filter((e) => e.type === "text_delta")).toHaveLength(2);
    const response = await result.response;
    expect(response.stopReason).toBe("tool_use");
    expect(response.usage).toMatchObject({ inputTokens: 7, outputTokens: 3 });
    expect(response.message.content).toContainEqual(
      expect.objectContaining({ type: "tool_call", name: "read", args: { path: "a.ts" } }),
    );
  });

  it("stops the request when the user stops it", async () => {
    reply = (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(START + TEXT);
    };
    const stop = new AbortController();
    const result = stream(options({ signal: stop.signal }));
    const ended = result.response.catch((e: unknown) => e);
    await expect(
      (async () => {
        for await (const e of result) if (e.type === "text_delta") stop.abort();
        throw await ended;
      })(),
    ).rejects.toMatchObject({ name: "AbortError" });
    await received[0]!.closed;
    expect(received).toHaveLength(1);
  });

  it("reports a refused key once, without trying anything else", async () => {
    reply = (res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "authentication_error", message: "invalid x-api-key" },
        }),
      );
    };
    const error = (await stream(options()).response.catch((e: unknown) => e)) as ProviderError;
    expect(error).toMatchObject({ provider: "anthropic", statusCode: 401 });
    expect(String(error)).not.toContain(KEY);
    expect(received).toHaveLength(1);
  });
});

describe("a credential Kleio may not use", () => {
  it.each([
    ["a Claude sign-in token", "sk-ant-oat01-synthetic"],
    ["a pasted header", "Bearer sk-ant-oat01-synthetic"],
    ["a refresh token", "sk-ant-ort01-synthetic"],
    ["an admin key", "sk-ant-admin01-synthetic"],
    ["nothing", undefined],
    ["a blank", "  "],
  ])("%s is refused before anything is sent", async (_label, apiKey) => {
    for (const extra of [{}, { fetch: undefined }, { fetch: undefined, baseUrl: origin }]) {
      const attempt = stream(options({ ...extra, apiKey }));
      const error = (await attempt.response.catch((e: unknown) => e)) as Error;
      expect(error.message).toMatch(/API key/);
      expect(error.message).not.toContain("synthetic");
      expect(formatChatError(error)).toMatchObject({
        reason: "auth",
        headline: "Claude needs an Anthropic API key",
      });
    }
    if (apiKey) await prewarmAnthropicCache({ apiKey, model: "claude-opus-5-6", system: "x" });
    expect(received).toEqual([]);
  });

  it("isn't taken from the environment either", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-oat01-synthetic");
    await expect(stream(options({ apiKey: undefined })).response).rejects.toThrow(/sign-in token/);
    expect(received).toEqual([]);
  });
});

it("MiniMax, which shares this code, still sends only its own key and no Kleio header", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", KEY);
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "sk-ant-oat01-synthetic");
  await stream(
    options({ provider: "minimax", model: "MiniMax-M4", apiKey: "mm-key", baseUrl: origin, fetch }),
  );
  expect(received[0]!.headers["x-api-key"]).toBe("mm-key");
  expect(received[0]!.headers["user-agent"]).toMatch(/^Anthropic\/JS/);
  expect(received[0]!.headers).not.toHaveProperty("authorization");
});
