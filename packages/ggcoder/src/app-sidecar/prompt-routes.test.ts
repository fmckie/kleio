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

describe("POST /prompt image budget", () => {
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

  it("rejects disguised files, including mixed batches, before saving or queueing", async () => {
    const queue = vi.fn(() => 1);
    const data = "A".repeat(MAX_HTTP_BODY_BYTES);
    expect(await post({ text: data }, queue)).toBe(413);
    expect(await post({ attachments: [{ ...image, kind: "file", data }] }, queue)).toBe(413);
    expect(await post({ attachments: [{ ...image, data }] }, queue)).toBe(413);
    expect(
      await post(
        {
          attachments: [
            { ...image, data: "A".repeat(8_000_000) },
            { ...image, kind: "file", data: "AA==" },
          ],
        },
        queue,
      ),
    ).toBe(413);
    expect(queue).not.toHaveBeenCalled();
    expect(await fs.readdir(cwd)).toEqual([]);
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
