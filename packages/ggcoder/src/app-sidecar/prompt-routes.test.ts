import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { PROVIDER_IMAGE_BYTE_BUDGET } from "@kleio/ai";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_HTTP_BODY_BYTES } from "../utils/http-body.js";
import { validateVisionImage } from "../utils/image.js";
import { type AppAttachment, prepareAttachmentData } from "./attachments.js";
import { handlePromptRoutes } from "./prompt-routes.js";
import type { SessionRouteContext } from "./route-context.js";

let cwd: string;
beforeEach(async () => {
  cwd = await fs.mkdtemp(path.join(os.tmpdir(), "kleio-prompt-"));
});
afterEach(async () => {
  await fs.rm(cwd, { recursive: true, force: true });
});

type Saved = AppAttachment & { path: string };

function post(
  body: unknown,
  queueMessage: (text: string, files: Saved[]) => number,
): Promise<number> {
  const ctx = {
    cwd,
    running: true,
    runLifecycle: { running: false },
    startGoalFromMessage: async () => {},
    asks: { cancelAll: vi.fn() },
    session: { queueMessage, listQueuedMessages: () => [] },
    broadcast: vi.fn(),
  } as unknown as SessionRouteContext;
  const req = Readable.from([Buffer.from(JSON.stringify(body))]) as http.IncomingMessage;
  return new Promise((resolve) => {
    const res = { writeHead: resolve, end: vi.fn() } as unknown as http.ServerResponse;
    handlePromptRoutes(ctx, req, res, "/prompt", "POST");
  });
}

const image = { kind: "image", mediaType: "image/png", name: "photo.png" } as const;

describe("POST /prompt attachments", () => {
  it("fits the whole batch into the model budget and keeps every original", async () => {
    const queue = vi.fn((_text: string, _files: Saved[]) => 1);
    const original = await sharp(randomBytes(1024 * 1024 * 3), {
      raw: { width: 1024, height: 1024, channels: 3 },
    })
      .png()
      .toBuffer();
    const data = original.toString("base64");
    const attachments = Array(6).fill({ ...image, data });
    expect(data.length * attachments.length).toBeGreaterThan(PROVIDER_IMAGE_BYTE_BUDGET);
    expect(await post({ attachments }, queue)).toBe(202);
    expect(queue).toHaveBeenCalledOnce();
    const files = queue.mock.calls[0]![1];
    expect(new Set(files.map((file) => file.path)).size).toBe(6);
    expect(files.reduce((n, file) => n + file.data.length, 0)).toBeLessThanOrEqual(
      PROVIDER_IMAGE_BYTE_BUDGET,
    );
    for (const file of files) {
      expect(file.kind).toBe("image");
      expect(await validateVisionImage(Buffer.from(file.data, "base64"))).toBe(file.mediaType);
      expect((await fs.readFile(file.path)).equals(original)).toBe(true);
    }
  }, 15_000);

  it("takes 100 decimal MB of files, saves them whole and refuses one byte more", async () => {
    const queue = vi.fn((_text: string, _files: Saved[]) => 1);
    const file = { ...image, kind: "file", name: "scan.pdf", mediaType: "application/pdf" };
    // 100,000,000 bytes exactly: base64 of 3n + 1 bytes ends in "==".
    const full = { ...file, data: "A".repeat(133_333_334) + "==" };
    expect(await post({ attachments: [full, { ...file, data: "AA==" }] }, queue)).toBe(413);
    expect(queue).not.toHaveBeenCalled();
    expect(await fs.readdir(cwd)).toEqual([]);

    expect(await post({ text: "Read this", attachments: [full] }, queue)).toBe(202);
    const [saved] = queue.mock.calls[0]![1];
    expect(saved!.kind).toBe("file");
    expect((await fs.stat(saved!.path)).size).toBe(100_000_000);
  }, 30_000);

  it("keeps the ordinary cap on a message's words", async () => {
    const queue = vi.fn(() => 1);
    expect(await post({ text: "A".repeat(MAX_HTTP_BODY_BYTES) }, queue)).toBe(413);
    expect(queue).not.toHaveBeenCalled();
  });

  it("saves an image it can't decode as a file", async () => {
    const queue = vi.fn((_text: string, _files: Saved[]) => 1);
    const data = "A".repeat(12_000_000);
    expect(await post({ attachments: [{ ...image, data }] }, queue)).toBe(202);
    const [saved] = queue.mock.calls[0]![1];
    expect(saved!.kind).toBe("file");
    expect((await fs.stat(saved!.path)).size).toBe(9_000_000);
  });

  it("transcodes even small HEIF containers to a native vision block", async () => {
    const data = (
      await sharp({ create: { width: 32, height: 32, channels: 3, background: "red" } })
        .heif({ compression: "av1" })
        .toBuffer()
    ).toString("base64");
    const [photo] = await prepareAttachmentData([
      { ...image, name: "photo.heif", mediaType: "image/heif", data },
    ]);
    expect(photo).toMatchObject({ kind: "image", mediaType: "image/jpeg" });
    expect(await validateVisionImage(Buffer.from(photo!.data, "base64"))).toBe("image/jpeg");
  });
});
