import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  lazy,
  Suspense,
  Activity,
} from "react";
import { flushSync } from "react-dom";
import { open } from "@tauri-apps/plugin-dialog";
import { theme } from "./theme";
import { withViewTransition } from "./view-transition";
import {
  waitForReady,
  retryWindowSession,
  getState,
  kickoffGoal,
  pauseGoal,
  resumeGoal,
  setCritterModel,
  sendPrompt,
  sendKenPrompt,
  cancelKen,
  cancel,
  prewarmCache,
  newSession,
  openSessionPath,
  listModels,
  switchModel,
  isSwitchModelError,
  switchKenModel,
  listCommands,
  cancelQueued,
  type PromptMeta,
  type QueuedMessage,
  listHistory,
  listTasks,
  getChecklist,
  runTask,
  runAllTasks,
  deleteTask,
  newWindow,
  focusWindowByOffset,
  arrangeAllWindows,
  restoreTarget,
  acceptPlan as acceptPlanIPC,
  subscribe,
  isSecondaryWindow,
  windowLabel,
  setWindowTitle,
  workspaceProductName,
  type AgentState,
  type ChatAgentId,
  type WorkspaceMode,
  type ModelOption,
  type SlashCommand,
  type BackgroundTask,
  type ProjectTask,
  type ChecklistEntry,
  type FileHit,
  searchFiles,
  type PromptSegment,
  answerAskUser,
  notifyAskUser,
  selectWorkspace,
  getSettings,
  authStatusWithError,
  getLocalModels,
  openProjectPath,
  openUrl,
} from "./agent";
import {
  appendPendingAsks,
  askNotificationText,
  answerAskItem,
  dropSupersededAsks,
  firstOpenAskId,
  isAskUserPrompt,
} from "./ask-user";
import { glowPlacement, glowStateFor, glowVars } from "./window-glow";
import { autosizeComposer } from "./composer-autosize";
import { isPhone, supportsDictation } from "./platform";
import { needsRehydrate, type RehydrateMemory } from "./phone-lifecycle";
import { useNotificationTaps, type TapDestination } from "./notification-tap";
import { useTaskActivity } from "./useTaskActivity";
import { useKenMentor } from "./useKenMentor";
import { useAutopilot } from "./useAutopilot";
import { useAgentEvents, type RunEnd } from "./useAgentEvents";
import type { LiveToolEntry } from "./live-tools";
import { loadModelsInto, ModelSelect } from "./ModelSelect";
import {
  describeSchedule,
  isScheduleDraft,
  parseScheduleCommand,
  withInterval,
} from "./scheduleCommand";
import { useRoutines } from "./useRoutines";
import { appendReferencedFiles, parseReferencedFiles } from "./ReferencedFiles";
import { WakeScreen } from "./WakeScreen";
import { ConfirmModal } from "./ConfirmModal";
import { InitGitModal } from "./InitGitModal";
import { HostFoldersModal } from "./HostFoldersModal";
import { NO_FOLDERS_TO_REMOVE, RemoveDirModal } from "./RemoveDirModal";
import { KenPowerBanner } from "./KenPowerBanner";
import { earlierStartId, windowStartIndex } from "./transcript-window";
import { createLiveTextStore, LiveTextContext } from "./live-text";
import { TranscriptJump } from "./placeholder/TranscriptJump";
import type { GoalFinish } from "./placeholder/goal-finish";
import { PlanReviewModal } from "./PlanReviewModal";
import { McpElicitModal } from "./McpElicitModal";
import { windowShortcut } from "./window-shortcuts";
// Experimental gaze focus — disabled for now (see main.tsx).
// import { GazeButton } from "./GazeButton";
import { SettingsModal } from "./LazySettingsModal";
import {
  initialEntryView,
  localStorageOrNull,
  shouldOpenSetup,
  type EntryView,
} from "./app-entry-view";
import {
  showsQueuedBubble,
  submitDisposition,
  withoutSupersedingMessage,
} from "./submit-disposition";
import {
  addressesHelper,
  composerButtonAction,
  HELPER_MENTION,
  helperQuestion,
  helperTokenParts,
} from "./helper-mention";
import { Toaster } from "./Toaster";
import { Confetti } from "./Confetti";
import { ScorecardModal } from "./ScorecardModal";
import { RemoteHostModal } from "./kleio/LazyRemoteHostModal"; // kleio: registration 1/3
import { KleioScreen } from "./kleio/LazyKleioScreen";
import type { KleioScreenTab } from "./kleio/KleioScreen";
import { KleioHome } from "./kleio/KleioHome";
import type { RoomNav } from "./kleio/refined/Places";
import { useStay, type VisitedSection } from "./kleio/refined/visits";
import type { WelcomeSection } from "./kleio/welcomeSeen";
import { useKleioRemote } from "./kleio/useKleioRemote";
import { NewPairingNotice } from "./kleio/LazyNewPairingNotice";
import { callKleio, talkToKleio } from "./kleio/VoiceMode";
import { WorkspaceFilesProvider } from "./kleio/WorkspaceFiles";
import { HistoryImagesProvider } from "./historyImages";
import { useWindowFocused } from "./useWindowFocused";
import { formatWorkspaceTitle } from "./workspace-title";
import { useProgress } from "./useProgress";
import { SettingsScreen } from "./LazySettingsScreen";
import type { SettingsTabId } from "./SettingsScreen";
import { PlaceLinkProvider, PromptSendProvider } from "./Markdown";
import { REQUEST_MAX, type LinkPlace } from "./kleio/placeLinks";
import { TranscriptSkeleton } from "./Skeleton";
import { UpdateBanner } from "./UpdateBanner";
import { recoverPromptLabel } from "./prompt-labels";
import { takeNewBlockedSkillMessages } from "./blocked-skills";
import { collapseSecurityRows, takeNewSecurityNotices } from "./security-notices";
import { INTRODUCE_LABEL, INTRODUCE_PROMPT } from "./kleio/introduce";
import { playSound } from "./sounds";
import { countPlanSteps, planTitle } from "./plan-steps";
import type { UseDictation } from "./useDictation";
import { toast } from "./toast";
import { hasChatModel } from "./kleio/privateModels";
import {
  announceSessionRenewed,
  isSessionLost,
  onSessionRenewed,
  whenSessionRenewed,
} from "./session-renewal";
import { shortHost } from "./kleio/host-name";
import { toWire, oversizedAttachmentsMessage } from "./attachments";
import "./App.css";
// Liquid glass trial layer (from veditor-app). Delete this line to revert.
import "./glass.css";
import { type Item, type PlanDecision, nextId, idSeq } from "./transcript-item";
import { TranscriptRow } from "./TranscriptRow";
import { activeChatErrorId, readChatError } from "./chat-error";
import type { ChecklistLoad, ChecklistNotice } from "./kleio/refined/work/project/ChecklistPane";
import { useSessionSwitches } from "./kleio/refined/work/useSessionSwitches";
import { useStory } from "./kleio/refined/work/useStory";
import { modelWords } from "./kleio/refined/work/ModelPicker";
import { keptDraft, useKeptDraft } from "./kleio/draft";
import { useThinkingLevel } from "./kleio/refined/work/thinking";
import { HelperWorking, HowItGotThere, Working } from "./kleio/refined/work/Working";
import type { ComposerTools } from "./kleio/refined/work/Tools";
import { StartTrouble } from "./kleio/refined/work/StartTrouble";
import { WorkPage, type WorkPageProps } from "./kleio/refined/work/WorkPage";
import { canHostHere } from "./kleio/thisMac";
import { providerLabel } from "./provider-labels";
import { Composer } from "./Composer";
import { useAttachments } from "./useAttachments";
import { useChromeToggles } from "./useChromeToggles";
import { useDragOverlay, useWindowFileDrop } from "./useFileDrop";
import { useProjectNotes } from "./useProjectNotes";
import { usePromptEnhance } from "./usePromptEnhance";
import { usePromptHistory } from "./usePromptHistory";
import { useTranscriptExport } from "./useTranscriptExport";
import { useTranscriptScroll } from "./useTranscriptScroll";
import { useTrayIntents } from "./useTrayIntents";
import { useWindowOrder } from "./useWindowOrder";
import { dropHiddenFocus } from "./hidden-focus";
import { hostWasSilent, startTroubleOf } from "./transcript-status";

export type { Item, TranscriptImage } from "./transcript-item";
// The session screen's guide, behind the header's Help button.
const SessionHelp = lazy(() => import("./SessionHelp").then((m) => ({ default: m.SessionHelp })));
// Goals load on demand, so they add nothing to the start-up bundle.
const GoalList = lazy(() =>
  import("./placeholder/GoalList").then((m) => ({ default: m.GoalList })),
);
const GoalPanel = lazy(() =>
  import("./placeholder/GoalPanel").then((m) => ({ default: m.GoalPanel })),
);
const WorkerList = lazy(() =>
  import("./placeholder/WorkerList").then((m) => ({ default: m.WorkerList })),
);
const ProjectPicker = lazy(() =>
  import("./ProjectPicker").then((m) => ({ default: m.ProjectPicker })),
);
// So does Motion: its screen is the Chats browser, in Motion's mode.
const ChatPicker = lazy(() => import("./ChatPicker").then((m) => ({ default: m.ChatPicker })));

const DEFAULT_INPUT_PLACEHOLDER = "Tell Kleio what you want";
const INPUT_PLACEHOLDERS = [
  DEFAULT_INPUT_PLACEHOLDER,
  `Need a second opinion? Ask ${HELPER_MENTION}`,
  DEFAULT_INPUT_PLACEHOLDER,
  `Unsure how to proceed? Ask ${HELPER_MENTION}`,
  DEFAULT_INPUT_PLACEHOLDER,
  `Need a quick review? Ask ${HELPER_MENTION}`,
] as const;
const RUNNING_INPUT_PLACEHOLDER = "Add something while it works";
// The phone's field is narrow: one short line that fits.
const PHONE_INPUT_PLACEHOLDER = "Message Kleio";
const PHONE_RUNNING_INPUT_PLACEHOLDER = "Add something";
const INPUT_PLACEHOLDER_INTERVAL_MS = 12_000;
const PLACEHOLDER_SHUFFLE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const PLACEHOLDER_SHUFFLE_FRAMES = 18;
const PLACEHOLDER_SHUFFLE_FRAME_MS = 24;

// Autopilot Ken's "all clear" line, rotated so the auto-review loop doesn't
// repeat the exact same sentence every time GG Coder's work checks out.
// Info row shown when a video attachment is sent to a model without native
// video analysis. Shared by the live send path and history restore so the
// resumed transcript matches the live one exactly.
const VIDEO_CAPABILITY_WARNING =
  "This model can't watch video directly. The agent can still extract frames or audio with ffmpeg if needed — switch to a video-capable model (Kimi, MiniMax, MiMo) for native video analysis.";

function shufflePlaceholderFrame(target: string, frame: number): string {
  const revealCount = Math.ceil((target.length * frame) / PLACEHOLDER_SHUFFLE_FRAMES);
  return Array.from(target, (char, index) => {
    if (index < revealCount || /\s|[.,?/@]/.test(char)) return char;
    const pick = Math.floor(Math.random() * PLACEHOLDER_SHUFFLE_CHARS.length);
    return PLACEHOLDER_SHUFFLE_CHARS[pick];
  }).join("");
}

// `/schedule` lives in the webview, not the sidecar's command registry: it
// registers a recurring timer instead of prompting the agent. Declared here so
// the palette can still discover it alongside the real slash commands.
const SCHEDULE_COMMAND: SlashCommand = {
  name: "schedule",
  aliases: ["sched"],
  description: "Run a prompt on a repeating schedule — <prompt> | 15m | [times]",
  source: "built-in",
};

/** The section each page before a session belongs to (refined/visits.ts). */
const ENTRY_SECTIONS: Record<EntryView, VisitedSection | null> = {
  home: null,
  settings: null,
  chats: "chat",
  projects: "code",
  motion: "motion",
  goals: "goals",
  kleio: "specialists",
};
/** Each of Home's places: its page, and the mode its sessions run in. */
type Place = Exclude<WelcomeSection, "voice">;
const PLACE_VIEWS: Record<Place, EntryView> = {
  chat: "chats",
  code: "projects",
  motion: "motion",
  goals: "goals",
  specialists: "kleio",
};
const PLACE_MODES: Partial<Record<Place, WorkspaceMode>> = {
  chat: "chat",
  code: "code",
  motion: "motion",
  goals: "code",
};

/** kleio: the specialist or group to open, from a tapped notification or a chat's left
 *  side; no id is the form for a new one. Each has its own `key`, so the same one can be
 *  asked for again. */
interface KleioOpen {
  tab: KleioScreenTab;
  id: string | null;
  key: number;
  job?: string;
}

