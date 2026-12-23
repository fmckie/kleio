// A group's message box: write or dictate, then Send or Stop. A group takes words only,
// so unlike a specialist's (TalkBox.tsx) it has nothing to attach with.

import { ArrowUpIcon, SquareIcon } from "@phosphor-icons/react";
import { DictateButton, DictationStatus } from "../../../DictateButton";
import { isPhone } from "../../../platform";
import type { UseDictation } from "../../../useDictation";

export function RoomBox({
  label,
  inputRef,
  draft,
  onDraft,
  max,
  dictation,
  running,
  waiting,
  stopping,
  onSend,
  onStop,
}: {
  label: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  draft: string;
  onDraft: (text: string) => void;
  max: number;
  /** Null where this device can't dictate. */
  dictation: UseDictation | null;
  running: boolean;
  /** One of them has asked you something: not shown as busy, but it can be stopped. */
  waiting: boolean;
  stopping: boolean;
  onSend: () => void;
  onStop: () => void;
}): React.ReactElement {
  const written = Boolean(draft.trim());
  // Something written while they answer can still be sent; with nothing written, the button stops them.
  const stops = (running || waiting) && !written;
  return (
    <div
      className={`rf-talk-box rf-room-box${running ? " is-busy" : ""}${written || stops ? "" : " is-empty"}`}
    >
      <textarea
        ref={inputRef}
        rows={1}
        value={draft}
        maxLength={max}
        placeholder={isPhone() ? "Message the group" : `Ask ${label}`}
        aria-label={`Message ${label}`}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSend();
          }
        }}
      />
      <div className="rf-talk-end">
        {dictation && <DictateButton dictation={dictation} />}
        <button
          type={stops ? "button" : "submit"}
          className="rf-talk-send"
          title={stops ? "Stop" : "Send"}
          aria-label={stops ? "Stop" : "Send"}
          disabled={stops ? stopping : !written}
          onClick={stops ? onStop : undefined}
        >
          {stops ? (
            <SquareIcon size={13} weight="fill" aria-hidden="true" />
          ) : (
            <ArrowUpIcon size={18} aria-hidden="true" />
          )}
        </button>
      </div>
      {dictation && <DictationStatus dictation={dictation} />}
    </div>
  );
}
