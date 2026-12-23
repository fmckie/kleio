import { useState } from "react";
import { FileTextIcon, FilmStripIcon, ImageBrokenIcon, XIcon } from "@phosphor-icons/react";
import type { PendingAttachment } from "./attachments";
import "./kleio/refined/work/popups.css";

/**
 * Staged attachment chips shown above the chat input. Images show a thumbnail;
 * videos/files show an icon + name. Each has a remove button.
 */
export function AttachmentBar({
  attachments,
  onRemove,
  onOpenImage,
}: {
  attachments: PendingAttachment[];
  onRemove: (id: number) => void;
  /** Open an image chip's preview (a data URL) in the default image viewer. */
  onOpenImage: (previewUrl: string) => void;
}): React.ReactElement | null {
  if (attachments.length === 0) return null;
  return (
    <div className="rf-attachments">
      {attachments.map((a) => (
        <div key={a.id} className="rf-attach" title={a.name}>
          {a.previewUrl ? (
            <button
              type="button"
              className="rf-attach-open"
              aria-label={`Open ${a.name}`}
              onClick={() => a.previewUrl && onOpenImage(a.previewUrl)}
            >
              <Preview src={a.previewUrl} />
            </button>
          ) : (
            <span className="rf-attach-icon">
              {a.kind === "video" ? <FilmStripIcon size={16} /> : <FileTextIcon size={16} />}
            </span>
          )}
          <span>{a.name}</span>
          <button
            className="rf-drop"
            aria-label={`Remove ${a.name}`}
            onClick={() => onRemove(a.id)}
          >
            <XIcon size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The picture, or a plain mark for one this webview can't draw. */
function Preview({ src }: { src: string }): React.ReactElement {
  const [broken, setBroken] = useState(false);
  return broken ? (
    <span className="rf-attach-icon">
      <ImageBrokenIcon size={16} aria-hidden="true" />
    </span>
  ) : (
    <img src={src} alt="" onError={() => setBroken(true)} />
  );
}
