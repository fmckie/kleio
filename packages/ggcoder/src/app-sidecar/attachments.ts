import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PROVIDER_IMAGE_BYTE_BUDGET } from "@kleio/ai";
import { shrinkToFit, validateVisionImage } from "../utils/image.js";

// ── Chat attachments (images / videos / files dropped into the input) ──────
// The webview sends base64 payloads; we persist each under .gg/uploads/ so the
// agent's tools can open files, then hand media to the model as native blocks.
export interface AppAttachment {
  kind: "image" | "video" | "file";
  name: string;
  mediaType: string;
  /** base64 (no data: prefix). */
  data: string;
}

interface PreparedAttachment extends AppAttachment {
  path?: string;
}

export async function prepareAttachmentData(
  attachments: AppAttachment[],
): Promise<AppAttachment[]> {
  const out: AppAttachment[] = [];
  for (const { kind, name, mediaType, data } of attachments) {
    const item = { kind, name, mediaType, data };
    if (kind === "image") {
      try {
        const resized = await shrinkToFit(Buffer.from(data, "base64"), mediaType);
        const validatedType = await validateVisionImage(resized.buffer);
        if (validatedType) {
          item.mediaType = validatedType;
          item.data = resized.buffer.toString("base64");
        } else item.kind = "file";
      } catch {
        item.kind = "file";
      }
    }
    out.push(item);
  }

  const images = out.filter((a) => a.kind === "image");
  let remaining = PROVIDER_IMAGE_BYTE_BUDGET;
  if (images.reduce((sum, a) => sum + a.data.length, 0) <= remaining) return out;
  // Give small images their original size, then share the remaining base64 budget equally.
  images.sort((a, b) => a.data.length - b.data.length);
  for (const [i, image] of images.entries()) {
    const maxBytes = Math.floor(remaining / (images.length - i) / 4) * 3;
    if (Buffer.byteLength(image.data, "base64") > maxBytes) {
      const resized = await shrinkToFit(
        Buffer.from(image.data, "base64"),
        image.mediaType,
        maxBytes,
      );
      if (resized.buffer.length > maxBytes) throw new RangeError("Too many images for one message");
      image.mediaType = resized.mediaType;
      image.data = resized.buffer.toString("base64");
    }
    remaining -= image.data.length;
  }
  return out;
}

export async function prepareAttachments(
  cwd: string,
  attachments: AppAttachment[],
  previews?: AppAttachment[],
): Promise<PreparedAttachment[]> {
  const out: PreparedAttachment[] = previews ?? (await prepareAttachmentData(attachments));
  const dir = path.join(cwd, ".gg", "uploads");
  await fs.mkdir(dir, { recursive: true }).catch(() => {});
  for (const [i, a] of attachments.entries()) {
    const safe = a.name.replace(/[^\w.-]+/g, "_").slice(-80) || "file";
    const filePath = path.join(dir, `${randomUUID()}-${safe}`);
    try {
      await fs.writeFile(filePath, Buffer.from(a.data, "base64"), { flag: "wx" });
      out[i]!.path = filePath;
    } catch {
      // The model can still use native media if the workspace isn't writable.
    }
  }
  return out;
}