function App(): React.ReactElement {
  const [items, setItems] = useState<Item[]>([]);
  // Text of the reply streaming right now, grown outside `items` so each chunk
  // re-renders only that row (live-text.ts). One store for the window's life.
  const [liveText] = useState(createLiveTextStore);
  // The latest error row until a new message retires it: it alone offers recovery.
  const currentErrorId = useMemo(() => activeChatErrorId(items), [items]);
  // Ken Kai (mentor agent): own running flag, token/thinking metrics, streaming
  // bubble, and `ken_*` SSE handling. Lives in its own hook; App just consumes
  // the state for rendering and delegates ken events to `handleKenEvent`.
  const { kenRunning, kenTokens, kenRunStartTs, kenIsThinking, handleKenEvent } = useKenMentor({
    setItems,
    nextId,
    liveText,
  });
  // Autopilot Ken (auto-reviewer): consumes the `autopilot_*` event family into
  // compact transcript markers + a "Ken reviewing…" flag. Separate hook, same
  // shared setItems/nextId pattern as useKenMentor.
  const { autopilotReviewing, handleAutopilotEvent } = useAutopilot({ setItems, nextId });
  const { snapshot: progress, levelUp, levelUpNonce, levelUpOrigin } = useProgress();
  const [showScorecard, setShowScorecard] = useState(false);
  const [showKleioRemote, setShowKleioRemote] = useState(false); // kleio: registration 2/3
  // kleio: Agents and Groups — a screen from Home, an overlay over a workspace.
  const [showKleioOverlay, setShowKleioOverlay] = useState(false);
  // kleio (iPhone): the agent or group a tapped notification opens there.
  // Cleared once no Kleio screen is showing, so the next visit is a normal one.
  const [kleioOpen, setKleioOpen] = useState<KleioOpen | null>(null);
  const kleioRemote = useKleioRemote();
  const homeShortcuts = useRef<{ specialists: boolean; voice: boolean } | null>(null);
  const kleioActiveRef = useRef(false);
  kleioActiveRef.current = Boolean(kleioRemote.status?.active);
  const [rankCelebrateNonce, setRankCelebrateNonce] = useState<string | null>(null);
  const [xpChips, setXpChips] = useState<Array<{ id: string; label: string }>>([]);
  const lastProgressXpRef = useRef<number | null>(null);
  const [confettiNonce, setConfettiNonce] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [displayPlaceholder, setDisplayPlaceholder] = useState(DEFAULT_INPUT_PLACEHOLDER);
  const displayPlaceholderRef = useRef(DEFAULT_INPUT_PLACEHOLDER);
  // Shell-style prompt history for ↑/↓ recall in the chat input. Newest entries
  // last. `historyIndex` is null while editing a fresh draft; stepping ↑ walks
  // backwards into history, ↓ forwards. `historyDraftRef` stashes the in-progress
  // text so stepping ↓ past the newest entry restores what was being typed.
  const promptHistoryRef = useRef<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const historyDraftRef = useRef("");
  const {
    attachments,
    attachmentsLoading,
    attachmentReadsRef,
    attachmentGenerationRef,
    clearAttachments,
    stageAttachments,
    isFileDragOver,
    setIsFileDragOver,
    fileInputRef,
    addFiles,
    removeAttachment,
  } = useAttachments();
  // The most recent prompt-enhancement result. `plain` is the text now in the
  // textarea; `segments` drive the inline highlight overlay + the sent bubble.
  // It's dropped the moment the textarea diverges from `plain` so highlights
  // never misalign. `enhancing` shows the pulse on the Enhance pill mid-call.
  const [enhancement, setEnhancement] = useState<{
    plain: string;
    segments: PromptSegment[];
  } | null>(null);
  const [enhancing, setEnhancing] = useState(false);
  // The floating "Enhance" pill is shown only after the user pauses typing for
  // ~1s (and hidden again on the next keystroke / send / empty input).
  const [enhanceHintVisible, setEnhanceHintVisible] = useState(false);
  // Drives the Matrix dissolve→decode animation over the input while enhancing.
  // `newText` is null until the enhancer returns (dissolve/scramble), then the
  // enhanced text (decode). Null when no animation is playing.
  const [enhanceAnim, setEnhanceAnim] = useState<{
    oldText: string;
    newText: string | null;
  } | null>(null);
  // Holds the resolved enhancement so the animation's onDone can apply it once
  // the decode settles (rather than popping the text in mid-animation).
  const pendingEnhanceRef = useRef<{ enhanced: string; segments: PromptSegment[] } | null>(null);
  // Number of messages queued mid-run (injected as steering by the sidecar).
  const [queuedCount, setQueuedCount] = useState(0);
  // Pending queued messages, so each can be cancelled individually. Kept
  // alongside the count because the sidecar is the source of truth for both.
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);
  const [state, setState] = useState<AgentState | null>(null);
  // Transient "KEN IS ON"/"KEN IS OFF" takeover banner shown when Autopilot
  // is toggled. Null = not showing; the banner clears itself via `onDone`
  // once its slide-out animation finishes.
  const [kenPowerBanner, setKenPowerBanner] = useState<"on" | "off" | null>(null);
  const [running, setRunning] = useState(false);
  // Set below, once the transcript helpers exist: a send or Stop that met the
  // session the host's restarted engine forgot (`draft`: the unsent message).
  const restartedRef = useRef<((draft: string) => void) | null>(null);
  // Whether a run has completed in this window. Drives the ambient glow's
  // "done" state, which PERSISTS until the next run starts — the window really
  // is finished until you ask for something else (see window-glow.ts).
  const [hasFinishedRun, setHasFinishedRun] = useState(false);

  // Stable per window: seeded off the label, so a tiled grid never shows the
  // same glow twice, and a given window keeps its placement across reloads.
  const glowStyle = useMemo(() => glowVars(glowPlacement(windowLabel)), []);
  const glowState = glowStateFor(running, hasFinishedRun);

  // Watching the `running` flag keeps this in one place rather than threaded
  // through every path that can end a run (finish, cancel, error). No timers:
  // the state is durable, so there is nothing to retire.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (running) {
      wasRunning.current = true;
      setHasFinishedRun(false);
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    setHasFinishedRun(true);
  }, [running]);
  const cancelling = state?.runState === "cancelling";
  const requestCancel = useCallback(() => {
    if (cancelling) return;
    void cancel().catch((error: unknown) => {
      // The host restarted and the run went with it: nothing is left to stop.
      if (isSessionLost(error)) {
        restartedRef.current?.("");
        return;
      }
      // Native/sidecar transport failures may prevent the SSE cancel_failed
      // frame; restore the owned-running affordance so retry remains possible.
      setState((previous) =>
        previous ? { ...previous, running: true, runState: "running" } : previous,
      );
      setRunning(true);
      setStatus("cancellation failed; agent still running");
    });
  }, [cancelling]);
  const [status, setStatus] = useState("connecting to agent\u2026");
  const [liveToolFeed, setLiveToolFeed] = useState<LiveToolEntry[]>([]);
  const [doneStatus, setDoneStatus] = useState<string | null>(null);
  // Pending plan awaiting review (the markdown). Non-null opens the review modal.
  const [planReview, setPlanReview] = useState<string | null>(null);
  // Bumped to remount the plan-review box (fresh, undecided) after a refused
  // Accept so the user can decide again.
  const [planReviewAttempt, setPlanReviewAttempt] = useState(0);
  // Path of the plan awaiting review, captured from `plan_exit`. Needed on accept
  // to bake the plan's `## Steps` into the agent's system prompt so it emits
  // `[DONE:n]` progress markers (drives the activity bar's Plan Steps widget).
  const planReviewPathRef = useRef<string | null>(null);
  // Approved-plan progress for the activity bar: total steps + completed set.
  const [planTotal, setPlanTotal] = useState(0);
  const [planDone, setPlanDone] = useState<Set<number>>(new Set());
  // Refs mirror the plan progress state for the memoized SSE event handler,
  // which intentionally does not re-capture React state on every render.
  const planTotalRef = useRef(0);
  const planDoneRef = useRef<Set<number>>(new Set());
  // Approval-time count kept only as a compatibility fallback for an older
  // sidecar whose session_reset has no canonical live-file total.
  const pendingPlanTotalRef = useRef<number | null>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [slashIndex, setSlashIndex] = useState(0);
  // Caret offset in the composer, tracked so the `/schedule` hint can highlight
  // the slot the user is currently typing in.
  const [caret, setCaret] = useState(0);
  // `/schedule` runtime lives in the daemon (see useRoutines): a routine runs
  // in its own session there and keeps firing with this window closed.
  const {
    routines: schedules,
    addSchedule,
    stopSchedule,
  } = useRoutines({
    cwd: state?.cwd,
    mode: state?.mode === "chat" ? "chat" : "code",
    chatAgent: state?.chatAgent,
  });
  // `@`-mention file picker state. `mention` is the active token being typed
  // (its query + where it starts in the input); `fileMatches` is the live
  // search result; `fileIndex` is the keyboard-highlighted row.
  const [mention, setMention] = useState<{ query: string; start: number } | null>(null);
  const [fileMatches, setFileMatches] = useState<FileHit[]>([]);
  const [fileIndex, setFileIndex] = useState(0);
  // Files referenced via `@`, tracked as chips (NOT left in the input text).
  // Their paths are appended to the prompt on submit.
  const [mentionedPaths, setMentionedPaths] = useState<string[]>([]);
  // Footer extras mirrored from the sidecar: live background tasks and the
  // running context-window usage (input-side tokens of the latest turn).
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [contextTokens, setContextTokens] = useState(0);
  // Project task list (the agent's `tasks` tool store) + the Tasks modal.
  // Updated live via the `tasks_list` SSE event while a run-all sweep advances.
  const [projectTasks, setProjectTasks] = useState<ProjectTask[]>([]);
  // The checklist is on show beside the session.
  const [showChecklist, setShowChecklist] = useState(false);
  const [runsEnded, setRunsEnded] = useState(0);
  const [checklistLoad, setChecklistLoad] = useState<ChecklistLoad>({ kind: "loading" });
  const [checklistRunId, setChecklistRunId] = useState<string | null>(null);
  const [checklistNotice, setChecklistNotice] = useState<ChecklistNotice | null>(null);
  const checklistRunRef = useRef<{
    id: string;
    checkedAt: string | null;
    expectsRecord: boolean;
  } | null>(null);
  const checklistFetchRef = useRef(0);
  // Free-form per-project notes, persisted to localStorage keyed by project cwd.
  const [showSessionHelp, setShowSessionHelp] = useState(false);
  // Every window chooses a code or chat workspace before connecting. Mode stays
  // separate from picker visibility so restore and reopened pickers are explicit.
  const [needsProject, setNeedsProject] = useState(true);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("code");
  // False until the boot-time workspace-restore check resolves.
  const [restoreChecked, setRestoreChecked] = useState(false);
  // Every window starts from the mode-neutral home screen before choosing Code or Chat.
  const [entryView, setEntryView] = useState<EntryView>(initialEntryView(isSecondaryWindow));
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>();
  // The provider whose window AI Providers opens on (a chat's "Fix in AI Providers").
  const [settingsProvider, setSettingsProvider] = useState<string | null>(null);
  // Stable: it is handed to memoized transcript rows.
  const fixInProviders = useCallback((provider: string): void => {
    withViewTransition(() => {
      setSettingsProvider(provider);
      setSettingsTab("providers");
      setNeedsProject(true);
      setEntryView("settings");
    });
  }, []);
  // The view as of the last render, so boot-time code can tell whether
  // something (a notification tap, a tray intent) already moved off Home.
  const entryViewRef = useRef(entryView);
  entryViewRef.current = entryView;
  // Re-open the matching session picker over an already-open workspace.
  const [showPicker, setShowPicker] = useState(false);
  // Bumped on each workspace/session choice to force re-hydration.
  const [hydrateNonce, setHydrateNonce] = useState(0);
  const { activity, handleActivityEvent } = useTaskActivity(hydrateNonce);
  // New-session confirmation modal + in-flight guard.
  const [confirmNewSession, setConfirmNewSession] = useState(false);
  const { toolsHidden, setToolsHiddenPersisted, toggleTools } = useChromeToggles();
  const [newSessionBusy, setNewSessionBusy] = useState(false);
  const { exporting, exportTranscript } = useTranscriptExport();
  const {
    appUpdate,
    showTraySettings,
    homeRefreshSignal,
    setHomeRefreshSignal,
    closeTraySettings,
  } = useTrayIntents({ needsProject, setWorkspaceMode, setEntryView, setShowPicker });
  // Initialize-git modal (shown via the top-right button when not yet a repo).
  const [showInitGit, setShowInitGit] = useState(false);
  // kleio: the folder list /add-dir (paired with a Kleio host) or /remove-dir opened.
  const [dirPicker, setDirPicker] = useState<"add-dir" | "remove-dir" | null>(null);
  // True once the initial hydrate (state + models + commands + history) has
  // settled for the current project/session. Gates the footer + chrome so they
  // reveal fully-formed in one pass instead of popping in piecemeal (cwd, git,
  // thinking, model each arriving separately would reflow the bar mid-load).
  const [hydrated, setHydrated] = useState(false);
  /** Starts that failed in a row. */
  const [startFails, setStartFails] = useState(0);
  // First transcript id that should animate in. Everything restored by a
  // hydrate gets a lower id, so reopening a session (or switching projects)
  // lands instantly and only rows that arrive live afterwards rise into place.
  // Infinity while hydrating: nothing animates until the history is settled.
  const [liveFromId, setLiveFromId] = useState(Number.POSITIVE_INFINITY);

  const readyRef = useRef(false);
  // Last composer keystroke (0 = none since this chat opened). The first
  // keystroke after opening or a >4 min idle pause prewarms the prompt cache.
  const lastKeystrokeAtRef = useRef(0);
  // Bumped by every hydrate. Lets work that outlives a hydrate (a project
  // switch, or re-selecting a session) tell whether its result is still wanted.
  const hydrateGenerationRef = useRef(0);
  // kleio: what decides a re-read of the transcript (phone-lifecycle.ts).
  const rehydrateMemoryRef = useRef<RehydrateMemory>({ hydratedWhileRunning: false });
  // Mirror of `state` for use inside the memoized event handler (which doesn't
  // re-capture state). Lets turn_end pick the right context-token formula by
  // provider without re-subscribing the SSE listener on every state change.
  const stateRef = useRef<AgentState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Bumped each time the transcript is reloaded from the session file.
  const [transcriptEpoch, setTranscriptEpoch] = useState(0);
  // Told by the scroll hook after its pin rules run (syncReaderPosition below).
  const readerMovedRef = useRef<((el: HTMLDivElement, wheelUp: boolean) => void) | null>(null);
  const {
    stickToBottomRef,
    lastScrollTopRef,
    maybeScrollToBottom,
    onTranscriptTouchStart,
    onTranscriptTouchMove,
    onTranscriptTouchEnd,
    onTranscriptScroll,
    onTranscriptWheel,
  } = useTranscriptScroll({ scrollRef, readerMovedRef });

  // ── History window + the way back down ──
  // Only the newest page of turns stays mounted (rules in transcript-window.ts);
  // reading up to the top mounts the page before it. `windowStartId` null
  // follows the newest turns; once the reader scrolls up it pins the first
  // mounted row so nothing they're reading shifts as replies arrive below, and
  // returning to the bottom lets go, unmounting the older pages again.
  const [windowStartId, setWindowStartId] = useState<number | null>(null);
  // Mirrors stickToBottomRef for rendering the jump controls.
  const [following, setFollowing] = useState(true);
  // Newest row id the reader had when they scrolled up; anything newer shows
  // the "new chats" pill. Null while following.
  const [seenUpToId, setSeenUpToId] = useState<number | null>(null);
  const windowStart = useMemo(() => windowStartIndex(items, windowStartId), [items, windowStartId]);
  const visibleItems = useMemo(
    () => (windowStart === 0 ? items : items.slice(windowStart)),
    [items, windowStart],
  );
  const firstNewId = useMemo(
    () =>
      seenUpToId === null ? null : (visibleItems.find((it) => it.id > seenUpToId)?.id ?? null),
    [visibleItems, seenUpToId],
  );
  // Latest list + window start for the scroll handlers, which are stable
  // callbacks and don't re-capture render values.
  const windowRef = useRef<{ items: readonly Item[]; start: number }>({ items: [], start: 0 });
  useLayoutEffect(() => {
    windowRef.current = { items, start: windowStart };
  }, [items, windowStart]);
  // The oldest question still waiting on the user, for the "You have a
  // question" pill, and where it sits in the transcript.
  const openAskId = useMemo(() => firstOpenAskId(items), [items]);
  const openAskPromptId = useMemo(() => {
    const ask = items.find((it) => it.id === openAskId);
    return ask?.kind === "ask" ? ask.prompt.id : null;
  }, [items, openAskId]);
  // Where that question is relative to the view: on screen, or above / below
  // it (the agent kept talking after asking, or the reader scrolled away).
  // Null when there is no open question.
  const [askPlace, setAskPlace] = useState<"visible" | "above" | "below" | null>(null);
  // The row that was first before older turns mounted above it, and where it
  // sat on screen, so the layout effect below can hold it in place.
  const pendingLoadRef = useRef<{ anchor: Element; top: number } | null>(null);
  const newMarkerRef = useRef<HTMLDivElement>(null);

  // Read the reader's position after the pin rules ran: follow or hold the
  // window, track what's new, and mount older turns near the top.
  const syncReaderPosition = useCallback(
    (el: HTMLDivElement): void => {
      const pinned = stickToBottomRef.current;
      setFollowing(pinned);
      if (pinned) {
        setWindowStartId(null);
        setSeenUpToId(null);
        return;
      }
      const { items: all, start } = windowRef.current;
      const newestId = all[all.length - 1]?.id ?? 0;
      setSeenUpToId((prev) => prev ?? newestId);
      setWindowStartId((prev) => prev ?? all[start]?.id ?? null);
      if (el.scrollTop > Math.min(400, el.clientHeight / 2) || pendingLoadRef.current) return;
      const earlier = earlierStartId(all, start);
      const anchor = el.firstElementChild;
      if (earlier === null || !anchor) return;
      pendingLoadRef.current = { anchor, top: anchor.getBoundingClientRect().top };
      setWindowStartId(earlier);
    },
    [stickToBottomRef],
  );
  useLayoutEffect(() => {
    readerMovedRef.current = (el, wheelUp) => {
      if (wheelUp) {
        // A chat whose newest page fits on screen can't scroll, so no scroll
        // event will ever ask for older turns: a wheel up is the request.
        if (el.scrollHeight > el.clientHeight || windowRef.current.start === 0) return;
        stickToBottomRef.current = false;
      }
      syncReaderPosition(el);
    };
  }, [syncReaderPosition, stickToBottomRef]);

  // Older turns just mounted above: put the reader's row back where it was
  // (prepending pushed it down).
  useLayoutEffect(() => {
    const pending = pendingLoadRef.current;
    pendingLoadRef.current = null;
    const el = scrollRef.current;
    if (!pending || !el || !pending.anchor.isConnected) return;
    el.scrollTop += pending.anchor.getBoundingClientRect().top - pending.top;
    lastScrollTopRef.current = el.scrollTop;
  }, [windowStart, lastScrollTopRef]);

  // Anything that re-pins the chat to the bottom without a scroll (a session
  // reset, a hydrate, a project switch) also drops the reader's scrolled-up
  // state: a short new chat never scrolls, so no scroll event would.
  useLayoutEffect(() => {
    if (!stickToBottomRef.current) return;
    setFollowing(true);
    setSeenUpToId(null);
    setWindowStartId(null);
  }, [items, stickToBottomRef]);

  const jumpToBottom = useCallback(() => {
    stickToBottomRef.current = true;
    setFollowing(true);
    setSeenUpToId(null);
    setWindowStartId(null);
    maybeScrollToBottom();
  }, [stickToBottomRef, maybeScrollToBottom]);
  const jumpToNew = useCallback(() => {
    const el = scrollRef.current;
    const marker = newMarkerRef.current;
    const { items: all } = windowRef.current;
    setSeenUpToId(all[all.length - 1]?.id ?? null);
    if (!el || !marker) return;
    // Land with the first new row at the top, a little breathing room above.
    el.scrollTop += marker.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
  }, []);

  // Track the open question's place against the transcript viewport. Observed
  // rather than measured on scroll, so it also catches the agent's later output
  // pushing it up out of view. A band outside the mounted history window (older
  // pages are unmounted) has no element, so it counts as above.
  useEffect(() => {
    const root = scrollRef.current;
    if (!openAskPromptId || !root) {
      setAskPlace(null);
      return;
    }
    const band = root.querySelector(`.ask-band[data-ask-prompt="${CSS.escape(openAskPromptId)}"]`);
    if (!band) {
      setAskPlace("above");
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        const bounds = entry.rootBounds ?? root.getBoundingClientRect();
        setAskPlace(
          entry.isIntersecting
            ? "visible"
            : entry.boundingClientRect.top >= bounds.bottom
              ? "below"
              : "above",
        );
      },
      { root },
    );
    observer.observe(band);
    return () => observer.disconnect();
  }, [openAskPromptId, windowStart]);

  // "You have a new question": go to the open question, with a little room
  // above it, mounting its page of history first if it was unloaded.
  const jumpToAsk = useCallback(() => {
    const el = scrollRef.current;
    const askId = openAskId;
    const promptId = openAskPromptId;
    if (!el || askId === null || promptId === null) return;
    const selector = `.ask-band[data-ask-prompt="${CSS.escape(promptId)}"]`;
    // Reading it means leaving the bottom: stop following, and count what is
    // below it as already seen, so the "new chats" pill doesn't pop up too.
    stickToBottomRef.current = false;
    const { items: all } = windowRef.current;
    flushSync(() => {
      setFollowing(false);
      setSeenUpToId(all[all.length - 1]?.id ?? null);
      if (!el.querySelector(selector)) setWindowStartId(askId);
    });
    const band = el.querySelector(selector);
    if (!band) return;
    // The reply the question belongs to sits just above it: keep a line of it.
    el.scrollTop += band.getBoundingClientRect().top - el.getBoundingClientRect().top - 56;
    lastScrollTopRef.current = el.scrollTop;
  }, [openAskId, openAskPromptId, stickToBottomRef, lastScrollTopRef]);

  const { setDragOverActive } = useDragOverlay({ isFileDragOver, setIsFileDragOver });

  const insertDroppedFolderPaths = useCallback((paths: string[]): void => {
    if (paths.length === 0) return;
    const text = paths.join(" ");
    setInput((prev) => {
      if (!prev.trim()) return text;
      return `${prev}${/\s$/.test(prev) ? "" : " "}${text}`;
    });
    setEnhancement(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const showXpChip = useCallback((label: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    playSound("xp");
    setXpChips((chips) => [...chips.slice(-2), { id, label }]);
    window.setTimeout(() => {
      setXpChips((chips) => chips.filter((chip) => chip.id !== id));
    }, 1700);
  }, []);

  useEffect(() => {
    if (!progress) return;
    const previous = lastProgressXpRef.current;
    lastProgressXpRef.current = progress.xp;
    if (previous == null) return;
    const gained = progress.xp - previous;
    // Chip + sound only in the window whose run earned the XP — other windows
    // still receive the frame (badge/percent update) but stay quiet.
    if (gained > 0 && progress.origin) showXpChip(`+${gained} XP`);
  }, [progress, showXpChip]);

  useEffect(() => {
    if (!levelUp || !levelUpNonce) return;
    toast(`Rank up! → ${levelUp.rankName}`, "success", 5200);
    // Rank-up visuals show everywhere; the sound only plays in the earning window.
    if (levelUpOrigin) playSound("levelUp");
    setRankCelebrateNonce(levelUpNonce);
    const clearRank = window.setTimeout(() => setRankCelebrateNonce(null), 2400);

    const crossedTier = Math.floor((levelUp.from - 1) / 5) !== Math.floor((levelUp.to - 1) / 5);
    let clearConfetti = 0;
    if (crossedTier) {
      setConfettiNonce(levelUpNonce);
      clearConfetti = window.setTimeout(() => setConfettiNonce(null), 1900);
    }

    return () => {
      window.clearTimeout(clearRank);
      if (clearConfetti) window.clearTimeout(clearConfetti);
    };
  }, [levelUp, levelUpNonce, levelUpOrigin]);

  // Re-pin to the bottom before every paint — but only while pinned. The live
  // tool panel + activity bar (.liveregion) grow/shrink below the transcript as
  // tools run and finish; since the transcript is a flexible sibling, that
  // growth steals height from it and would leave the newest content (often the
  // just-sent user prompt) scrolled under the fold. Keying this layout effect on
  // the live-region's height inputs (tool feed, run state, done status) AND
  // `items` re-pins synchronously after layout but before paint, so the prompt
  // is never hidden. useLayoutEffect runs before paint, so this pass never
  // flashes; animated chrome growth is caught by the ResizeObserver below. The
  // stick-to-bottom gate keeps it from yanking the view away while the user is
  // scrolled up reading mid-stream.
  useLayoutEffect(() => {
    maybeScrollToBottom();
  }, [items, windowStart, liveToolFeed, running, doneStatus, queuedCount, maybeScrollToBottom]);

  // …and keep re-pinning while the chrome below the transcript ANIMATES its
  // height. The queued-message strip (`.queued-bar`) slides open over 260ms, the
  // attachment / referenced-file bars and the live tool panel do the same; every
  // frame of that animation steals a few more pixels from the transcript AFTER
  // the layout effect above has already run, which is why a just-queued user
  // bubble ends up sliding under the composer while a normal send (no strip, no
  // height animation) looks fine. A ResizeObserver on the transcript viewport
  // fires on each of those frames, so the newest row stays visible for the whole
  // transition. It complements the layout effect rather than replacing it: an RO
  // only fires when the VIEWPORT resizes, so content growth (streaming tokens,
  // images) still needs the effect above. Shrinking the viewport never fires a
  // scroll event (scrollTop stays valid), so the stick-to-bottom pin survives and
  // a user scrolled up reading is still left alone.
  //
  // Attached through a callback ref, not an effect on `scrollRef.current`: the
  // transcript unmounts whenever a picker/home view takes over the window, and a
  // mount-time effect would observe a stale (or null) node after it comes back.
  const transcriptRoRef = useRef<ResizeObserver | null>(null);
  const attachTranscript = useCallback(
    (el: HTMLDivElement | null) => {
      scrollRef.current = el;
      if (el) lastScrollTopRef.current = el.scrollTop;
      transcriptRoRef.current?.disconnect();
      transcriptRoRef.current = null;
      if (!el || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => maybeScrollToBottom());
      ro.observe(el);
      transcriptRoRef.current = ro;
    },
    [maybeScrollToBottom, lastScrollTopRef],
  );

  // Settle the scroll position after a session hydrates. The single layout-effect
  // scroll above runs the instant `items` is set, but the transcript keeps
  // growing afterward — web fonts swap in (FOUT reflows text taller), code blocks
  // and markdown finish laying out — which leaves the view pinned a little above
  // the true bottom. Re-pin across the next two frames and once fonts are ready,
  // gated on stick-to-bottom so it never yanks the view if the user scrolled up.
  useEffect(() => {
    if (!hydrated) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      maybeScrollToBottom();
      raf2 = requestAnimationFrame(maybeScrollToBottom);
    });
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) maybeScrollToBottom();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [hydrated, hydrateNonce, maybeScrollToBottom]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const windowFocused = useWindowFocused();
  const sendDisabled =
    attachmentsLoading ||
    (!input.trim() && attachments.length === 0 && mentionedPaths.length === 0);
  // Cosmetic work only belongs to a focused, visible, empty code composer.
  const animatePlaceholder =
    windowFocused && !needsProject && !showPicker && workspaceMode === "code" && input.length === 0;
  const inputPlaceholder = running
    ? isPhone()
      ? PHONE_RUNNING_INPUT_PLACEHOLDER
      : RUNNING_INPUT_PLACEHOLDER
    : workspaceMode === "motion"
      ? isPhone()
        ? "Describe a video"
        : "Describe a video, paste a link, or drop a PDF"
      : isPhone()
        ? PHONE_INPUT_PLACEHOLDER
        : workspaceMode === "chat"
          ? DEFAULT_INPUT_PLACEHOLDER
          : INPUT_PLACEHOLDERS[placeholderIndex % INPUT_PLACEHOLDERS.length]!;
  const setAnimatedPlaceholder = useCallback((text: string) => {
    displayPlaceholderRef.current = text;
    setDisplayPlaceholder(text);
  }, []);
  useEffect(() => {
    if (!animatePlaceholder) return;
    const id = window.setInterval(() => {
      setPlaceholderIndex((i) => i + 1);
    }, INPUT_PLACEHOLDER_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [animatePlaceholder]);
  useEffect(() => {
    if (!animatePlaceholder) {
      setAnimatedPlaceholder(inputPlaceholder);
      return;
    }
    if (displayPlaceholderRef.current === inputPlaceholder) return;

    let frame = 0;
    const id = window.setInterval(() => {
      frame += 1;
      const text =
        frame >= PLACEHOLDER_SHUFFLE_FRAMES
          ? inputPlaceholder
          : shufflePlaceholderFrame(inputPlaceholder, frame);
      setAnimatedPlaceholder(text);
      if (frame >= PLACEHOLDER_SHUFFLE_FRAMES) window.clearInterval(id);
    }, PLACEHOLDER_SHUFFLE_FRAME_MS);
    return () => window.clearInterval(id);
  }, [animatePlaceholder, inputPlaceholder, setAnimatedPlaceholder]);

  const { handleWindowDragEnter, handleWindowDragOver, handleWindowDragLeave, handleWindowDrop } =
    useWindowFileDrop({
      stageAttachments,
      attachmentGenerationRef,
      setDragOverActive,
      insertDroppedFolderPaths,
      addFiles,
    });

  // Keep the native window title aligned with the visible title-bar context.
  useEffect(() => {
    const fallbackTitle = workspaceProductName(workspaceMode, Boolean(state?.goal));
    const title =
      !needsProject && !showPicker && state?.goal
        ? `${state.goal.name} \u2502 ${fallbackTitle}`
        : !needsProject && !showPicker
          ? formatWorkspaceTitle(
              state?.cwd,
              state?.gitBranch,
              fallbackTitle,
              state?.gitDirtyFileCount,
              state?.gitHubIssues ?? null,
              state?.gitHubPRs ?? null,
            )
          : fallbackTitle;
    setWindowTitle(title);
  }, [
    needsProject,
    showPicker,
    state?.cwd,
    state?.gitBranch,
    state?.gitDirtyFileCount,
    state?.gitHubIssues,
    state?.gitHubPRs,
    state?.goal,
    workspaceMode,
  ]);

  // Auto-grow the chat textarea, keeping the transcript's scroll position
  // intact across the measurement (see composer-autosize.ts for why both
  // halves matter).
  const autosizeInput = useCallback(() => {
    autosizeComposer(inputRef.current, scrollRef.current, stickToBottomRef.current);
  }, [stickToBottomRef]);

  // useLayoutEffect (not useEffect) so the height is recomputed BEFORE the
  // browser paints. This matters most when the enhance animation tears down and
  // hands its multi-line text back to the textarea: with a post-paint effect the
  // textarea would flash at its default height for one frame, then resize — a
  // visible layout shift. Sizing pre-paint makes the handoff seamless.
  //
  // enhanceAnim is a dependency because the textarea is position:absolute during
  // the animation (stretched to the overlay's height), so a measurement taken
  // then is wrong; re-running once it clears sizes the now-in-flow textarea.
  useLayoutEffect(() => {
    autosizeInput();
  }, [input, enhanceAnim, autosizeInput]);

  // The height is only recomputed when `input` changes, so anything else that
  // re-wraps the draft leaves it stale until the next keystroke — the input
  // sitting at the wrong height and then settling as you type.
  //
  // Width is the recurring one: Cmd +/- zoom, a window resize, a sibling bar
  // appearing. Stale is worse than a jump here — overflow is pinned hidden below
  // the cap, so re-wrapped lines are clipped rather than scrollable. Only width
  // is acted on; reacting to height would feed our own resize back in as a loop.
  // Attached via a callback ref because the composer unmounts whenever a
  // picker/home view takes over the window.
  //
  // The resize runs on the next frame, not inside the callback: autosizing
  // changes this same textarea's height (and width, via is-multiline), and
  // resizing an observed element from its own callback leaves a notification
  // undelivered, which WebKit reports as "ResizeObserver loop completed with
  // undelivered notifications" on every send.
  const inputRoRef = useRef<{ observer: ResizeObserver; cancel: () => void } | null>(null);
  const attachInput = useCallback(
    (el: HTMLTextAreaElement | null) => {
      inputRef.current = el;
      // Turn off macOS inline predictive text in the composer. WebKit lays the
      // grey suggested words out INSIDE the textarea, so a suggestion that runs
      // past the line end adds a wrapped line to scrollHeight; the next
      // keystroke's autosize grows the box to fit it, and the box drops back the
      // moment the suggestion is dismissed. WKWebView shows these by default and
      // the configuration switch is unreliable, so use the HTML attribute
      // (WebKit 18+). Not in React's DOM types, hence setAttribute.
      el?.setAttribute("writingsuggestions", "false");
      inputRoRef.current?.observer.disconnect();
      inputRoRef.current?.cancel();
      inputRoRef.current = null;
      if (!el || typeof ResizeObserver === "undefined") return;
      let lastWidth = el.clientWidth;
      let frame = 0;
      const ro = new ResizeObserver(() => {
        const width = el.clientWidth;
        if (width === lastWidth) return;
        lastWidth = width;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          frame = 0;
          autosizeInput();
        });
      });
      ro.observe(el);
      inputRoRef.current = { observer: ro, cancel: () => cancelAnimationFrame(frame) };
    },
    [autosizeInput],
  );

  // Re-measure once font metrics are settled: an early draft (a restored one,
  // or fast typing right at launch) can be measured before the final face is
  // resolved, wrapping a line further and leaving the box a line too tall.
  // `ready` specifically: WebKit never dispatches `loadingdone`, so a listener
  // there would be dead code.
  useEffect(() => {
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) autosizeInput();
    });
    return () => {
      cancelled = true;
    };
  }, [autosizeInput]);

  // Keyboard shortcuts (window-shortcuts.ts lists them), handled here only:
  // this runs on every screen, the pickers included.
  // kleio: Cmd/Ctrl + Shift + K opens the remote-host pane (registration 3/3).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const shortcut = windowShortcut(e, { kleioActive: kleioActiveRef.current });
      if (!shortcut) return;
      e.preventDefault();
      switch (shortcut.kind) {
        case "new-window":
          void newWindow();
          return;
        case "cycle-windows":
          void focusWindowByOffset(shortcut.offset);
          return;
        case "arrange-windows":
          void arrangeAllWindows();
          return;
        case "remote-host":
          setShowKleioRemote(true);
          return;
        case "specialists":
          if (homeShortcuts.current?.specialists === false) return;
          setShowKleioOverlay(true);
          return;
        case "talk":
          if (homeShortcuts.current?.voice === false) return;
          void talkToKleio();
          return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { windowIndex, windowTotal, isThisFocused } = useWindowOrder(inputRef);

  // Every run of a started goal, for its finish card. The event hook reports
  // each run as it ends; only a started goal's are kept (the newest 200).
  const [goalRuns, setGoalRuns] = useState<readonly (RunEnd & { readonly goalId: string })[]>([]);
  // The finish the goal's bar is showing, for the Workers view's finale.
  const [goalFinish, setGoalFinish] = useState<GoalFinish | null>(null);
  const goalRunTargetRef = useRef<string | null>(null);
  const recordGoalRun = useCallback((run: RunEnd) => {
    const goalId = goalRunTargetRef.current;
    if (goalId) setGoalRuns((runs) => [...runs, { ...run, goalId }].slice(-200));
  }, []);

  // A goal cut off by a daemon restart (found on reconnect) carries on, or
  // asks its briefing question again. The sidecar ignores it when nothing was
  // cut off or a run is already going.
  const resumeCutOffGoal = useCallback(() => {
    void resumeGoal().catch((e: unknown) =>
      toast(
        `Couldn't pick the goal back up: ${e instanceof Error ? e.message : String(e)}`,
        "error",
      ),
    );
  }, []);

  // Build-session SSE handling + assistant-streaming helpers live in the
  // useAgentEvents hook (mirrors useKenMentor). It owns the event machine's
  // private refs + the streaming helpers; App keeps owning the build-session
  // state (its render + other handlers use it) and passes the setters +
  // cross-cutting refs in. App consumes `handleEvent` (for the SSE subscription)
  // and the two helpers it still calls directly (`pushItem`, `endStreamingText`).
  const { handleEvent, pushItem, endStreamingText } = useAgentEvents({
    setItems,
    nextId,
    handleKenEvent,
    handleAutopilotEvent,
    handleActivityEvent,
    setState,
    setTasks,
    setProjectTasks,
    setStatus,
    setRunning,
    setLiveToolFeed,
    setContextTokens,
    setDoneStatus,
    setPlanTotal,
    setPlanDone,
    setPlanReview,
    setQueuedCount,
    setQueuedMessages,
    setAttachments: clearAttachments,
    setCommands,
    setModels,
    stateRef,
    planDoneRef,
    planTotalRef,
    planReviewPathRef,
    pendingPlanTotalRef,
    stickToBottomRef,
    onGoalNeedsResume: resumeCutOffGoal,
    onRunEnd: recordGoalRun,
    liveText,
  });

  // kleio: the host's engine restarted and this window's session was started
  // again from its conversation (Rust: window-session-renewed). The reply that
  // was running is gone: clear the run, read the transcript again (the engine
  // adds its own "A run was interrupted" row), and let every page read again.
  const restartNoteRef = useRef<{ words: string; draft: string } | null>(null);
  const hostLabelRef = useRef("your host");
  hostLabelRef.current = kleioRemote.status?.active?.host
    ? shortHost(kleioRemote.status.active.host)
    : "your host";
  useEffect(
    () =>
      onSessionRenewed(() => {
        setRunning(false);
        setState((previous) =>
          previous ? { ...previous, running: false, runState: "idle" } : previous,
        );
        setLiveToolFeed([]);
        endStreamingText();
        setHydrateNonce((n) => n + 1);
        setHomeRefreshSignal((n) => n + 1);
      }),
    [endStreamingText, setHomeRefreshSignal],
  );
  // A send or Stop that met the forgotten session: say so once the transcript
  // is back (it replaces what is shown), and put the message back to send again.
  const showRestartNote = useCallback((): void => {
    const note = restartNoteRef.current;
    if (!note) return;
    restartNoteRef.current = null;
    pushItem({ kind: "info", id: nextId(), text: note.words });
    if (note.draft) setInput((current) => (current.trim() ? current : note.draft));
  }, [pushItem]);
  restartedRef.current = (draft: string): void => {
    const pending = restartNoteRef.current;
    restartNoteRef.current = {
      words: `Kleio restarted on ${hostLabelRef.current}. Send it again.`,
      draft: draft || (pending?.draft ?? ""),
    };
    setRunning(false);
    setStatus("ready");
    // No renewal after a while (the host is still starting): say it anyway.
    void whenSessionRenewed(30_000).then((renewed) => {
      if (!renewed) showRestartNote();
    });
  };

  // Run the connect/ready flow against the current sidecar and hydrate state,
  // models, and commands. Re-invoked after a project switch respawns the
  // sidecar (its port changes, so we re-wait for readiness).
  const hydrate = useCallback(async (): Promise<void> => {
    const generation = ++hydrateGenerationRef.current;
    readyRef.current = false;
    setHydrated(false);
    setLiveFromId(Number.POSITIVE_INFINITY);
    setStatus("connecting to agent\u2026");
    try {
      await waitForReady();
      readyRef.current = true;
      setStartFails(0);
      const st = await getState().catch(() => null);
      if (st) {
        setState(st);
        for (const message of takeNewBlockedSkillMessages(st.blockedSkills, localStorage)) {
          toast(message, "warning", 8000);
        }
        for (const message of takeNewSecurityNotices(st.installedThreats, localStorage)) {
          toast(message, "warning", 12000);
        }
        setRunning(st.running);
        setStatus(st.runState === "cancelling" ? "cancelling..." : "ready");
      }
      // kleio: opened mid-reply — reload once it finishes (phone-lifecycle.ts).
      needsRehydrate(rehydrateMemoryRef.current, { kind: "hydrated", running: !!st?.running });
      // Retries: this is the only unprompted model load, and an empty list
      // disables the picker for the whole session (see loadModelsWithRetry).
      // Deliberately NOT awaited — nothing below needs the list, and blocking on
      // the backoff would hold the transcript behind up to ~4s of retries on
      // exactly the slow-booting machines the retry exists for. The picker
      // fills itself in when an answer arrives, unless this hydrate has since
      // been superseded (project switch) — then the old sidecar's answer is
      // dropped rather than overwriting the new project's picker.
      void loadModelsInto(listModels, setModels, () => hydrateGenerationRef.current !== generation);
      const cmds = await listCommands();
      if (cmds.length > 0) setCommands(cmds);
      // Project task list for the Tasks modal + nav button.
      setProjectTasks(await listTasks());
      // Hydrate the transcript when resuming an existing session — the webview
      // only sees live SSE events, so past messages must be fetched explicitly.
      const history = await listHistory(st?.historyImageRefs === true);
      if (history.length > 0) {
        // A freshly hydrated session lands at the bottom (newest message).
        stickToBottomRef.current = true;
        // Seed ↑/↓ recall from the resumed prompts (chronological), so history
        // works after reopening a session — not just within the live one. App-
        // button prompts (shimmer labels) weren't typed by the user, so skip
        // them; everything else the user actually entered is included.
        promptHistoryRef.current = history
          .filter((h) => h.role === "user" && !(!h.command && recoverPromptLabel(h.text)))
          .map((h) => {
            const parsed = !h.command ? parseReferencedFiles(h.text) : null;
            return (parsed ? parsed.text : h.text).trim();
          })
          .filter((t, i, a) => t.length > 0 && a[i - 1] !== t);
        // A reloaded transcript gives every worker a new row key; the goal
        // bar's tally starts again from it.
        setTranscriptEpoch((epoch) => epoch + 1);
        // The transcript is being replaced. A reply still streaming (a chat
        // reopened mid-reply on the iPhone) must start a fresh bubble here, not
        // keep appending to a message that no longer exists — that silently
        // dropped every live chunk until the reply finished.
        endStreamingText();
        setItems(
          collapseSecurityRows(
            history.map((h): Item => {
              // Tool-produced images (screenshots, generate_image) — reconstructed
              // from persisted ImageContent blocks, downsampled by the sidecar.
              if (h.toolImages && h.toolImages.length > 0)
                return {
                  kind: "images",
                  id: nextId(),
                  images: h.toolImages.map((img) => ({
                    src: img.src,
                    ref: img.ref,
                    width: img.width,
                    height: img.height,
                    path: img.path,
                  })),
                };
              // Sub-agent delegation group — reconstructed from persisted tool_call
              // + tool_result pairing. toolUseCount/activities aren't persisted, so
              // the resumed feed shows agent name + status only.
              if (h.subagentGroup && h.subagentGroup.length > 0)
                return {
                  kind: "subagent_group",
                  id: nextId(),
                  agents: h.subagentGroup.map((a, i) => ({
                    toolCallId: `history-${i}`,
                    agentName: a.agentName,
                    ...(a.agentType ? { agentType: a.agentType } : {}),
                    ...(a.task ? { task: a.task } : {}),
                    status: a.status,
                    activities: [],
                    toolUseCount: a.toolUseCount,
                    tokenUsage: { input: 0, output: 0 },
                  })),
                };
              if (h.hook) return { kind: "hook", id: nextId(), hook: h.hook };
              // A resumed compacted session shows the quiet compaction notice in
              // place of the raw summary body (counts aren't persisted).
              if (h.compacted)
                return {
                  kind: "compaction",
                  id: nextId(),
                  status: "done",
                  originalCount: h.compactionCounts?.originalCount,
                  newCount: h.compactionCounts?.newCount,
                };
              // Persisted display-only markers: plan-mode banner, task header,
              // error rows, and the video-capability info row — all rendered
              // identically to their live counterparts.
              if (h.plan) return { kind: "plan", id: nextId(), reason: h.plan.reason };
              if (h.task) return { kind: "task", id: nextId(), title: h.task.title };
              if (h.error) {
                return {
                  kind: "error",
                  id: nextId(),
                  ...readChatError({ ...h.error }, h.error.scope, true),
                };
              }
              if (h.security)
                return {
                  kind: "security",
                  id: nextId(),
                  rule: h.security.rule,
                  target: h.security.target,
                };
              if (h.infoKind === "video_warning")
                return { kind: "info", id: nextId(), text: VIDEO_CAPABILITY_WARNING };
              // Ken "Send to GG Coder" prompts: restore the shimmer label, not the
              // full prompt body (matches live).
              if (h.kenSent && h.role === "user")
                return { kind: "user", id: nextId(), text: h.text, kenSent: true };
              // Persisted Ken (mentor) turns: his reply restores as a Ken bubble,
              // the `@Ken` question as a Ken-tinted user bubble (matches live).
              if (h.ken && h.role === "assistant")
                return { kind: "ken", id: nextId(), text: h.text };
              if (h.ken && h.role === "user")
                return { kind: "user", id: nextId(), text: h.text, ken: true };
              // Persisted autopilot verdict marker: render identically to the
              // live item so a resumed session never shows the raw verdict text
              // (e.g. "ALL_CLEAR") the model actually replied with.
              if (h.autopilot)
                return {
                  kind: "autopilot",
                  id: nextId(),
                  phase: h.autopilot.phase,
                  reason: h.autopilot.reason,
                  body: h.autopilot.body,
                  copySeed: h.autopilot.copySeed,
                };
              if (h.role !== "user") return { kind: h.role, id: nextId(), text: h.text };
              // App-button prompts (e.g. "Initialize Git") were shown live as a
              // friendly shimmer label, not the expanded body. The label is
              // webview-only, so recover it from the restored prompt text. Slash
              // commands are already collapsed to `/name` by the sidecar (h.command).
              const label = !h.command ? recoverPromptLabel(h.text) : null;
              // Recover @-referenced files appended to the prompt so resumed
              // sessions show the same file chips (and clean text) as when sent.
              const parsed = !h.command && label === null ? parseReferencedFiles(h.text) : null;
              return {
                kind: "user",
                id: nextId(),
                text: parsed ? parsed.text : h.text,
                command: h.command || label !== null,
                ...(label !== null ? { label } : {}),
                images: h.images && h.images.length > 0 ? h.images : undefined,
                ...(parsed && parsed.files.length > 0 ? { files: parsed.files } : {}),
                ...(h.enhancements && h.enhancements.length > 0
                  ? { enhancements: h.enhancements }
                  : {}),
              };
            }),
          ),
        );
      }
      // Questions still parked on the user (e.g. a chat opened from an
      // ask_user push) re-show their band below the restored transcript.
      if (st?.pendingAsks?.length) {
        const pending = st.pendingAsks;
        setItems((prev) =>
          appendPendingAsks(prev, pending, (prompt) => ({
            kind: "ask",
            id: nextId(),
            prompt,
            // Past its soft deadline: the agent went on, an answer still lands late.
            ...((prompt as { deferred?: unknown }).deferred === true ? { deferred: true } : {}),
          })),
        );
      }
      // A goal's coordinator speaks first: the sidecar starts its reply once,
      // the first time the new goal is opened, and streams it like any turn.
      if (st?.goal?.needsKickoff && hydrateGenerationRef.current === generation) {
        void kickoffGoal().catch((e: unknown) =>
          toast(
            `Couldn't start the goal's first reply: ${e instanceof Error ? e.message : String(e)}`,
            "error",
          ),
        );
      }
      // A goal cut off mid-work (the app closed while it worked) carries on
      // by itself when its window opens again.
      if (st?.goal?.needsResume && hydrateGenerationRef.current === generation) {
        void resumeGoal().catch((e: unknown) =>
          toast(
            `Couldn't pick the goal back up: ${e instanceof Error ? e.message : String(e)}`,
            "error",
          ),
        );
      }
    } catch (err) {
      setStatus(`agent failed to start: ${err instanceof Error ? err.message : String(err)}`);
      setStartFails((n) => n + 1);
    } finally {
      // Reveal the footer + chrome now that everything we know about the
      // session is in hand — one fade-in, no staggered reflow.
      setLiveFromId(idSeq + 1);
      setHydrated(true);
    }
  }, [endStreamingText, stickToBottomRef]);

  useEffect(() => {
    const unsub = subscribe(handleEvent);
    return () => unsub();
  }, [handleEvent]);

  // Desktop: a question arriving while this window is in the background gets a
  // native notification (clicking it brings the app forward). The iPhone is
  // told by the host's push instead.
  useEffect(
    () =>
      subscribe((e) => {
        if (e.type !== "ask_user" || isPhone() || document.hasFocus()) return;
        if (!isAskUserPrompt(e.data)) return;
        const { title, body } = askNotificationText(e.data);
        void notifyAskUser(title, body).catch(() => {});
      }),
    [],
  );

  // kleio: re-read the transcript from the host when it could not replay
  // everything this window missed, or when a reply that was already running
  // when the chat opened finishes (see phone-lifecycle.ts).
  useEffect(
    () =>
      subscribe((e) => {
        if (needsRehydrate(rehydrateMemoryRef.current, { kind: "event", type: e.type })) {
          setHydrateNonce((n) => n + 1);
        }
      }),
    [],
  );
  useEffect(() => {
    if (needsRehydrate(rehydrateMemoryRef.current, { kind: "running", running })) {
      setHydrateNonce((n) => n + 1);
    }
  }, [running]);

  // Boot-time/reload workspace recovery: Rust keeps THIS window's active target
  // for its lifetime. A restored app launch and a WebKit content-process reload
  // therefore both hydrate straight back into the existing daemon session.
  useEffect(() => {
    void restoreTarget()
      .then((target) => {
        if (target) {
          setWorkspaceMode(target.mode);
          // No crossfade on boot: there's no previous screen to fade from.
          resetForChosenProject();
        } else if (
          // kleio: a new device opens on Setup once after pairing — main window
          // only, and only if nothing (a restored workspace, a notification
          // tap, a tray intent) has already taken this window off Home.
          entryViewRef.current === "home" &&
          shouldOpenSetup(localStorageOrNull(), isSecondaryWindow)
        ) {
          setSettingsTab("setup");
          setEntryView("settings");
        }
      })
      .finally(() => setRestoreChecked(true));
    // Mount-only: the native target remains stable for this window's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Only the main window auto-connects to its default project. Secondary
    // (project-*) windows show the picker first and connect on selection.
    // hydrateNonce forces a re-run when re-selecting a session in an already-
    // connected window (needsProject stays false there).
    if (!needsProject) void hydrate();
  }, [needsProject, hydrate, hydrateNonce]);
  // After the renewal's hydrate: the restart note lands below the transcript.
  useEffect(() => {
    if (hydrated) showRestartNote();
  }, [hydrated, showRestartNote]);

  // Read again when they are looked at: the agent may just have added one.
  const readTasks = useCallback(() => {
    void listTasks().then(setProjectTasks);
  }, []);

  const refreshChecklist = useCallback(
    async (completed?: {
      id: string;
      checkedAt: string | null;
      expectsRecord: boolean;
    }): Promise<void> => {
      const fetchId = ++checklistFetchRef.current;
      const snapshot = await getChecklist();
      if (fetchId !== checklistFetchRef.current) return;
      setChecklistLoad(snapshot ? { kind: "ready", snapshot } : { kind: "error" });
      if (snapshot) {
        setChecklistNotice((previous) => {
          const notice = completed?.expectsRecord
            ? {
                id: completed.id,
                checkedAt: completed.checkedAt,
                message: "No result recorded. View the conversation for details.",
              }
            : previous;
          if (!notice) return null;
          const checkedAt = snapshot.items.find((item) => item.id === notice.id)?.checkedAt;
          return checkedAt && checkedAt !== notice.checkedAt ? null : notice;
        });
      }
    },
    [],
  );
  const lookAtChecklist = useCallback(
    (shown: boolean) => {
      setShowChecklist(shown);
      if (shown) void refreshChecklist();
    },
    [refreshChecklist],
  );
  // Refresh from the record, not from an assistant's claim of success. This also
  // picks up checks recorded during ordinary chat while this view is open.
  useEffect(
    () =>
      subscribe((event) => {
        if (event.type !== "run_end") return;
        setRunsEnded((n) => n + 1);
        const completed = checklistRunRef.current;
        checklistRunRef.current = null;
        setChecklistRunId(null);
        if (showChecklist || completed) void refreshChecklist(completed ?? undefined);
      }),
    [showChecklist, refreshChecklist],
  );
  useEffect(
    () => () => {
      checklistFetchRef.current++;
      checklistRunRef.current = null;
    },
    [],
  );

  // Run a single task: the sidecar opens a fresh session and streams progress
  // back (session_reset → task_start → run_start/…/run_end).
  const handleRunTask = useCallback((id: string) => {
    void runTask(id);
  }, []);

  // Run every pending task sequentially (a fresh session each), in order.
  const handleRunAllTasks = useCallback(() => {
    void runAllTasks();
  }, []);

  const handleDeleteTask = useCallback((id: string) => {
    void deleteTask(id).then(setProjectTasks);
  }, []);

  const { notes, handleNotesChange } = useProjectNotes(state);

  // Pin Ken to a model (or null → clear the pin, follow GG Coder). The
  // sidecar's ken_model_change broadcast updates state; the .then is just a
  // faster local echo of the same payload.
  function onSelectKenModel(modelId: string | null): void {
    if (state && modelId !== null && state.kenModelOverride && modelId === state.kenModel) return;
    if (state && modelId === null && !state.kenModelOverride) return;
    void switchKenModel(modelId).then((res) => {
      if (res) {
        setState((s) =>
          s
            ? {
                ...s,
                kenProvider: res.kenProvider,
                kenModel: res.kenModel,
                kenModelOverride: res.kenModelOverride,
              }
            : s,
        );
      }
    });
  }

  // Re-read the slash commands: each workspace root brings its own
  // `.gg/commands` (a goal's attached repos, `/add-dir`). An answer from a
  // superseded hydrate (project switch) is dropped.
  const refreshCommands = useCallback((): void => {
    const generation = hydrateGenerationRef.current;
    void listCommands().then((cmds) => {
      if (hydrateGenerationRef.current === generation && cmds.length > 0) setCommands(cmds);
    });
  }, []);
  // Roots added or removed mid-session (they arrive with the footer extras).
  const rootsKey = (state?.additionalRoots ?? []).join("\n");
  const rootsSeenRef = useRef(rootsKey);
  useEffect(() => {
    if (!hydrated || rootsSeenRef.current === rootsKey) return;
    rootsSeenRef.current = rootsKey;
    refreshCommands();
  }, [hydrated, rootsKey, refreshCommands]);

  // A Goal window's workers: the model they run on (null follows the coordinator).
  function onSelectCritterModel(modelId: string | null): void {
    const current = state?.goal?.critterModel ?? null;
    if (modelId === current) return;
    void setCritterModel(modelId)
      .then((res) => {
        setState((s) =>
          s?.goal ? { ...s, goal: { ...s.goal, critterModel: res.critterModel } } : s,
        );
      })
      .catch((e: unknown) =>
        // Otherwise the picker just snaps back and the click looks ignored.
        toast(e instanceof Error ? e.message : String(e), "error"),
      );
  }

  function onSelectModel(modelId: string, options?: { confirmPaid?: boolean }): void {
    if (state && modelId === state.model) return;
    void switchModel(modelId, options).then((res) => {
      if (isSwitchModelError(res)) {
        // The sidecar refuses with a reason worth reading ("Ollama isn't
        // running at …", "has no tool calling"). Show it — otherwise the
        // picker just snaps back with no explanation.
        toast(res.error, "error");
        return;
      }
      // Sakana Fugu easter egg: blow the fugu horn when a Fugu model is picked.
      if (res.model.startsWith("fugu")) playSound("fugu");
      setState((s) =>
        s
          ? {
              ...s,
              provider: res.provider,
              model: res.model,
              thinkingLevel: res.thinkingLevel,
              requiresThinking: res.requiresThinking,
              supportedThinkingLevels: res.supportedThinkingLevels,
            }
          : s,
      );
    });
  }

  const [thinkingLevel, setThinkingLevel] = useThinkingLevel(state?.thinkingLevel ?? null, {
    onSet: (level) => setState((s) => (s ? { ...s, thinkingLevel: level } : s)),
    onFail: () => toast("That thinking level could not be set for this model", "error"),
  });
  const sessionSwitches = useSessionSwitches({
    state,
    setState,
    busy: running || autopilotReviewing,
    onAutopilot: (on) => setKenPowerBanner(on ? "on" : "off"),
  });

  // Context-window usage percentage for the footer meter. 0 (hidden) until we
  // have both a window size and a real token reading from a completed turn.
  const contextPct =
    state?.contextWindow && contextTokens > 0
      ? Math.min(100, Math.round((contextTokens / state.contextWindow) * 100))
      : 0;

  // Workflow commands matching the current `/prefix` (only while the input is a
  // single `/token` with no space yet). Empty when not in slash mode.
  const slashQuery =
    input.startsWith("/") && !input.includes(" ") ? input.slice(1).toLowerCase() : null;
  // `/schedule ` (past the command token) swaps the palette for the argument
  // hint. An invalid draft is blocked from being sent to the agent.
  const scheduleDraft = isScheduleDraft(input);
  const scheduleParse = scheduleDraft ? parseScheduleCommand(input) : null;
  // Drives the composer's invalid affordance; submit() enforces the block.
  const scheduleInvalid = scheduleParse !== null && !scheduleParse.ok;
  // `/schedule` is handled entirely in the webview (it registers a timer rather
  // than prompting the agent), so the sidecar's registry never lists it. Inject
  // it here or it would be undiscoverable — typing `/sch` would show nothing.
  // `/setup-commit` is only for an older sidecar without `/commit`.
  const hasCommit = commands.some((c) => c.name === "commit");
  const menuCommands = [SCHEDULE_COMMAND, ...commands].filter(
    (c) => !hasCommit || c.name !== "setup-commit",
  );
  const slashMatches =
    slashQuery !== null
      ? menuCommands.filter(
          (c) =>
            c.name.toLowerCase().startsWith(slashQuery) ||
            c.aliases.some((a) => a.toLowerCase().startsWith(slashQuery)),
        )
      : [];
  const slashOpen = slashMatches.length > 0;
  // Clamp so a shrinking match list never points past the end.
  const clampedSlashIndex = slashMatches.length > 0 ? slashIndex % slashMatches.length : 0;

  // The helper trigger (`@help`, or the old `@helper`, `@muse` and `@ken`) addresses the mentor agent,
  // not a file. When the input leads with it (case-insensitive, word-boundary so
  // `@helperum.ts` still picks files), the file picker is suppressed and the token
  // shimmers in Ken's color, so it's obvious where the message goes.
  const kenActive = workspaceMode === "code" && addressesHelper(input);
  // Split the input for the highlight overlay: any leading whitespace, the token
  // (preserving the user's casing), then the rest. Only the token shimmers;
  // lead+rest render in the normal input color.
  const kenInputParts = helperTokenParts(input);
  // The question a helper-addressed draft asks (null for a draft to the coder).
  // submit() routes on it, and mid-run it keeps the round button on Send. So
  // does any draft on the iPhone, where the button is how a message queues.
  const helperAsk = workspaceMode === "code" ? helperQuestion(input) : null;
  const composerAction = composerButtonAction(running, helperAsk, isPhone() && !sendDisabled);
  // `@`-mention picker: open whenever a mention token is active and the search
  // returned at least one file. Clamp the highlighted row to the result count.
  // Never open while the helper token leads the draft: it addresses Ken, not a file.
  const mentionOpen = mention !== null && fileMatches.length > 0 && !kenActive;
  const clampedFileIndex = fileMatches.length > 0 ? fileIndex % fileMatches.length : 0;

  // True when `text` is a known workflow command invocation (first token).
  function isWorkflowCommand(text: string): boolean {
    if (!text.startsWith("/")) return false;
    const name = text.slice(1).split(" ")[0]?.toLowerCase() ?? "";
    return commands.some(
      (c) => c.name.toLowerCase() === name || c.aliases.some((a) => a.toLowerCase() === name),
    );
  }

  // Until the project is a git repo, setting up commits is pointless — offer
  // "Initialize Git" first (modal collects visibility + repo name, then drives
  // the agent). isGitRepo can be undefined on older sidecars / before hydrate;
  // only treat an explicit `false` as "not a repo".
  const needsGitInit = state?.isGitRepo === false;
  // Default repo name = the project folder name.
  const defaultRepoName = (state?.cwd ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";

  /** Put text in the composer with the caret at the end, ready to finish and send. */
  function fillComposer(text: string): void {
    setInput(text);
    setCaret(text.length);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }

  /**
   * Fill the interval slot from a preset chip. Replaces an existing interval
   * rather than appending, so clicking `1h` after `15m` swaps it instead of
   * producing a second bar. Keeps focus in the composer so typing continues.
   */
  function fillScheduleInterval(preset: string): void {
    const { text, caret: caretAt } = withInterval(input, preset);
    setInput(text);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caretAt, caretAt);
      setCaret(caretAt);
    });
  }

  /** Ordered queue events own both pending rows and cancelled transcript bubbles. */
  function handleCancelQueued(id: string): void {
    void cancelQueued(id);
  }

  /** A command chosen from the button: what is already typed follows it. */
  function pickCommand(cmd: SlashCommand): void {
    if (cmd.name === "add-dir" || cmd.name === "remove-dir") {
      void pickWorkspaceDirectory(cmd.name);
      return;
    }
    fillComposer(`/${cmd.name} ${input.startsWith("/") ? "" : input}`);
  }

  function mentionFile(file: FileHit): void {
    setMentionedPaths((prev) => (prev.includes(file.path) ? prev : [...prev, file.path]));
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function pickSlashCommand(cmd: SlashCommand): void {
    if (cmd.name === "add-dir" || cmd.name === "remove-dir") {
      setInput("");
      setSlashIndex(0);
      void pickWorkspaceDirectory(cmd.name);
      return;
    }

    // Fill the input with the command; the user can add args or press Enter.
    const next = `/${cmd.name} `;
    setInput(next);
    setSlashIndex(0);
    // Keep the caret state in sync with the filled text, so an argument hint
    // (e.g. `/schedule`) highlights the right slot instead of a stale offset.
    setCaret(next.length);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function pickWorkspaceDirectory(command: "add-dir" | "remove-dir"): Promise<void> {
    // kleio: /remove-dir can only drop a folder this session added, so it picks
    // from those, here or on a Kleio host alike, instead of opening a dialog.
    if (command === "remove-dir") {
      if ((state?.additionalRoots ?? []).length === 0) {
        pushItem({ kind: "info", id: nextId(), text: NO_FOLDERS_TO_REMOVE });
        return;
      }
      setDirPicker("remove-dir");
      return;
    }
    // kleio: paired with a Kleio host, the session runs on the host's disk,
    // which this device's folder dialog can't see. List the host's folders
    // instead, as ProjectPicker's Open existing does.
    if (kleioRemote.status?.active?.host) {
      setDirPicker("add-dir");
      return;
    }
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Add project folder to workspace",
    });
    if (typeof selected !== "string") return;
    submitText(`/add-dir ${selected}`, "/add-dir");
  }

  // Detect an active `@`-mention token at the caret: a `@` that starts at a word
  // boundary with no whitespace between it and the caret. Returns the query text
  // after `@` and the `@`'s index, or null when not in a mention.
  function detectMention(text: string, caret: number): { query: string; start: number } | null {
    const before = text.slice(0, caret);
    const at = before.lastIndexOf("@");
    if (at < 0) return null;
    // Must start at the line start or after whitespace.
    const prev = at > 0 ? before[at - 1] : " ";
    if (prev !== undefined && !/\s/.test(prev)) return null;
    const query = before.slice(at + 1);
    // A space ends the token — no mention once the path is followed by a space.
    if (/\s/.test(query)) return null;
    return { query, start: at };
  }

  // Sync the mention picker to the current input + caret on every change.
  function updateMention(text: string, caret: number): void {
    setMention(detectMention(text, caret));
  }

  // Debounced file search whenever the active mention query changes. Skipped
  // while the helper token leads the draft, so typing `@help` never spawns a
  // file lookup or picker.
  useEffect(() => {
    if (mention === null || kenActive) {
      setFileMatches([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      void searchFiles(mention.query).then((files) => {
        if (!cancelled) {
          setFileMatches(files);
          setFileIndex(0);
        }
      });
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [mention, kenActive]);

  // Pick a file: drop the typed `@query` from the input, add the file as a chip
  // (deduped), and restore the caret where the token was. The path lives in chip
  // state, never in the textarea text.
  function pickMentionFile(file: FileHit): void {
    if (mention === null) return;
    const el = inputRef.current;
    const caret = el?.selectionStart ?? input.length;
    const head = input.slice(0, mention.start);
    const tail = input.slice(caret);
    const next = head + tail;
    setInput(next);
    setMentionedPaths((prev) => (prev.includes(file.path) ? prev : [...prev, file.path]));
    setMention(null);
    setFileMatches([]);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(head.length, head.length);
    });
  }

  // Drop a referenced-file chip.
  function removeMentionChip(p: string): void {
    setMentionedPaths((prev) => prev.filter((x) => x !== p));
  }

  // Submit arbitrary text as if typed + entered. Shared by the input, the
  // top-right commit button, and the workspace directory picker. `label` shows
  // a friendly shimmer phrase in the transcript while the full `text` is still
  // sent to the agent.
  //
  // `keepInput` is for sends the user did not initiate right now — a scheduled
  // prompt firing on its interval. Those must NOT clear the composer, or a
  // schedule that comes due mid-sentence deletes what the user was typing.
  //
  // `onError` hears a send the agent refused; the return says whether it was sent.
  function submitText(
    text: string,
    label?: string,
    opts?: { keepInput?: boolean; onError?: (error: unknown) => void },
  ): boolean {
    const trimmed = text.trim();
    // Mid-run this QUEUES as steering, exactly like a typed message (see
    // submit()): the sidecar injects it into the running loop. Dropping it
    // instead would be silent — the folder picker especially, which gives no
    // hint that the directory you just chose went nowhere.
    const disposition = submitDisposition(trimmed, readyRef.current, running);
    if (disposition === "ignore") return false;
    // A send that supersedes an open question is consumed the moment it lands
    // (the sidecar releases the parked call), so it must not wear the queued
    // look for the one frame before that, nor open the queued strip below the
    // transcript — see showsQueuedBubble / withoutSupersedingMessage.
    const supersedesQuestion = hasOpenAsk();
    const queued = showsQueuedBubble(disposition, supersedesQuestion);
    if (disposition === "queue" && supersedesQuestion) noteSupersedingSend(trimmed);
    dismissOpenAsks();
    // A user send always re-pins to the bottom — they want to see their message.
    stickToBottomRef.current = true;
    pushItem({
      kind: "user",
      id: nextId(),
      text: trimmed,
      command: label !== undefined || isWorkflowCommand(trimmed),
      ...(label !== undefined ? { label } : {}),
      ...(queued ? { queued: true } : {}),
    });
    if (!opts?.keepInput) {
      clearSent();
      setSlashIndex(0);
    }
    if (disposition !== "queue") endStreamingText();
    const sent = sendPrompt(trimmed);
    if (opts?.onError) void sent.catch(opts.onError);
    else void sent;
    return true;
  }

  // Scheduled prompts fire from a ticker that is set up once, so it can't close
  // over this render's `submitText`. The ref keeps the ticker pointed at the
  // current one without re-creating the interval on every render.
  const submitTextRef = useRef(submitText);
  submitTextRef.current = submitText;

  // The draft is left alone. Agent setup runs the existing
  // /init workflow; audits require a recorded result, never an inferred pass.
  function handleRunChecklistItem(item: ChecklistEntry): void {
    const setup = item.id === "agent-setup";
    const prompt = setup ? "/init" : item.runPrompt;
    if (prompt === null || running || checklistRunRef.current || !readyRef.current) return;
    const run = { id: item.id, checkedAt: item.checkedAt, expectsRecord: !setup };
    checklistRunRef.current = run;
    setChecklistRunId(item.id);
    setChecklistNotice(null);
    const failed = (): void => {
      if (checklistRunRef.current !== run) return;
      checklistRunRef.current = null;
      setChecklistRunId(null);
      setChecklistNotice({
        id: item.id,
        checkedAt: item.checkedAt,
        message: setup
          ? "Couldn't start /init. Try again."
          : "Couldn't start this check. Try again.",
      });
    };
    const sent = submitText(prompt, setup ? "/init" : `Checking ${item.title}`, {
      keepInput: true,
      onError: failed,
    });
    if (!sent) failed();
  }

  // A question whose answer the user chose to TYPE rather than click. The next
  // composer submit belongs to it, not to a new prompt.
  const typingAskRef = useRef<{ itemId: number; promptId: string; questionId: string } | null>(
    null,
  );

  // Is a question still waiting on the user? Checked at send time only — the
  // transcript can run to thousands of rows, so this must not scan on every
  // keystroke-driven render.
  function hasOpenAsk(): boolean {
    return items.some((it) => it.kind === "ask" && it.sent !== true && it.cancelled !== true);
  }

  // A prompt sent while a question band is open supersedes it: the user chose
  // to say something else entirely. The sidecar releases the parked tool call
  // when that prompt lands, so the band can never be answered again — drop it
  // instead of leaving dead buttons in the transcript.
  const dismissOpenAsks = useCallback(() => {
    setItems(dropSupersededAsks);
    typingAskRef.current = null;
  }, [setItems]);

  // Text of the prompt that superseded a question and is now briefly sitting in
  // the sidecar's steering queue. Kept out of the queued strip until the agent
  // consumes it — see withoutSupersedingMessage.
  const supersedingTextRef = useRef<string | null>(null);
  const [supersedingText, setSupersedingText] = useState<string | null>(null);
  const supersedeClearRef = useRef<number | null>(null);
  const noteSupersedingSend = useCallback((text: string) => {
    supersedingTextRef.current = text;
    setSupersedingText(text);
    // Safety net: if the message never shows up in a queue broadcast at all
    // (the run ended between typing and sending, so it started a fresh turn),
    // nothing would ever clear the filter and a later identical message would
    // be missing from the strip.
    if (supersedeClearRef.current !== null) window.clearTimeout(supersedeClearRef.current);
    supersedeClearRef.current = window.setTimeout(() => {
      supersedingTextRef.current = null;
      setSupersedingText(null);
    }, 5000);
  }, []);
  useEffect(() => {
    const text = supersedingTextRef.current;
    if (text === null) return;
    // Gone from the queue: the agent took it, so stop filtering — otherwise a
    // later identical message would be hidden from the strip forever.
    if (!queuedMessages.some((m) => m.text === text)) {
      supersedingTextRef.current = null;
      setSupersedingText(null);
    }
  }, [queuedMessages]);
  const visibleQueuedMessages = useMemo(
    () => withoutSupersedingMessage(queuedMessages, supersedingText),
    [queuedMessages, supersedingText],
  );

  // Click handler for the "Send to GG Coder" button on Ken's recommended prompts.
  // Pushes a shimmering "Sent to GG Coder" user bubble (the full prompt body went
  // to GG Coder, but the transcript shows the short Ken-colored label, like a
  // slash command shows `/name`), then sends the prompt to the build session.
  const sendKenRecommendedPrompt = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !readyRef.current) return;
      stickToBottomRef.current = true;
      dismissOpenAsks();
      pushItem({ kind: "user", id: nextId(), text: trimmed, kenSent: true });
      endStreamingText();
      void sendPrompt(trimmed, [], { kenSent: true }).catch(() => {});
    },
    [pushItem, endStreamingText, dismissOpenAsks, stickToBottomRef],
  );

  // Record answers for an `ask_user` band, and settle the parked tool call once
  // every question in it has one — the band carries no send button, so the last
  // answer IS the send. App owns the merge because an answer can also arrive
  // from the composer, outside the band.
  //
  // The POST is optimistic: a failed one means the question already timed out or
  // the run was cancelled, and re-opening the band would hand the user a button
  // that can no longer reach anyone.
  //
  // The finished answer moves to the end of the conversation (see
  // answerAskItem): it reads as sent the way a typed prompt does, and the chat
  // follows it down even when the question was far up in the scrollback.
  const answerAsk = useCallback(
    (itemId: number, promptId: string, delta: Record<string, string | string[]>) => {
      const result = answerAskItem(
        windowRef.current.items,
        itemId,
        delta,
        (it) => (it.kind === "ask" ? it.prompt.questions : []),
        nextId,
      );
      if (result.completed) {
        // Sending is the user's own action: back to the bottom, like submit.
        stickToBottomRef.current = true;
        void answerAskUser(promptId, "answer", result.completed).catch(() => {});
      }
      setItems(result.items);
    },
    [setItems, stickToBottomRef],
  );

  // "Something else" on a question: send the user to the composer they already
  // type in (seeded, when they got here by typing a character) instead of a
  // second input inside the transcript.
  const typeAskInstead = useCallback(
    (itemId: number, promptId: string, questionId: string, seed?: string) => {
      typingAskRef.current = { itemId, promptId, questionId };
      if (seed) setInput((current) => current + seed);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [],
  );

  const { recordHistory, navigateHistory } = usePromptHistory({
    setInput,
    promptHistoryRef,
    historyIndex,
    setHistoryIndex,
    historyDraftRef,
    inputRef,
  });

  const { runEnhance, onEnhanceAnimDone } = usePromptEnhance({
    input,
    setInput,
    setEnhancement,
    enhancing,
    setEnhancing,
    setEnhanceHintVisible,
    setEnhanceAnim,
    pendingEnhanceRef,
    inputRef,
  });

  // Dictation on the iPhone and the Mac (useDictation.ts): Whisper on the Mac
  // turns the clip into text, which joins the end of the draft for review.
  const phoneComposer = isPhone();
  const showDictation = supportsDictation();
  const [dictation, setDictation] = useState<UseDictation | null>(null);
  const onDictated = useCallback(() => {
    setEnhancement(null);
    setHistoryIndex(null);
  }, []);
  const dictating = dictation !== null && dictation.phase !== "idle";

  // Show the corner "Enhance" pill whenever the input holds text — it stays put
  // (no debounce) and only hides when the box is empty. Shows even while the agent
  // is running, so a queued follow-up draft can be enhanced too: enhancePrompt is
  // a standalone one-shot call, independent of the agent loop. Still skipped mid-
  // enhance, with a menu open, or when the draft is already the current
  // enhancement (nothing left to improve).
  useEffect(() => {
    if (enhancing || !hydrated) return setEnhanceHintVisible(false);
    if (input.trim().length === 0) return setEnhanceHintVisible(false);
    if (slashOpen || mentionOpen) return setEnhanceHintVisible(false);
    // Never offer to rewrite a `/schedule` draft: the enhancer rewrites prose
    // and would happily mangle the `| 15m` argument tail into something the
    // parser rejects.
    if (scheduleDraft) return setEnhanceHintVisible(false);
    if (enhancement && enhancement.plain === input) return setEnhanceHintVisible(false);
    setEnhanceHintVisible(true);
  }, [input, enhancing, hydrated, slashOpen, mentionOpen, scheduleDraft, enhancement]);

  // A prompt the agent refused or never got (too large, mid-cancel, the daemon
  // restarting) must not pass for sent: its bubble stays, with the reason in the
  // error's details. A reason keeps this headline instead of the generic one.
  function reportUnsent(e: unknown, draft = ""): void {
    if (isSessionLost(e)) {
      restartedRef.current?.(draft);
      return;
    }
    pushItem({
      kind: "error",
      id: nextId(),
      ...readChatError({
        headline: "Your message wasn't sent",
        message: String(e).replace(/^Error:\s*/, ""),
        reason: "network",
      }),
    });
  }

  // Submit the current input together with any staged attachments. Images are
  // echoed inline in the user's bubble; all media is sent to the agent.
  function submit(): void {
    if (attachmentReadsRef.current > 0) {
      toast("Attachments are still loading. Please wait.");
      return;
    }
    const trimmed = input.trim();
    // "Type instead" on an open question band parks the answer here: the agent's
    // tool call is blocked on it, so this text is the ANSWER, not a new prompt.
    // Queueing it as steering would leave the tool call hanging until it times
    // out, and the model would never see what the user typed. Only composer
    // sends the user typed count — a command or scheduled prompt firing through
    // submitText() must not consume the answer.
    const typed = typingAskRef.current;
    if (typed && trimmed) {
      typingAskRef.current = null;
      clearSent();
      setSlashIndex(0);
      answerAsk(typed.itemId, typed.promptId, { [typed.questionId]: trimmed });
      return;
    }
    if (!readyRef.current) return;
    if (!trimmed && attachments.length === 0 && mentionedPaths.length === 0) return;

    // `/schedule` registers a recurring prompt instead of sending anything now.
    // An invalid draft is refused outright — sending it would run the raw command
    // text as a prompt — and the hint above the composer already says why.
    if (isScheduleDraft(input)) {
      const result = parseScheduleCommand(input);
      if (!result.ok) return;
      // Confirm in the transcript, otherwise pressing Enter looks like it did
      // nothing: the first run is a whole interval away, so there is no other
      // feedback until then. The daemon may still refuse (cap, bad cwd) — the
      // row then flips to say why.
      const rowId = nextId();
      pushItem({
        kind: "user",
        id: rowId,
        text: trimmed,
        command: true,
        label: `Scheduled · ${describeSchedule(result.value)}`,
      });
      void addSchedule(result.value).catch((e: unknown) => {
        setItems((prev) =>
          prev.map((it) =>
            it.id === rowId && it.kind === "user"
              ? { ...it, label: `Not scheduled · ${String(e).replace(/^Error:\s*/, "")}` }
              : it,
          ),
        );
      });
      recordHistory(trimmed);
      stickToBottomRef.current = true;
      clearSent();
      setSlashIndex(0);
      return;
    }

    // `@help <question>` (or the old `@helper`, `@muse` or `@ken`; any case, optional colon) goes to Ken Kai, the
    // read-only mentor agent — NOT GG Coder. Ken runs concurrently with any
    // build run; his reply streams into his own bubble via ken_* events. Enter
    // and the round button both land here.
    if (helperAsk !== null) {
      if (attachments.length > 0) {
        toast("Helper cannot receive attachments. Remove @help to send them to Kleio.", "warning");
        return;
      }
      if (!helperAsk) return;
      recordHistory(trimmed);
      stickToBottomRef.current = true;
      pushItem({ kind: "user", id: nextId(), text: trimmed, ken: true });
      clearSent();
      setSlashIndex(0);
      setMention(null);
      setMentionedPaths([]);
      setEnhancement(null);
      void sendKenPrompt(helperAsk);
      return;
    }

    // The agent refuses a request over its size cap, so attachments that big
    // could never arrive: say so and leave the draft as it is.
    const tooLarge = oversizedAttachmentsMessage(attachments);
    if (tooLarge) {
      toast(tooLarge, "error");
      return;
    }

    recordHistory(trimmed);
    // Read BEFORE the dismissal clears the band: a prompt that supersedes a
    // question is consumed as soon as it lands, so it must neither flash the
    // queued look on the way in nor open the queued strip below the transcript
    // (see showsQueuedBubble / withoutSupersedingMessage).
    const supersedesQuestion = hasOpenAsk();
    dismissOpenAsks();
    // A user send always re-pins to the bottom — they want to see their message.
    stickToBottomRef.current = true;
    // Referenced files are appended to the prompt as a small block so the agent
    // knows which paths to read; they aren't shown in the user's bubble text.
    const prompt =
      mentionedPaths.length > 0 ? appendReferencedFiles(trimmed, mentionedPaths) : trimmed;
    // Carry the enhancer's highlighted segments into the sent bubble ONLY when
    // the message is the unedited enhanced text (the bubble shows `trimmed`).
    const sentEnhancements =
      enhancement && enhancement.plain === trimmed ? enhancement.segments : undefined;
    // While a run is in flight, the message is QUEUED as steering (the sidecar
    // injects it mid-loop). Attachments queue too — they're persisted and ride
    // the same native-block path when the queue drains. Queued rows render
    // dimmed until run_end clears the flag.
    if (running) {
      if (supersedesQuestion) noteSupersedingSend(prompt);
      const queuedWire = attachments.map(toWire);
      const queuedImgs = attachments.filter((a) => a.previewUrl).map((a) => a.previewUrl!);
      pushItem({
        kind: "user",
        id: nextId(),
        text: trimmed,
        command: isWorkflowCommand(trimmed),
        images: queuedImgs.length > 0 ? queuedImgs : undefined,
        files: mentionedPaths.length > 0 ? mentionedPaths : undefined,
        enhancements: sentEnhancements,
        queued: showsQueuedBubble("queue", supersedesQuestion) ? true : undefined,
      });
      clearSent();
      clearAttachments();
      setSlashIndex(0);
      setMention(null);
      setMentionedPaths([]);
      setEnhancement(null);
      void sendPrompt(
        prompt,
        queuedWire,
        sentEnhancements ? { enhancements: sentEnhancements } : undefined,
      ).catch((e: unknown) => reportUnsent(e, trimmed));
      return;
    }
    const wire = attachments.map(toWire);
    const imgPreviews = attachments.filter((a) => a.previewUrl).map((a) => a.previewUrl!);
    pushItem({
      kind: "user",
      id: nextId(),
      text: trimmed,
      command: isWorkflowCommand(trimmed),
      images: imgPreviews.length > 0 ? imgPreviews : undefined,
      files: mentionedPaths.length > 0 ? mentionedPaths : undefined,
      enhancements: sentEnhancements,
    });
    // Warn the user when a video attachment is sent to a model without native
    // video analysis — the agent can still use ffmpeg to extract frames/audio,
    // but can't watch the clip directly.
    if (wire.some((a) => a.kind === "video") && !(state?.supportsVideo ?? false)) {
      pushItem({
        kind: "info",
        id: nextId(),
        text: VIDEO_CAPABILITY_WARNING,
      });
    }
    clearSent();
    clearAttachments();
    setSlashIndex(0);
    setMention(null);
    setMentionedPaths([]);
    setEnhancement(null);
    endStreamingText();
    void sendPrompt(
      prompt,
      wire,
      sentEnhancements ? { enhancements: sentEnhancements } : undefined,
    ).catch((e: unknown) => reportUnsent(e, trimmed));
  }

  // ── Plan review actions (mirror the ggcoder CLI plan overlay) ──
  // Each closes the modal, drops a short info line, and drives the agent with
  // the corresponding instruction via the existing prompt path.
  //
  // The decision is always sent: the box only opens once the sidecar says the
  // plan is the user's, and a prompt landing during a run queues server-side.
  // (This used to bail silently on a stale `running` value, closing the box
  // and leaving the plan in limbo.)
  function runPlanPrompt(
    prompt: string,
    decision: PlanDecision,
    meta?: PromptMeta,
    title?: string,
  ): void {
    setPlanReview(null);
    pushItem({ kind: "plan_decision", id: nextId(), decision, title });
    endStreamingText();
    void sendPrompt(prompt, [], meta).catch((error: unknown) => {
      reportPlanDecisionFailure("Your plan decision wasn't sent", error);
    });
  }

  function reportPlanDecisionFailure(headline: string, error: unknown): void {
    pushItem({
      kind: "error",
      id: nextId(),
      ...readChatError({
        headline,
        message: error instanceof Error ? error.message : String(error),
        guidance: "The plan is still waiting. Decide again once the agent is ready.",
      }),
    });
  }

  async function acceptPlan(): Promise<void> {
    // Capture the approved plan's step count BEFORE the IPC — accepting starts a
    // fresh session on the sidecar, whose session_reset broadcast nulls
    // planReview (and clears the transcript + counters) here.
    const reviewed = planReview;
    const nextPlanTotal = reviewed ? countPlanSteps(reviewed) : 0;
    // Stash a fallback for older sidecars. The current sidecar puts its canonical
    // live-file count directly on session_reset, which wins over this snapshot.
    pendingPlanTotalRef.current = nextPlanTotal;
    // Accept the plan: the sidecar wipes the planning conversation into a FRESH
    // session (so the build doesn't carry all the plan-mode research), bakes the
    // approved plan into the new system prompt, and broadcasts authoritative
    // progress before this request resolves. Do not re-seed from stale modal
    // content after the await: the plan file may already have changed.
    try {
      await acceptPlanIPC(planReviewPathRef.current);
    } catch (error) {
      // Refused (a run still finishing) or failed: sending "implement it now"
      // would run in the planning session without the approved plan. Say so
      // and re-open the box so Accept can be retried.
      pendingPlanTotalRef.current = null;
      reportPlanDecisionFailure("The plan couldn't be accepted", error);
      setPlanReview(reviewed);
      setPlanReviewAttempt((attempt) => attempt + 1);
      return;
    }
    runPlanPrompt(
      "The plan has been approved. Implement it now, following each step in order.",
      "accepted",
      undefined,
      // The row names the plan it approved.
      (reviewed && planTitle(reviewed)) ?? "Plan",
    );
  }

  function sendPlanFeedback(feedback: string): void {
    runPlanPrompt(
      `The plan was not approved. Feedback from the user:\n\n${feedback}\n\n` +
        "Revise the plan based on this feedback, then call exit_plan again for review.",
      "feedback",
      { planRevision: true },
    );
  }

  function rejectPlan(): void {
    runPlanPrompt(
      "The plan was rejected and dismissed. Do not implement it. Wait for new instructions.",
      "rejected",
    );
  }

  // Start a fresh session on this window's project. Clears the transcript only
  // after the sidecar confirms (it emits `session_reset`, handled below).
  async function startNewSession(): Promise<void> {
    if (newSessionBusy || running) return;
    setNewSessionBusy(true);
    try {
      await newSession();
      setConfirmNewSession(false);
    } catch {
      // Surface nothing extra — agent.ts logged it; keep the modal open.
    } finally {
      setNewSessionBusy(false);
    }
  }

  // Another kind of chat is another chat: this one stays saved, and the draft comes along.
  async function startChatOfKind(kind: ChatAgentId): Promise<void> {
    if (!state || running || kind === (state.chatAgent ?? "general")) return;
    const { cwd } = state;
    try {
      await selectWorkspace("chat", cwd, undefined, kind);
      onProjectChosen(cwd, input || undefined);
    } catch {
      toast("Couldn't start that chat. Try again.", "error");
    }
  }

  // Restarts the failed start first, so hydrating waits on a fresh try and not the recorded failure.
  const startAgain = useCallback((): void => {
    setHydrated(false);
    void retryWindowSession()
      .catch((e: unknown) =>
        toast(`Couldn't restart the agent: ${e instanceof Error ? e.message : String(e)}`, "error"),
      )
      .then(waitForReady)
      // The lists beside it read again too, not only this page.
      .then(announceSessionRenewed, () => setHydrateNonce((n) => n + 1));
  }, []);

  // Re-point this window at a freshly chosen project: clear the old transcript
  // and force a re-hydrate against the new sidecar. Bumping the nonce re-runs
  // the hydrate effect even when needsProject is already false (switching
  // sessions from the reopened picker), which flipping the boolean alone won't.
  function onProjectChosen(_cwd?: string, draft?: string): void {
    // Picker → workspace crossfades like every other screen change.
    withViewTransition(() => {
      resetForChosenProject();
      setDraftPending(draft ?? null);
    });
  }
  function resetForChosenProject(): void {
    setAsked(undefined);
    checklistFetchRef.current++;
    checklistRunRef.current = null;
    setChecklistRunId(null);
    setChecklistNotice(null);
    setChecklistLoad({ kind: "loading" });
    stickToBottomRef.current = true;
    setItems([]);
    setLiveToolFeed([]);
    setState(null);
    setTasks([]);
    setContextTokens(0);
    // The done line + token tail belong to the run we're navigating away from;
    // leaving them up makes a brand-new session open on someone else's
    // "Brewed up a response in 14s · 800 tokens".
    setDoneStatus(null);
    setPlanReview(null);
    planTotalRef.current = 0;
    planDoneRef.current = new Set();
    setPlanTotal(0);
    setPlanDone(new Set());
    clearAttachments();
    setInput("");
    setQueuedCount(0);
    setQueuedMessages([]);
    setHydrated(false);
    setNeedsProject(false);
    setHydrateNonce((n) => n + 1);
  }

  // kleio: "Introduce yourself" on Setup's Brain card. It opens a new chat with
  // the general agent, as "+ New chat" does (ChatPicker), and the effect below
  // sends the prompt once that chat has hydrated.
  const [introPending, setIntroPending] = useState(false);
  async function openGeneralChat(
    introduce: boolean,
    signal?: AbortSignal,
    modelId?: string,
  ): Promise<void> {
    const settings = await getSettings();
    if (!settings) throw new Error("Couldn't read your settings. Try again.");
    const root = settings.projectsRoot.trim();
    if (!root) throw new Error("Choose a projects folder in Settings first.");
    if (!introduce) {
      const [auth, local] = await Promise.all([authStatusWithError(), getLocalModels()]);
      if (auth.error || local.error) throw new Error(auth.error || local.error);
      if (!hasChatModel(auth.providers, local))
        throw new Error("Connect AI before starting a chat.");
    }
    if (signal?.aborted) return;
    await selectWorkspace("chat", root, undefined, "general");
    if (modelId && !signal?.aborted) {
      const result = await switchModel(modelId);
      if (isSwitchModelError(result)) throw new Error(`Couldn't select the model. ${result.error}`);
    }
    withViewTransition(() => {
      if (signal?.aborted) return;
      setWorkspaceMode("chat");
      resetForChosenProject();
      setIntroPending(introduce);
    });
  }
  // Through the normal send path, once, into the new chat. Leaving before it
  // opens (Back to the chat list or Home) drops it, so it can't land in a chat
  // picked instead.
  useEffect(() => {
    if (!introPending) return;
    if (needsProject || showPicker) {
      setIntroPending(false);
      return;
    }
    if (!hydrated) return;
    setIntroPending(false);
    if (readyRef.current) submitTextRef.current(INTRODUCE_PROMPT, INTRODUCE_LABEL);
  }, [introPending, needsProject, showPicker, hydrated]);

  // kleio: an example picked in a section's welcome, put in the composer once
  // its session has opened, after anything already typed there. Never sent.
  const [draftPending, setDraftPending] = useState<string | null>(null);
  // kleio: which chat the words in the box are kept for (draft.ts). A chat nobody has written in
  // yet isn't in any list, so its draft waits for the next new chat of its kind.
  const draftFor =
    !hydrated || needsProject || showPicker || !state
      ? null
      : items.length > 0
        ? `open ${hydrateNonce}`
        : `new ${state.mode} ${state.chatAgent ?? ""} ${state.cwd}`;
  const [openPath, setOpenPath] = useState<string | null>(null);
  useEffect(() => {
    if (!draftFor?.startsWith("open ")) return;
    let live = true;
    void openSessionPath().then((path) => {
      if (live) setOpenPath(path);
    });
    return () => {
      live = false;
      setOpenPath(null);
    };
  }, [draftFor]);
  const draftKey = draftFor?.startsWith("open ") ? openPath : draftFor;
  useEffect(() => {
    if (draftPending === null) return;
    if (needsProject || showPicker) {
      setDraftPending(null);
      return;
    }
    if (!hydrated) return;
    setDraftPending(null);
    const typed = (inputRef.current?.value || keptDraft(draftKey)).trimEnd();
    fillComposer(typed ? `${typed}\n\n${draftPending}` : draftPending);
  }, [draftPending, needsProject, showPicker, hydrated, draftKey]);
  const draftSent = useKeptDraft(draftKey, input, setInput);
  const clearSent = (): void => {
    draftSent();
    setInput("");
  };

  // kleio (iPhone): a tapped notification opens what it is about, from any
  // screen. An agent or group opens on its Kleio page; a chat or project is
  // reopened exactly as picking it from the chat list would. The ref keeps the
  // listener stable while it always runs this render's handlers.
  const openCrew = (tab: KleioScreenTab, id: string | null, job?: string): void =>
    // In the same update that shows the screen, so it never shows without it.
    withViewTransition(() => {
      setKleioOpen({ tab, id, key: Date.now(), ...(job ? { job } : {}) });
      setShowPicker(false);
      // Over the open session, which stays as it is underneath.
      if (!needsProject && kleioRemote.status?.active) return setShowKleioOverlay(true);
      setNeedsProject(true);
      setEntryView("kleio");
    });
  // A reply's button: the request it offered waits, unsent, in the place it opens.
  const [asked, setAsked] = useState<string>();
  const openPlaceRef = useRef<(place: LinkPlace, words: string) => void>(() => {});
  const openPlace = useCallback(
    (place: LinkPlace, words: string) => openPlaceRef.current(place, words),
    [],
  );
  const openTappedRef = useRef<(where: TapDestination) => void>(() => {});
  openTappedRef.current = (where: TapDestination): void => {
    if (where.kind === "none") return;
    if (where.kind === "chat") {
      const { chat } = where;
      void selectWorkspace(chat.mode, chat.cwd, chat.sessionPath, chat.chatAgent ?? "general")
        .then(() =>
          withViewTransition(() => {
            setShowKleioOverlay(false);
            setShowPicker(false);
            setWorkspaceMode(chat.mode);
            resetForChosenProject();
          }),
        )
        .catch((e: unknown) => toast(`Could not open that chat: ${String(e)}`, "error"));
      return;
    }
    openCrew(
      where.kind === "agent" ? "blobs" : "groups",
      where.kind === "agent" ? where.agentId : where.groupId,
    );
  };
  const openTapped = useCallback((where: TapDestination) => openTappedRef.current(where), []);
  useNotificationTaps(openTapped);
  // Forget the tapped item once no Kleio screen shows it, however it was left
  // (Back, a tapped chat, a menu item), so the next visit opens on the list.
  // ── Goal workers ──
  // A started goal opens on its Workers view in place of the chat, input and
  // footer; the goal bar's Chat | Workers switch flips between the two.
  const [goalChatFor, setGoalChatFor] = useState<string | null>(null);
  const activeGoalId = state?.goal?.phase === "active" ? state.goal.id : null;
  const goalWorkersOpen = activeGoalId !== null && goalChatFor !== activeGoalId;
  const goalGroups = useMemo(
    () =>
      activeGoalId
        ? items.filter(
            (item): item is Extract<Item, { kind: "subagent_group" }> =>
              item.kind === "subagent_group",
          )
        : [],
    [activeGoalId, items],
  );
  useEffect(() => {
    goalRunTargetRef.current = activeGoalId;
  }, [activeGoalId]);
  // The coordinator waits while a question is open on the user.
  const goalWaitingOnUser = useMemo(
    () => activeGoalId !== null && firstOpenAskId(items) !== null,
    [activeGoalId, items],
  );
  // Pause stops the current run and its workers (the same cancel as Stop) and
  // keeps the goal put, even across restarts; resume carries it on.
  const setGoalPaused = useCallback(
    (paused: boolean) => {
      const act = paused
        ? pauseGoal().then(() => {
            if (running) requestCancel();
          })
        : resumeGoal().then((resumed) => {
            // Nothing was cut short: the goal had simply finished.
            if (!resumed && !state?.goal?.paused) {
              toast(
                "Nothing to carry on: the goal finished. Tell the coordinator what's next in the chat.",
              );
            }
          });
      void act.catch((e: unknown) =>
        toast(
          `Couldn't ${paused ? "pause" : "resume"} the goal: ${e instanceof Error ? e.message : String(e)}`,
          "error",
        ),
      );
    },
    [running, requestCancel, state?.goal?.paused],
  );
  // When the current run began, for the activity bar's timer. Kept here, not
  // in the bar: the bar lives in the chat, which the Workers view hides, and
  // its own clock would restart from zero each time the chat came back.
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
  useEffect(() => {
    setRunStartedAt((prev) => (running ? (prev ?? Date.now()) : null));
  }, [running]);
  // A question waiting in the transcript means the run is waiting on the user,
  // even when the window reopened after it was asked (the activity reducer
  // only sees the ask arrive live): say so instead of "Working...".
  const openQuestion = useMemo(
    () =>
      items.some((item) => item.kind === "ask" && !item.sent && !item.cancelled && !item.deferred),
    [items],
  );
  const barActivity = useMemo(
    () =>
      running && openQuestion && !activity.waitingForAnswer
        ? {
            ...activity,
            phase: "attention" as const,
            label: "Your decision needed",
            detail: "Answer the question in chat to continue.",
            waitingForAnswer: true,
            startedAt: activity.startedAt ?? runStartedAt,
          }
        : activity,
    [running, openQuestion, activity, runStartedAt],
  );
  const modelSays = modelWords(models, state?.model ?? "");
  const story = useStory({
    items,
    activity: barActivity,
    running,
    feed: liveToolFeed,
    model: modelSays,
  });
  const speaking = barActivity.phase === "reviewing" ? "helper" : "kleio";
  // The chat stays mounted but hidden behind the Workers view, and a hidden
  // scroller loses its offset. Remember where the reader was when it hid, and
  // put them back on return: at the bottom if they were following, else at
  // the same spot.
  const chatScrollOnHideRef = useRef<{ pinned: boolean; top: number } | null>(null);
  useLayoutEffect(() => {
    if (goalWorkersOpen) {
      chatScrollOnHideRef.current = {
        pinned: stickToBottomRef.current,
        top: lastScrollTopRef.current,
      };
      dropHiddenFocus();
      return;
    }
    const saved = chatScrollOnHideRef.current;
    chatScrollOnHideRef.current = null;
    const el = scrollRef.current;
    if (!saved || !el) return;
    stickToBottomRef.current = saved.pinned;
    if (saved.pinned) maybeScrollToBottom();
    else {
      el.scrollTop = saved.top;
      lastScrollTopRef.current = el.scrollTop;
    }
  }, [goalWorkersOpen, stickToBottomRef, lastScrollTopRef, maybeScrollToBottom]);
  // And for as long as the Workers view is up: the composer can take focus
  // while still visible (its autoFocus on a reload) and be hidden right after.
  useEffect(() => {
    if (!goalWorkersOpen) return;
    document.addEventListener("focusin", dropHiddenFocus);
    return () => document.removeEventListener("focusin", dropHiddenFocus);
  }, [goalWorkersOpen]);

  const kleioShown = showKleioOverlay || (needsProject && entryView === "kleio");
  useStay(
    kleioShown
      ? "specialists"
      : !needsProject
        ? workspaceMode === "code" && state?.goal
          ? "goals"
          : workspaceMode
        : ENTRY_SECTIONS[entryView],
  );
  useEffect(() => {
    if (!kleioShown) setKleioOpen(null);
  }, [kleioShown]);
  // The Kleio screen, opened on a tapped agent or group when there is one.
  const kleioScreenProps = (close: () => void): React.ComponentProps<typeof KleioScreen> => ({
    open: kleioOpen,
    world: {
      nav: roomNav,
      onChosen: (cwd, draft) => {
        setShowKleioOverlay(false);
        onProjectChosen(cwd, draft);
      },
      remote: kleioRemote.status?.active ?? null,
      onHost: () => setShowKleioRemote(true),
    },
    onClose: close,
  });

  // To one of Home's places, from Home or from another of them.
  const goTo = (place: Place, way?: "in", request?: string): void => {
    const show = (): void => {
      setAsked(request);
      const mode = PLACE_MODES[place];
      if (mode) setWorkspaceMode(mode);
      setShowPicker(false);
      setShowKleioOverlay(false);
      setNeedsProject(true);
      setEntryView(PLACE_VIEWS[place]);
    };
    // The iPhone's tabs change at once: WebKit drops a tap on the next while the last still fades.
    if (!way && isPhone()) show();
    else withViewTransition(show, way);
  };
  const openKleioSettings = (tab?: SettingsTabId): void =>
    withViewTransition(() => {
      setShowPicker(false);
      setShowKleioOverlay(false);
      setNeedsProject(true);
      setSettingsProvider(null);
      setSettingsTab(tab);
      setEntryView("settings");
    });
  const roomNav: RoomNav = {
    home: () =>
      withViewTransition(() => {
        setShowPicker(false);
        setShowKleioOverlay(false);
        setNeedsProject(true);
        setEntryView("home");
      }, "out"),
    go: (place) => {
      if (place !== "voice") return goTo(place);
      // The Mac says first what a call costs and who hears it, as from Home.
      if (canHostHere()) return void talkToKleio();
      void callKleio().then((called) => {
        if (called) return;
        openKleioSettings("kleio");
        toast("Voice agent needs an OpenAI key. Add it here.", "warning");
      });
    },
    settings: () => openKleioSettings(),
    crew: (kind, id) => openCrew(kind === "group" ? "groups" : "blobs", id),
  };

  openPlaceRef.current = (place, words) => {
    const request = words.trim().slice(0, REQUEST_MAX) || undefined;
    if (place === "voice") return roomNav.go(place);
    if (place === "apps") return openKleioSettings(place);
    if (place === "specialists") return openCrew("blobs", null, request);
    goTo(place, "in", request);
  };

  // Show explicit recovery feedback while Rust resolves this window's durable
  // target. This branch used to paint only the dark background, which looked
  // indistinguishable from a dead/black webview during a slow recovery.
  if (needsProject && !restoreChecked) {
    return (
      <div className="app app-restoring" style={{ background: theme.background }}>
        <div className="app-restoring-status" role="status" aria-live="polite">
          <span className="app-restoring-dot" aria-hidden="true" />
          Restoring workspace…
        </div>
      </div>
    );
  }

  if (needsProject) {
    return (
      <div className="app" style={{ background: theme.background }}>
        {entryView === "home" ? (
          <KleioHome
            shortcuts={homeShortcuts}
            // Chat is upstream's Chat button: the general agent.
            onChat={() => goTo("chat", "in")}
            onCode={() => goTo("code", "in")}
            onMotion={() => goTo("motion", "in")}
            onGoals={() => goTo("goals", "in")}
            onBlobs={() => goTo("specialists", "in")}
            onSpecialist={(agentId) => openTapped({ kind: "agent", agentId })}
            onSettings={openKleioSettings}
            refreshSignal={homeRefreshSignal}
          />
        ) : entryView === "kleio" ? (
          <KleioScreen
            {...kleioScreenProps(() => withViewTransition(() => setEntryView("home"), "out"))}
          />
        ) : entryView === "settings" ? (
          <SettingsScreen
            initialTab={settingsTab}
            {...(settingsProvider ? { openProvider: settingsProvider } : {})}
            onIntroduce={() => openGeneralChat(true)}
            onStartChat={(signal, modelId) => openGeneralChat(false, signal, modelId)}
            onClose={() =>
              withViewTransition(() => {
                setEntryView("home");
                // Settings may have changed the folder or providers.
                setHomeRefreshSignal((n) => n + 1);
              }, "out")
            }
          />
        ) : entryView === "goals" ? (
          <Suspense fallback={null}>
            <GoalList onChosen={onProjectChosen} nav={roomNav} asked={asked} />
          </Suspense>
        ) : entryView === "chats" ? (
          <Suspense fallback={null}>
            <ChatPicker key="chat" onChosen={onProjectChosen} nav={roomNav} />
          </Suspense>
        ) : entryView === "motion" ? (
          <Suspense fallback={null}>
            <ChatPicker
              key="motion"
              mode="motion"
              onChosen={onProjectChosen}
              nav={roomNav}
              asked={asked}
            />
          </Suspense>
        ) : (
          <Suspense fallback={null}>
            <ProjectPicker onChosen={onProjectChosen} nav={roomNav} asked={asked} />
          </Suspense>
        )}
        {/* At the bottom of home and Kleio's pages too, not only in a chat. */}
        <UpdateBanner update={appUpdate} />
        {/* kleio: "New device paired" over every view. The one key keeps a
            single instance across them (NewPairingNotice.tsx). */}
        <NewPairingNotice key="new-pairing-notice" active={kleioRemote.status?.active ?? null} />
        {showTraySettings && <SettingsModal onClose={closeTraySettings} />}
        {showKleioRemote && <RemoteHostModal onClose={() => setShowKleioRemote(false)} />}
        {/* ⌘⇧L works from Home and Settings too, not only over a workspace. */}
        {showKleioOverlay && kleioRemote.status?.active && (
          <div className="kleio-overlay">
            <KleioScreen {...kleioScreenProps(() => setShowKleioOverlay(false))} />
          </div>
        )}
        <Toaster />
      </div>
    );
  }

  // Picker reopened over an already-open workspace. Back from the picker returns
  // to the home screen; choosing a session resets and re-hydrates this window.
  if (showPicker) {
    const pickerProps = {
      onChosen: (_cwd: string, draft?: string) =>
        withViewTransition(() => {
          setShowPicker(false);
          resetForChosenProject();
          setDraftPending(draft ?? null);
        }),
      nav: roomNav,
    };
    return (
      <div className="app" style={{ background: theme.background }}>
        {workspaceMode === "chat" ? (
          <Suspense fallback={null}>
            <ChatPicker initialAgent={state?.chatAgent ?? "general"} markCurrent {...pickerProps} />
          </Suspense>
        ) : workspaceMode === "motion" ? (
          <Suspense fallback={null}>
            <ChatPicker mode="motion" markCurrent {...pickerProps} />
          </Suspense>
        ) : state?.goal ? (
          <Suspense fallback={null}>
            <GoalList {...pickerProps} />
          </Suspense>
        ) : (
          <Suspense fallback={null}>
            <ProjectPicker initialProjectPath={state?.cwd ?? null} markCurrent {...pickerProps} />
          </Suspense>
        )}
        <UpdateBanner update={appUpdate} />
        <NewPairingNotice key="new-pairing-notice" active={kleioRemote.status?.active ?? null} />
        {showTraySettings && <SettingsModal onClose={closeTraySettings} />}
        {/* Tray Settings can toast a save failure over the picker. */}
        <Toaster />
      </div>
    );
  }

  const startTrouble = startTroubleOf(status);
  // A chat is titled by the first message typed into it. One sent as a chip
  // ("Introduce yourself") is passed over: its prompt is never shown.
  const firstUserItem = items.find(
    (item): item is Extract<Item, { kind: "user" }> => item.kind === "user" && !item.label,
  );
  const activeRemote = kleioRemote.status?.active ?? null;
  // What is being done, at the end of the chat. A code session shows only the
  // Helper's own line while it answers you by itself; when both run, both show.
  const showWorking = workspaceMode !== "code" || running || autopilotReviewing || !kenRunning;
  const helperLocked = running || kenRunning || autopilotReviewing;
  const composerTools: ComposerTools = {
    commands: menuCommands,
    onCommand: pickCommand,
    onHelper: () => fillComposer(kenActive ? input : `${HELPER_MENTION} ${input}`),
    onFile: mentionFile,
    model: {
      models,
      currentModel: state?.model ?? "",
      thinkingLevel,
      thinkingLevels: state?.supportedThinkingLevels ?? [],
      requiresThinking: state?.requiresThinking,
      busy: running,
      onUseModel: onSelectModel,
      onThinking: setThinkingLevel,
      helper:
        workspaceMode === "code"
          ? {
              model: state?.kenModel ?? state?.model ?? "",
              pinned: Boolean(state?.kenModelOverride),
              locked: helperLocked,
              onUseModel: onSelectKenModel,
            }
          : undefined,
    },
    strip: {
      mode: workspaceMode,
      ready: hydrated,
      switches: sessionSwitches,
      behind: { tasks, schedules, onStopSchedule: stopSchedule },
      planMode: workspaceMode === "code" && Boolean(state?.planMode),
      kind: {
        value: state?.chatAgent,
        started: items.length > 0,
        busy: running,
        onPick: (kind) => void startChatOfKind(kind),
      },
      destination:
        workspaceMode === "chat" && canHostHere() && state?.provider
          ? state.provider === "local"
            ? (models.find((m) => m.id === state.model && m.provider === "local")?.endpoint ?? null)
            : providerLabel(state.provider)
          : null,
      memory: { percent: contextPct, used: contextTokens, size: state?.contextWindow ?? 0 },
      provider: state?.provider ?? "",
      specialists: Boolean(activeRemote),
      onGuide: () => setShowSessionHelp(true),
    },
  };
  const askingYou = planReview !== null || firstOpenAskId(items) !== null;
  const working = running || kenRunning || autopilotReviewing;
  const directory = state?.cwd?.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const project: WorkPageProps["project"] =
    workspaceMode === "motion" || !state
      ? null
      : {
          mode: workspaceMode,
          goal: Boolean(state.goal),
          name: state.goal?.name ?? directory,
          cwd: state.cwd,
          running: working,
          branch: state.gitBranch || null,
          repoUrl: state.gitHubRepoUrl ?? null,
          dirty: workspaceMode === "code" ? (state.gitDirtyFileCount ?? 0) : 0,
          issueCount: state.gitHubIssues ?? null,
          pullCount: state.gitHubPRs ?? null,
          ci: state.gitHubCI ?? null,
          fill: fillComposer,
          open: (url) => void openUrl(url),
          onFolder: () => void openProjectPath(state.cwd),
          start: needsGitInit && (
            <button
              type="button"
              className="rf-go"
              disabled={running}
              onClick={() => setShowInitGit(true)}
            >
              Set up Git
            </button>
          ),
          notes,
          onNotes: handleNotesChange,
          tasks: projectTasks,
          onTasks: readTasks,
          onRunTask: handleRunTask,
          onRunAll: handleRunAllTasks,
          onDeleteTask: handleDeleteTask,
          checklist: {
            load: checklistLoad,
            running: running || checklistRunId !== null,
            activeId: checklistRunId,
            notice: checklistNotice,
            onRun: handleRunChecklistItem,
            onRetry: () => {
              setChecklistLoad({ kind: "loading" });
              void refreshChecklist();
            },
          },
          onChecklist: lookAtChecklist,
        };

  return (
    <>
      <WorkPage
        mode={workspaceMode}
        goal={state?.goal ?? null}
        onGoalName={(name) => setState((s) => (s?.goal ? { ...s, goal: { ...s.goal, name } } : s))}
        cwd={state?.cwd ?? null}
        first={firstUserItem?.text}
        unread={
          items.length > 0
            ? null
            : !hydrated || (startTrouble && hostWasSilent(startTrouble))
              ? "Opening…"
              : startTrouble && "Didn't open"
        }
        stamp={hydrateNonce + runsEnded}
        live={askingYou ? "you" : working ? "working" : null}
        back={{
          label: state?.goal
            ? "Back to goals"
            : workspaceMode === "chat"
              ? "Back to chats"
              : workspaceMode === "motion"
                ? "Back to videos"
                : "Back to this project's sessions",
          run: () => withViewTransition(() => setShowPicker(true)),
        }}
        menu={{
          onSave: items.length > 0 ? () => void exportTranscript() : null,
          saving: exporting,
          fresh: {
            label:
              workspaceMode === "chat"
                ? "New chat"
                : workspaceMode === "motion"
                  ? "New video"
                  : "New session",
            run: () => setConfirmNewSession(true),
            disabled: running,
          },
          ...(state?.cwd && workspaceMode !== "chat" && !isPhone()
            ? { onFolder: () => void openProjectPath(state.cwd) }
            : {}),
          roots: state?.additionalRoots ?? [],
          progress,
          onRank: () => setShowScorecard(true),
        }}
        chips={xpChips}
        celebrate={rankCelebrateNonce}
        {...(windowTotal > 1 && windowIndex !== null
          ? { windows: { index: windowIndex, total: windowTotal, focused: isThisFocused } }
          : {})}
        nav={roomNav}
        onChosen={(_cwd, draft) => onProjectChosen(_cwd, draft)}
        remote={activeRemote}
        onHost={() => setShowKleioRemote(true)}
        onArrange={() => setToolsHiddenPersisted(true)}
        project={project}
        className={`${isFileDragOver ? "app-file-dragover" : ""}${windowFocused ? " window-focused" : ""}`}
        data-glow={glowState}
        style={glowStyle}
        onDragEnter={handleWindowDragEnter}
        onDragOver={handleWindowDragOver}
        onDragLeave={handleWindowDragLeave}
        onDrop={handleWindowDrop}
      >
        {confettiNonce && <Confetti key={confettiNonce} />}

        {state?.goal && (
          <Suspense fallback={null}>
            <GoalPanel
              goal={state.goal}
              view={activeGoalId ? (goalWorkersOpen ? "workers" : "chat") : null}
              onViewChange={(view) => setGoalChatFor(view === "chat" ? activeGoalId : null)}
              needsAnswer={goalWaitingOnUser}
              models={models}
              onSelectWorkerModel={onSelectCritterModel}
              items={items}
              groups={goalGroups}
              running={running}
              liveTools={liveToolFeed}
              transcriptEpoch={transcriptEpoch}
              runs={goalRuns}
              onFinish={setGoalFinish}
              onPauseChange={activeGoalId ? setGoalPaused : undefined}
              onSaved={(next) => {
                setState((s) => (s?.goal ? { ...s, goal: { ...s.goal, ...next } } : s));
                // Newly attached repos bring their own slash commands.
                refreshCommands();
              }}
            />
          </Suspense>
        )}
        {goalWorkersOpen && (
          <Suspense fallback={null}>
            <WorkerList
              groups={goalGroups}
              running={running}
              liveTools={liveToolFeed}
              waitingOnUser={goalWaitingOnUser}
              finish={goalFinish}
              onShowChat={() => setGoalChatFor(activeGoalId)}
            />
          </Suspense>
        )}

        {/* React owns chat visibility rather than a stylesheet override. Activity
          keeps the draft and transcript state, and suspends hidden child effects. */}
        <Activity mode={goalWorkersOpen ? "hidden" : "visible"}>
          {/* Non-scrolling frame the same size as the chat viewport. The banner
          lives HERE, not inside `.transcript` — `.transcript` scrolls, and an
          absolutely positioned child of a scrolling container is pinned to the
          top of the scrolled CONTENT, not the visible viewport, so in an
          existing session scrolled down it rendered far above what's on
          screen. Anchoring to this non-scrolling sibling keeps it pinned to
          what the user is actually looking at, at any scroll position. */}
          <div className="transcript-frame">
            {workspaceMode === "code" && kenPowerBanner && (
              <KenPowerBanner mode={kenPowerBanner} onDone={() => setKenPowerBanner(null)} />
            )}
            <div
              className="transcript"
              ref={attachTranscript}
              onScroll={onTranscriptScroll}
              onWheel={onTranscriptWheel}
              onTouchStart={onTranscriptTouchStart}
              onTouchMove={onTranscriptTouchMove}
              onTouchEnd={onTranscriptTouchEnd}
              onTouchCancel={onTranscriptTouchEnd}
            >
              {!hydrated && items.length === 0 ? (
                <TranscriptSkeleton />
              ) : (
                <>
                  {items.length === 0 &&
                    (status === "ready" ? (
                      <WakeScreen
                        chat={workspaceMode === "chat"}
                        motion={workspaceMode === "motion"}
                        onPick={fillComposer}
                      />
                    ) : startTrouble ? (
                      <StartTrouble reason={startTrouble} fails={startFails} onRetry={startAgain} />
                    ) : null)}
                  <PromptSendProvider value={sendKenRecommendedPrompt}>
                    <HistoryImagesProvider>
                      <WorkspaceFilesProvider
                        cwd={kleioRemote.status?.active ? (state?.cwd ?? null) : null}
                      >
                        <LiveTextContext.Provider value={liveText}>
                          <PlaceLinkProvider value={openPlace}>
                            {visibleItems.flatMap((it) => {
                              const who = story.turns.names.get(it.id);
                              const steps = story.steps(it.id);
                              const row = (
                                <TranscriptRow
                                  key={it.id}
                                  item={it}
                                  who={who}
                                  note={who && story.note(it.id, who)}
                                  more={who && story.more(it.id, who)}
                                  animateIn={it.id >= liveFromId}
                                  errorActive={it.id === currentErrorId}
                                  errorModelPicker={
                                    it.kind === "error" && it.id === currentErrorId ? (
                                      <ModelSelect
                                        models={models}
                                        currentModel={
                                          it.scope === "ken_error" || it.scope === "autopilot_error"
                                            ? (state?.kenModel ?? state?.model ?? "")
                                            : (state?.model ?? "")
                                        }
                                        onSelect={
                                          it.scope === "ken_error" || it.scope === "autopilot_error"
                                            ? onSelectKenModel
                                            : onSelectModel
                                        }
                                        // The Helper never runs on a paid model; the main chat asks first.
                                        offerPaid={
                                          it.scope !== "ken_error" && it.scope !== "autopilot_error"
                                        }
                                        disabled={running || kenRunning || autopilotReviewing}
                                        title={
                                          it.scope === "ken_error" || it.scope === "autopilot_error"
                                            ? "Switch Helper's model"
                                            : "Switch model"
                                        }
                                        label={
                                          it.reason === "usage_limit"
                                            ? "Switch provider"
                                            : "Choose model"
                                        }
                                      />
                                    ) : undefined
                                  }
                                  onFixProvider={fixInProviders}
                                  onContentGrow={maybeScrollToBottom}
                                  onAskAnswer={answerAsk}
                                  onAskType={typeAskInstead}
                                />
                              );
                              // Zero-height landing spot for "You have new chats". A flat
                              // keyed list, so rows never remount when it comes and goes.
                              return [
                                it.id === firstNewId && (
                                  <div
                                    key="new-marker"
                                    ref={newMarkerRef}
                                    className="transcript-new-marker"
                                    aria-hidden="true"
                                  />
                                ),
                                row,
                                steps && <HowItGotThere key={`how-${it.id}`} steps={steps} />,
                              ];
                            })}
                          </PlaceLinkProvider>
                        </LiveTextContext.Provider>
                      </WorkspaceFilesProvider>
                    </HistoryImagesProvider>
                  </PromptSendProvider>
                  {workspaceMode === "code" && kenRunning && (
                    <HelperWorking
                      named={story.turns.last === "helper"}
                      startedAt={kenRunStartTs}
                      tokens={kenTokens}
                      isThinking={kenIsThinking}
                      onStop={() => void cancelKen()}
                      onGrow={maybeScrollToBottom}
                    />
                  )}
                  {showWorking && (
                    <Working
                      who={story.turns.last === speaking ? undefined : speaking}
                      note={speaking === "kleio" ? `${modelSays}, working` : undefined}
                      running={running}
                      runStartedAt={runStartedAt}
                      activity={barActivity}
                      cancelling={cancelling}
                      steps={liveToolFeed}
                      planTotal={workspaceMode === "code" ? planTotal : 0}
                      planDone={workspaceMode === "code" ? Math.min(planDone.size, planTotal) : 0}
                      open={!toolsHidden}
                      onOpenChange={toggleTools}
                      onGrow={maybeScrollToBottom}
                      // The message box's Stop turns to Send while a draft waits on the iPhone.
                      onStop={composerAction === "stop" ? undefined : requestCancel}
                    />
                  )}
                </>
              )}
            </div>
            {items.length > 0 && (
              <TranscriptJump
                away={!following}
                hasNew={firstNewId !== null}
                askAt={askPlace === "above" || askPlace === "below" ? askPlace : null}
                onScrollToBottom={jumpToBottom}
                onJumpToNew={jumpToNew}
                onJumpToAsk={jumpToAsk}
              />
            )}
          </div>

          <Composer
            isFileDragOver={isFileDragOver}
            scheduleInvalid={scheduleInvalid}
            running={running}
            kenRunning={kenRunning}
            autopilotReviewing={autopilotReviewing}
            scheduleDraft={scheduleDraft}
            input={input}
            caret={caret}
            fillScheduleInterval={fillScheduleInterval}
            slashOpen={slashOpen}
            slashMatches={slashMatches}
            clampedSlashIndex={clampedSlashIndex}
            pickSlashCommand={pickSlashCommand}
            setSlashIndex={setSlashIndex}
            mentionOpen={mentionOpen}
            fileMatches={fileMatches}
            clampedFileIndex={clampedFileIndex}
            mention={mention}
            pickMentionFile={pickMentionFile}
            setFileIndex={setFileIndex}
            attachments={attachments}
            removeAttachment={removeAttachment}
            mentionedPaths={mentionedPaths}
            removeMentionChip={removeMentionChip}
            visibleQueuedMessages={visibleQueuedMessages}
            handleCancelQueued={handleCancelQueued}
            fileInputRef={fileInputRef}
            addFiles={addFiles}
            phoneComposer={phoneComposer}
            workspaceMode={workspaceMode}
            enhanceAnim={enhanceAnim}
            onEnhanceAnimDone={onEnhanceAnimDone}
            kenActive={kenActive}
            kenInputParts={kenInputParts}
            attachInput={attachInput}
            displayPlaceholder={displayPlaceholder}
            setInput={setInput}
            onKeystroke={() => {
              const now = Date.now();
              if (!running && now - lastKeystrokeAtRef.current > 4 * 60_000) {
                void prewarmCache();
              }
              lastKeystrokeAtRef.current = now;
            }}
            setCaret={setCaret}
            historyIndex={historyIndex}
            setHistoryIndex={setHistoryIndex}
            enhancement={enhancement}
            setEnhancement={setEnhancement}
            updateMention={updateMention}
            setMention={setMention}
            navigateHistory={navigateHistory}
            submit={submit}
            cancelling={cancelling}
            requestCancel={requestCancel}
            showDictation={showDictation}
            dictation={dictation}
            sendDisabled={sendDisabled}
            attachmentsLoading={attachmentsLoading}
            composerAction={composerAction}
            enhanceHintVisible={enhanceHintVisible}
            dictating={dictating}
            enhancing={enhancing}
            runEnhance={runEnhance}
            onDictated={onDictated}
            setDictation={setDictation}
            tools={composerTools}
          />
        </Activity>

        <UpdateBanner update={appUpdate} />
        <NewPairingNotice key="new-pairing-notice" active={kleioRemote.status?.active ?? null} />
      </WorkPage>

      {/* Over the whole window: outside the session, so the sides are under it too. */}
      <div className="app app-session rf-over">
        {workspaceMode === "code" && showInitGit && (
          <InitGitModal
            defaultName={defaultRepoName}
            onClose={() => setShowInitGit(false)}
            onInitialize={(prompt) => {
              setShowInitGit(false);
              submitText(prompt, "Initializing Git\u2026");
            }}
          />
        )}

        {confirmNewSession && (
          <ConfirmModal
            title={workspaceMode === "chat" ? "New Chat" : "New Session"}
            // Nothing is cleared: `newSession()` writes a NEW session file and
            // leaves the old one on disk, still listed and re-openable. Saying
            // "will be cleared" made a safe action read as destructive.
            message="Start fresh? This conversation stays saved."
            confirmLabel={workspaceMode === "chat" ? "New Chat" : "New Session"}
            busy={newSessionBusy}
            onConfirm={() => void startNewSession()}
            onClose={() => setConfirmNewSession(false)}
          />
        )}

        {dirPicker === "add-dir" && activeRemote && (
          <HostFoldersModal
            host={activeRemote.host}
            onClose={() => setDirPicker(null)}
            onPick={(folder) => {
              setDirPicker(null);
              submitText(`/add-dir ${folder.path}`, "/add-dir");
            }}
          />
        )}
        {dirPicker === "remove-dir" && (
          <RemoveDirModal
            roots={state?.additionalRoots ?? []}
            onClose={() => setDirPicker(null)}
            onPick={(root) => {
              setDirPicker(null);
              submitText(`/remove-dir ${root}`, "/remove-dir");
            }}
          />
        )}

        {/* Always mounted: an MCP server can ask for input at any moment, in any
          workspace mode, and its tool call stays blocked until we answer. */}
        <McpElicitModal />

        {workspaceMode === "code" && planReview !== null && (
          <PlanReviewModal
            key={planReviewAttempt}
            content={planReview}
            // Autopilot Ken reviews submitted plans himself; the indicator tells
            // the user, but manual Accept/Reject stays live and always wins.
            kenReviewing={autopilotReviewing}
            onAccept={acceptPlan}
            onFeedback={sendPlanFeedback}
            onReject={rejectPlan}
          />
        )}

        {showSessionHelp && (
          <Suspense fallback={null}>
            <SessionHelp mode={workspaceMode} onClose={() => setShowSessionHelp(false)} />
          </Suspense>
        )}
        {showKleioRemote && <RemoteHostModal onClose={() => setShowKleioRemote(false)} />}
        {showKleioOverlay && kleioRemote.status?.active && (
          <div className="kleio-overlay">
            <KleioScreen {...kleioScreenProps(() => setShowKleioOverlay(false))} />
          </div>
        )}
        {showScorecard && progress && (
          <ScorecardModal snapshot={progress} onClose={() => setShowScorecard(false)} />
        )}

        {/* Settings reached from the menu-bar tray. Rendered in every view branch
          (Home, picker, workspace) because the tray targets a WINDOW and can't
          know which of the three it is showing. */}
        {showTraySettings && <SettingsModal onClose={closeTraySettings} />}

        {/* Workspace toasts (saved transcript, Remote on/off, a failed restart)
          need their own host: the one in the Home/Settings branch isn't mounted here. */}
        <Toaster />
      </div>
    </>
  );
}

export default App;
