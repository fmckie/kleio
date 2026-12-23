import { Suspense, type Dispatch, type SetStateAction, type RefObject, lazy } from "react";
import { theme } from "./theme";
import {
  cancelKen,
  type SlashCommand,
  type FileHit,
  type QueuedMessage,
  type WorkspaceMode,
  type PromptSegment,
  openImageDataUrl,
} from "./agent";
import { focusesComposerOnOpen } from "./composer-refocus";
import { returnSends } from "./phone-viewport";
import { SlashMenu } from "./SlashMenu";
import { QueuedBar } from "./QueuedBar";
import { ScheduleHint } from "./ScheduleHint";
import { FileMentionMenu } from "./FileMentionMenu";
import { ReferencedFiles } from "./ReferencedFiles";
import { ShimmerText } from "./ShimmerText";
import { type HelperTokenParts, type ComposerButtonAction } from "./helper-mention";
import {
  ArrowUpIcon,
  AtIcon,
  MagicWandIcon,
  PaperclipIcon,
  SquareIcon,
} from "@phosphor-icons/react";
import type { UseDictation } from "./useDictation";
import { AttachmentBar } from "./AttachmentBar";
import { EnhanceDissolve } from "./EnhanceDissolve";
import type { PendingAttachment } from "./attachments";
import { Popover } from "./kleio/refined/Popover";
import { CommandList, MentionList } from "./kleio/refined/work/bits";
import { ModelButton, ModelPicker } from "./kleio/refined/work/ModelPicker";
import { SessionStrip } from "./kleio/refined/work/Strip";
import { useTools, type ComposerTools } from "./kleio/refined/work/Tools";
import "./kleio/refined/work/work.css";

// Dictation in the Chat and Code composer: the recorder, the mic button and
// the status pill load on the iPhone and the Mac only (see DictationSession.tsx).
const DictationSession = lazy(() =>
  import("./DictationSession").then((m) => ({ default: m.DictationSession })),
);

const DictateButton = lazy(() =>
  import("./DictateButton").then((m) => ({ default: m.DictateButton })),
);

const DictationStatus = lazy(() =>
  import("./DictateButton").then((m) => ({ default: m.DictationStatus })),
);

