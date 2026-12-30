import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as McpModule from "../core/mcp/index.js";
import type { TelegramMessage } from "../core/telegram.js";
import { blockNetwork, type NetworkBlock } from "../test-support/block-network.js";
import { useFakeHome } from "../test-support/fake-home.js";
import { startServeMode } from "./serve-mode.js";

const telegram = vi.hoisted(() => ({
  onText: undefined as ((msg: unknown) => Promise<void>) | undefined,
  sent: [] as string[],
}));
vi.mock("../core/telegram.js", () => ({
  TelegramBot: class {
    onText(handler: (msg: unknown) => Promise<void>): void {
      telegram.onText = handler;
    }
    onVoice(): void {}
    onAddedToGroup(): void {}
    onRemovedFromGroup(): void {}
    async send(_chat: number, text: string): Promise<void> {
      telegram.sent.push(text);
    }
    async start(): Promise<void> {}
    stop(): void {}
  },
}));
vi.mock("../core/telegram-config.js", () => ({ verifyBotToken: async () => ({ ok: true }) }));
vi.mock("../core/mcp/index.js", async () => ({
  ...(await vi.importActual<typeof McpModule>("../core/mcp/index.js")),
  MCPClientManager: vi.fn(function MCPClientManagerMock() {
    return { connectAll: vi.fn(async () => []), dispose: vi.fn(async () => {}) };
  }),
}));

let home: string;
let restoreHome: () => void;
let network: NetworkBlock;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "serve-mode-"));
  restoreHome = useFakeHome(home);
  network = blockNetwork();
  telegram.sent = [];
});
afterEach(async () => {
  network.restore();
  restoreHome();
  await fs.rm(home, { recursive: true, force: true });
});

it("answers a switch to Claude without a key in the chat, instead of stopping the bot", async () => {
  const stored = {
    deepseek: { accessToken: "synthetic", refreshToken: "", expiresAt: 4_000_000_000_000 },
  };
  await fs.mkdir(path.join(home, ".gg"), { recursive: true });
  await fs.writeFile(path.join(home, ".gg", "auth.json"), JSON.stringify(stored));
  const serve = await startServeMode({
    provider: "deepseek",
    model: "deepseek-v4-pro",
    cwd: home,
    version: "0",
    telegram: { botToken: "synthetic", userId: 1 },
    embedded: true,
  });
  const say = (text: string) => telegram.onText!({ chatId: 1, text } as TelegramMessage);
  try {
    await say("/m opus 5.6");
    expect(telegram.sent.at(-1)).toMatch(/^Couldn't switch model: .*Anthropic API key/s);
    await say("/m deepseek v4 pro");
    expect(telegram.sent.at(-1)).toMatch(/^Switched to/);
  } finally {
    await serve.stop();
  }
  expect(network.attempts).toEqual([]);
});
