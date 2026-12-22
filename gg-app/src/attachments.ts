import type { Attachment } from "./agent";

/** A staged attachment in the input, with a local preview URL for images. */
export interface PendingAttachment extends Attachment {
  id: number;
  /** Object/data URL for inline image preview (images only). */
  previewUrl?: string;
}

let seq = 0;
const nextId = (): number => ++seq;

function kindForType(mime: string): Attachment["kind"] {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  return "file";
}

/** Read a browser File/Blob (clipboard paste, <input type=file>) into a pending
 *  attachment with base64 data and an image preview URL. */
export function fileToPending(file: File): Promise<PendingAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      // data:<mime>;base64,<data> — strip the prefix for the raw payload.
      const comma = result.indexOf(",");
      const data = comma >= 0 ? result.slice(comma + 1) : result;
      const photo = /\.(heic|heif)$/i.exec(file.name)?.[1]?.toLowerCase();
      const mediaType =
        photo && (!file.type || file.type === "application/octet-stream")
          ? `image/${photo}`
          : file.type || "application/octet-stream";
      const kind = kindForType(mediaType);
      resolve({
        id: nextId(),
        kind,
        name: file.name || `pasted.${mediaType.split("/")[1] ?? "bin"}`,
        mediaType,
        data,
        previewUrl: kind === "image" ? `data:${mediaType};base64,${data}` : undefined,
      });
    };
    reader.readAsDataURL(file);
  });
}

// Decimal file bytes, before base64. Only images can use the larger message budget.
const MAX_ATTACHMENT_BYTES = 100_000_000;
const MAX_NON_IMAGE_BYTES = 6_000_000;

/** Size of the file behind an attachment's base64 `data`. */
function attachmentBytes(a: Attachment): number {
  const padding = a.data.endsWith("==") ? 2 : a.data.endsWith("=") ? 1 : 0;
  return Math.floor((a.data.length * 3) / 4) - padding;
}

/** Why these attachments can't go in one message, or null when they fit. The
 *  composer checks before sending, since an oversized message never arrives. */
export function oversizedAttachmentsMessage(attachments: readonly Attachment[]): string | null {
  const files = attachments.filter((a) => a.kind !== "image");
  const fileBytes = files.reduce((sum, a) => sum + attachmentBytes(a), 0);
  const filesTooLarge = fileBytes > MAX_NON_IMAGE_BYTES;
  const over = filesTooLarge ? files : attachments;
  const total = filesTooLarge
    ? fileBytes
    : attachments.reduce((sum, a) => sum + attachmentBytes(a), 0);
  const limit = filesTooLarge ? MAX_NON_IMAGE_BYTES : MAX_ATTACHMENT_BYTES;
  if (total <= limit) return null;
  const sizes =
    `(${(total / 1_000_000).toFixed(1)} MB; ` +
    `a message can carry up to ${limit / 1_000_000} MB${over.length < attachments.length ? " of non-image files" : ""})`;
  const [only] = over;
  return over.length === 1 && only
    ? `${only.name} is too large to send ${sizes}. ` +
        "Remove it and mention the file's path in your message instead."
    : `These attachments are too large to send together ${sizes}. ` +
        "Remove some and mention their file paths in your message instead.";
}

/** Strip the preview/id fields before sending over IPC. */
export function toWire(a: PendingAttachment): Attachment {
  return { kind: a.kind, name: a.name, mediaType: a.mediaType, data: a.data };
}

/** Stage an already-decoded Attachment (e.g. base64 read natively from a
 *  dropped file's path, which has no browser File object) as a pending
 *  attachment — same shape `fileToPending` builds from a File, so a native
 *  drop attaches identically to a paste/picker file. */
export function attachmentToPending(a: Attachment): PendingAttachment {
  return {
    ...a,
    id: nextId(),
    previewUrl: a.kind === "image" ? `data:${a.mediaType};base64,${a.data}` : undefined,
  };
}