export function Composer({
  isFileDragOver,
  scheduleInvalid,
  running,
  kenRunning,
  autopilotReviewing,
  scheduleDraft,
  input,
  caret,
  fillScheduleInterval,
  slashOpen,
  slashMatches,
  clampedSlashIndex,
  pickSlashCommand,
  setSlashIndex,
  mentionOpen,
  fileMatches,
  clampedFileIndex,
  mention,
  pickMentionFile,
  setFileIndex,
  attachments,
  removeAttachment,
  mentionedPaths,
  removeMentionChip,
  visibleQueuedMessages,
  handleCancelQueued,
  fileInputRef,
  addFiles,
  phoneComposer,
  workspaceMode,
  enhanceAnim,
  onEnhanceAnimDone,
  kenActive,
  kenInputParts,
  attachInput,
  displayPlaceholder,
  setInput,
  onKeystroke,
  setCaret,
  historyIndex,
  setHistoryIndex,
  enhancement,
  setEnhancement,
  updateMention,
  setMention,
  navigateHistory,
  submit,
  cancelling,
  requestCancel,
  showDictation,
  dictation,
  sendDisabled,
  attachmentsLoading,
  composerAction,
  enhanceHintVisible,
  dictating,
  enhancing,
  runEnhance,
  onDictated,
  setDictation,
  tools,
}: {
  isFileDragOver: boolean;
  scheduleInvalid: boolean;
  running: boolean;
  kenRunning: boolean;
  autopilotReviewing: boolean;
  scheduleDraft: boolean;
  input: string;
  caret: number;
  fillScheduleInterval: (preset: string) => void;
  slashOpen: boolean;
  slashMatches: SlashCommand[];
  clampedSlashIndex: number;
  pickSlashCommand: (cmd: SlashCommand) => void;
  setSlashIndex: Dispatch<SetStateAction<number>>;
  mentionOpen: boolean;
  fileMatches: FileHit[];
  clampedFileIndex: number;
  mention: { query: string; start: number } | null;
  pickMentionFile: (file: FileHit) => void;
  setFileIndex: Dispatch<SetStateAction<number>>;
  attachments: PendingAttachment[];
  removeAttachment: (id: number) => void;
  mentionedPaths: string[];
  removeMentionChip: (p: string) => void;
  visibleQueuedMessages: readonly QueuedMessage[];
  handleCancelQueued: (id: string) => void;
  fileInputRef: RefObject<HTMLInputElement | null>;
  addFiles: (files: FileList | File[]) => Promise<void>;
  phoneComposer: boolean;
  workspaceMode: WorkspaceMode;
  enhanceAnim: { oldText: string; newText: string | null } | null;
  onEnhanceAnimDone: () => void;
  kenActive: boolean;
  kenInputParts: HelperTokenParts | null;
  attachInput: (el: HTMLTextAreaElement | null) => void;
  displayPlaceholder: string;
  setInput: Dispatch<SetStateAction<string>>;
  /** A typed change to the draft (not a programmatic one): prewarms the prompt cache. */
  onKeystroke?: () => void;
  setCaret: Dispatch<SetStateAction<number>>;
  historyIndex: number | null;
  setHistoryIndex: Dispatch<SetStateAction<number | null>>;
  enhancement: { plain: string; segments: PromptSegment[] } | null;
  setEnhancement: Dispatch<SetStateAction<{ plain: string; segments: PromptSegment[] } | null>>;
  updateMention: (text: string, caret: number) => void;
  setMention: Dispatch<SetStateAction<{ query: string; start: number } | null>>;
  navigateHistory: (dir: -1 | 1, el: HTMLTextAreaElement) => boolean;
  submit: () => void;
  cancelling: boolean;
  requestCancel: () => void;
  showDictation: boolean;
  dictation: UseDictation | null;
  sendDisabled: boolean;
  attachmentsLoading: boolean;
  composerAction: ComposerButtonAction;
  enhanceHintVisible: boolean;
  dictating: boolean;
  enhancing: boolean;
  runEnhance: () => Promise<void>;
  onDictated: () => void;
  setDictation: Dispatch<SetStateAction<UseDictation | null>>;
  /** The model, this session's switches, and what can go into a message. */
  tools: ComposerTools;
}) {
  const clearerReady = enhanceHintVisible && !dictating && !enhancing;
  const attach = (): void => fileInputRef.current?.click();
  const phone = useTools(tools, {
    attach,
    clearer: { ready: clearerReady, run: () => void runEnhance() },
  });
  const { model, strip } = tools;

  const words = (
    <div className="rf-words">
      {enhanceAnim && (
        <EnhanceDissolve
          oldText={enhanceAnim.oldText}
          newText={enhanceAnim.newText}
          onDone={onEnhanceAnimDone}
        />
      )}
      {/* Helper token active: a textarea can't color just one token, so we
            mirror the input in an aligned overlay where the leading `@help`
            (or `@ken`) shimmers in Ken's color. The textarea text below is
            made transparent (caret stays visible) so only this styled copy
            shows. Metrics match the textarea 1:1 so wrapping/caret line up. */}
      {kenActive && kenInputParts && (
        <div className="ken-input-highlight" aria-hidden="true">
          {kenInputParts.lead}
          <ShimmerText base={theme.ken} bright="#ffffff">
            {kenInputParts.token}
          </ShimmerText>
          {kenInputParts.rest}
        </div>
      )}
      <textarea
        ref={attachInput}
        // AskBand's number keys still pick an option while this is empty.
        data-composer-input=""
        aria-label="Message Kleio"
        className={`rf-input${enhanceAnim ? " input-anim" : ""}${kenActive ? " input-ken" : ""}`}
        rows={1}
        // Lock the input while the dissolve→decode animation plays: the caret
        // is invisible, so typing would be silently discarded and Enter would
        // submit the un-enhanced draft mid-animation.
        readOnly={enhanceAnim !== null}
        value={input}
        placeholder={displayPlaceholder}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length > 0) {
            e.preventDefault();
            void addFiles(files);
          }
        }}
        onChange={(e) => {
          onKeystroke?.();
          setInput(e.target.value);
          setSlashIndex(0);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          // Typing exits history-recall mode so ↑/↓ start fresh next time.
          if (historyIndex !== null) setHistoryIndex(null);
          // Drop the enhancement the instant the text diverges from it, so
          // the highlighted preview/bubble never misalign with edited text.
          if (enhancement && e.target.value !== enhancement.plain) setEnhancement(null);
          updateMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onClick={(e) => {
          const el = e.currentTarget;
          setCaret(el.selectionStart ?? el.value.length);
          updateMention(el.value, el.selectionStart ?? el.value.length);
        }}
        onKeyUp={(e) => {
          const el = e.currentTarget;
          setCaret(el.selectionStart ?? el.value.length);
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            updateMention(el.value, el.selectionStart ?? el.value.length);
          }
        }}
        onKeyDown={(e) => {
          // While the dissolve→decode animation plays the input is locked;
          // swallow keys so Enter can't submit the un-enhanced draft.
          if (enhanceAnim) {
            e.preventDefault();
            return;
          }
          if (mentionOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            const delta = e.key === "ArrowDown" ? 1 : -1;
            setFileIndex((i) => (i + delta + fileMatches.length) % fileMatches.length);
          } else if (mentionOpen && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) {
            e.preventDefault();
            const file = fileMatches[clampedFileIndex];
            if (file) pickMentionFile(file);
          } else if (mentionOpen && e.key === "Escape") {
            e.preventDefault();
            setMention(null);
          } else if (slashOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            const delta = e.key === "ArrowDown" ? 1 : -1;
            setSlashIndex((i) => (i + delta + slashMatches.length) % slashMatches.length);
          } else if (slashOpen && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) {
            e.preventDefault();
            const cmd = slashMatches[clampedSlashIndex];
            if (cmd) pickSlashCommand(cmd);
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            // Menus are closed here (handled above), so arrows recall sent
            // prompts shell-style — unless the caret is mid-text in a
            // multi-line draft, where navigateHistory declines and the
            // cursor moves normally.
            if (navigateHistory(e.key === "ArrowUp" ? -1 : 1, e.currentTarget)) {
              e.preventDefault();
            }
          } else if (e.key === "Enter" && !e.shiftKey && returnSends(running)) {
            // Enter sends; Shift+Enter inserts a newline (textarea default).
            // iPhone: the on-screen Return key adds a line, as in Messages,
            // except during a run, where it queues the draft like the send
            // button (a hardware keyboard's Enter always sends).
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            // Cancel the build if it's running; otherwise cancel Ken so the
            // "esc to cancel" on his bar actually works.
            if (slashOpen) setInput("");
            else if (running && !cancelling) requestCancel();
            else if (kenRunning) void cancelKen();
          }
        }}
        autoFocus={focusesComposerOnOpen(document)}
      />
    </div>
  );
  const dictate = showDictation && dictation && (
    // The enhance animation locks the draft, so no dictating into it.
    <Suspense fallback={null}>
      <DictateButton
        className="rf-icon-btn"
        dictation={dictation}
        disabled={enhanceAnim !== null}
      />
    </Suspense>
  );
  // Send doubles as the stop control mid-run, so the primary action never
  // moves. Mid-run it stays Send for a question to the helper, which runs
  // alongside the build, and on the iPhone for any draft, which queues; with
  // nothing typed it stops.
  const stops = composerAction === "stop";
  const send = (
    <button
      type="button"
      className="rf-send"
      data-action={composerAction}
      aria-label={stops ? "Stop" : "Send"}
      title={stops ? "Stop the run" : attachmentsLoading ? "Loading attachments…" : "Send"}
      disabled={stops ? cancelling : !running && (cancelling || sendDisabled)}
      onClick={() => {
        if (stops) requestCancel();
        else submit();
      }}
    >
      {stops ? (
        <SquareIcon size={14} weight="fill" aria-hidden="true" />
      ) : (
        <ArrowUpIcon size={18} weight="bold" aria-hidden="true" />
      )}
    </button>
  );

  return (
    <div className="rf-composer">
      <div
        className={`rf-box${running || kenRunning || autopilotReviewing ? " is-busy" : ""}${
          isFileDragOver ? " is-over" : ""
        }${scheduleInvalid ? " is-wrong" : ""}`}
      >
        {scheduleDraft ? (
          <ScheduleHint input={input} caret={caret} onPickInterval={fillScheduleInterval} />
        ) : (
          slashOpen && (
            <SlashMenu
              commands={slashMatches}
              activeIndex={clampedSlashIndex}
              onSelect={pickSlashCommand}
              onHover={setSlashIndex}
            />
          )
        )}
        {mentionOpen && (
          <FileMentionMenu
            files={fileMatches}
            activeIndex={clampedFileIndex}
            isRecent={mention?.query === ""}
            onSelect={pickMentionFile}
            onHover={setFileIndex}
          />
        )}
        <AttachmentBar
          attachments={attachments}
          onRemove={removeAttachment}
          onOpenImage={(src) => void openImageDataUrl(src)}
        />
        <ReferencedFiles paths={mentionedPaths} onRemove={removeMentionChip} />
        <QueuedBar messages={visibleQueuedMessages} onCancel={handleCancelQueued} />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/*"
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {phoneComposer ? (
          <div className="rf-bar-row">
            {phone.plus}
            {words}
            {dictate}
            {send}
          </div>
        ) : (
          <>
            {words}
            <div className="rf-box-foot">
              <button
                type="button"
                className="rf-icon-btn"
                aria-label="Attach"
                title="Attach photos or videos"
                onClick={attach}
              >
                <PaperclipIcon size={17} aria-hidden="true" />
              </button>
              {tools.commands.length > 0 && (
                <Popover
                  label="Commands"
                  size="roomy"
                  hideTitle
                  trigger={(props) => (
                    <button
                      type="button"
                      className="rf-icon-btn"
                      aria-label="Commands"
                      title="Commands"
                      {...props}
                    >
                      <span className="rf-slash" aria-hidden="true">
                        /
                      </span>
                    </button>
                  )}
                >
                  {(close) => (
                    <CommandList
                      commands={tools.commands}
                      onPick={(command) => {
                        close();
                        tools.onCommand(command);
                      }}
                    />
                  )}
                </Popover>
              )}
              {workspaceMode === "code" && (
                <Popover
                  label="Mention"
                  size="roomy"
                  hideTitle
                  trigger={(props) => (
                    <button
                      type="button"
                      className="rf-icon-btn"
                      aria-label="Mention a file or your Helper"
                      title="Mention a file or your Helper"
                      {...props}
                    >
                      <AtIcon size={17} aria-hidden="true" />
                    </button>
                  )}
                >
                  {(close) => (
                    <MentionList
                      onHelper={() => {
                        close();
                        tools.onHelper();
                      }}
                      onFile={(file) => {
                        close();
                        tools.onFile(file);
                      }}
                    />
                  )}
                </Popover>
              )}
              <button
                type="button"
                className={`rf-icon-btn${enhancing ? " is-busy" : ""}`}
                aria-label={enhancing ? "Making it clearer" : "Make it clearer"}
                aria-busy={enhancing}
                title="Make it clearer: tighter wording and the right terms"
                disabled={!clearerReady}
                onClick={() => void runEnhance()}
              >
                <MagicWandIcon size={17} aria-hidden="true" />
              </button>
              <span className="rf-gap" />
              <Popover
                label="Model"
                size="wide"
                hideTitle
                trigger={(props) => (
                  <ModelButton
                    models={model.models}
                    currentModel={model.currentModel}
                    thinkingLevel={model.thinkingLevel}
                    hasLevels={model.thinkingLevels.length > 0}
                    {...props}
                  />
                )}
              >
                <ModelPicker {...model} />
              </Popover>
              {dictate}
              {send}
            </div>
          </>
        )}
        {showDictation && (
          <Suspense fallback={null}>
            <DictationSession setDraft={setInput} onDictated={onDictated} onChange={setDictation} />
            {dictation && <DictationStatus dictation={dictation} />}
          </Suspense>
        )}
      </div>
      {phoneComposer ? phone.line : <SessionStrip {...strip} />}
      {phone.sheet}
    </div>
  );
}
