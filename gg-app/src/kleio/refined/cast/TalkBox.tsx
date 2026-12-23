// The message box of a specialist's chat: attach, write or dictate, then Send or Stop.

import { ArrowUpIcon, PaperclipIcon, PlusIcon, SquareIcon } from "@phosphor-icons/react";
import { openProjectPath } from "../../../agent";
import { AttachmentBar } from "../../../AttachmentBar";
import { DictateButton, DictationStatus } from "../../../DictateButton";
import { isPhone, supportsDictation } from "../../../platform";
import type { useAttachments } from "../../../useAttachments";
import type { UseDictation } from "../../../useDictation";

export function TalkBox({
  label,
  inputRef,
  draft,
  onDraft,
  files,
  dictation,
  ready,
  running,
  canSend,
  model,
  onSend,
  onStop,
}: {
  label: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  draft: string;
  onDraft: (text: string) => void;
  files: ReturnType<typeof useAttachments>;
  dictation: UseDictation;
  /** The conversation is open. */
  ready: boolean;
  running: boolean;
  canSend: boolean;
  /** Which model it thinks with, beside the microphone. */
  model?: React.ReactNode;
  onSend: () => void;
  onStop: () => void;
}): React.ReactElement {
  const { attachments, removeAttachment, addFiles, fileInputRef } = files;
  const phone = isPhone();
  const showDictation = supportsDictation();
  const written = Boolean(draft.trim()) || attachments.length > 0;
  // Something written while it works can still be sent; with nothing written, the button stops it.
  const stops = running && !written;
  return (
    <div
      className={`rf-talk-box${running ? " is-busy" : ""}${written || running ? "" : " is-empty"}`}
    >
      {attachments.length > 0 && (
        <div className="rf-talk-files">
          <AttachmentBar
            attachments={attachments}
            onRemove={removeAttachment}
            onOpenImage={(url) => void openProjectPath(url)}
          />
        </div>
      )}
      <textarea
        ref={inputRef}
        rows={1}
        value={draft}
        placeholder={phone ? `Ask ${label}` : `Ask ${label}, or change how it works`}
        aria-label={`Message ${label}`}
        disabled={!ready}
        onChange={(e) => onDraft(e.target.value)}
        onPaste={(e) => {
          if (e.clipboardData.files.length === 0) return;
          e.preventDefault();
          void addFiles(e.clipboardData.files);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSend();
          }
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        aria-label="Files to attach"
        onChange={(e) => {
          if (e.target.files) void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className="rf-icon-btn rf-talk-attach"
        title="Attach"
        aria-label="Attach"
        disabled={!ready}
        onClick={() => fileInputRef.current?.click()}
      >
        {phone ? (
          <PlusIcon size={20} aria-hidden="true" />
        ) : (
          <PaperclipIcon size={18} aria-hidden="true" />
        )}
      </button>
      <div className="rf-talk-end">
        {model}
        {showDictation && <DictateButton dictation={dictation} disabled={!ready} />}
        <button
          type={stops ? "button" : "submit"}
          className="rf-talk-send"
          title={stops ? "Stop" : "Send"}
          aria-label={stops ? "Stop" : "Send"}
          disabled={!stops && !canSend}
          onClick={stops ? onStop : undefined}
        >
          {stops ? (
            <SquareIcon size={13} weight="fill" aria-hidden="true" />
          ) : (
            <ArrowUpIcon size={18} aria-hidden="true" />
          )}
        </button>
      </div>
      {showDictation && <DictationStatus dictation={dictation} />}
    </div>
  );
}
