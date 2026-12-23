// @vitest-environment jsdom
import { createRef, type ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelKen, openImageDataUrl, type FileHit, type SlashCommand } from "./agent";
import { AttachmentBar } from "./AttachmentBar";
import { Composer } from "./Composer";
import { FileViewerProvider } from "./kleio/FileViewerProvider";

vi.mock("./agent", () => ({
  cancelKen: vi.fn(),
  cycleThinking: vi.fn(),
  killTask: vi.fn(),
  openImageDataUrl: vi.fn(),
  getSubscriptionUsage: vi.fn(() => new Promise(() => {})),
  searchFiles: vi.fn(async () => []),
}));

type Props = ComponentProps<typeof Composer>;
const COMMANDS = [
  { name: "review", aliases: [], description: "Look over the changes" },
  { name: "scan", aliases: [], description: "Find dead code" },
] as unknown as SlashCommand[];
const FILES = [
  { name: "App.tsx", path: "src/App.tsx" },
  { name: "api.ts", path: "src/api.ts" },
] as FileHit[];

const phone = (on: boolean) => document.documentElement.classList.toggle("platform-ios", on);
beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no scrolling; the menus bring their row into view.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  phone(false);
  document.documentElement.classList.remove("keyboard-open");
});

function show(over: Partial<Props> = {}, model: Partial<Props["tools"]["model"]> = {}) {
  const props: Props = {
    isFileDragOver: false,
    scheduleInvalid: false,
    running: false,
    kenRunning: false,
    autopilotReviewing: false,
    scheduleDraft: false,
    input: "hello",
    caret: 5,
    fillScheduleInterval: vi.fn(),
    slashOpen: false,
    slashMatches: COMMANDS,
    clampedSlashIndex: 0,
    pickSlashCommand: vi.fn(),
    setSlashIndex: vi.fn(),
    mentionOpen: false,
    fileMatches: FILES,
    clampedFileIndex: 0,
    mention: null,
    pickMentionFile: vi.fn(),
    setFileIndex: vi.fn(),
    attachments: [],
    removeAttachment: vi.fn(),
    mentionedPaths: [],
    removeMentionChip: vi.fn(),
    visibleQueuedMessages: [],
    handleCancelQueued: vi.fn(),
    fileInputRef: createRef<HTMLInputElement>(),
    addFiles: vi.fn(async () => {}),
    phoneComposer: false,
    workspaceMode: "code",
    enhanceAnim: null,
    onEnhanceAnimDone: vi.fn(),
    kenActive: false,
    kenInputParts: null,
    attachInput: vi.fn(),
    displayPlaceholder: "Ask Kleio",
    setInput: vi.fn(),
    onKeystroke: vi.fn(),
    setCaret: vi.fn(),
    historyIndex: null,
    setHistoryIndex: vi.fn(),
    enhancement: null,
    setEnhancement: vi.fn(),
    updateMention: vi.fn(),
    setMention: vi.fn(),
    navigateHistory: vi.fn(() => true),
    submit: vi.fn(),
    cancelling: false,
    requestCancel: vi.fn(),
    showDictation: false,
    dictation: null,
    sendDisabled: false,
    attachmentsLoading: false,
    composerAction: "send",
    enhanceHintVisible: true,
    dictating: false,
    enhancing: false,
    runEnhance: vi.fn(async () => {}),
    onDictated: vi.fn(),
    setDictation: vi.fn(),
    tools: {
      commands: COMMANDS,
      onCommand: vi.fn(),
      onHelper: vi.fn(),
      onFile: vi.fn(),
      model: {
        models: [
          { id: "claude-sonnet-5", name: "Claude Sonnet 5", provider: "anthropic" },
          { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", provider: "openai" },
        ],
        currentModel: "claude-sonnet-5",
        thinkingLevel: "low",
        thinkingLevels: ["low", "high"],
        busy: false,
        onUseModel: vi.fn(),
        onThinking: vi.fn(),
        ...model,
      },
      strip: {
        mode: "code",
        ready: true,
        switches: [],
        behind: { tasks: [], schedules: [], onStopSchedule: vi.fn() },
        planMode: false,
        kind: { value: "general", started: false, busy: false, onPick: vi.fn() },
        destination: null,
        memory: { percent: 0, used: 0, size: 0 },
        provider: "anthropic",
        specialists: false,
        onGuide: vi.fn(),
      },
    },
    ...over,
  };
  return { ...render(<Composer {...props} />), props };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Kleio" });
const press = (key: string, more = {}) => fireEvent.keyDown(box(), { key, ...more });

describe("Composer, Send and Stop", () => {
  it("sends, and can't with nothing to send", () => {
    const { props } = show();
    fireEvent.click(button("Send"));
    expect(props.submit).toHaveBeenCalledOnce();
    cleanup();
    show({ sendDisabled: true, attachmentsLoading: true });
    expect(button("Send").disabled).toBe(true);
    expect(button("Send").title).toBe("Loading attachments…");
  });

  it("stops a run with the same button, once", () => {
    const { props } = show({ running: true, composerAction: "stop", input: "" });
    expect(button("Stop").title).toBe("Stop the run");
    fireEvent.click(button("Stop"));
    expect(props.requestCancel).toHaveBeenCalledOnce();
    expect(props.submit).not.toHaveBeenCalled();
    cleanup();
    show({ running: true, composerAction: "stop", cancelling: true });
    expect(button("Stop").disabled).toBe(true);
  });

  it("still sends mid-run when what is typed can go", () => {
    const { props } = show({ running: true, composerAction: "send", sendDisabled: true });
    fireEvent.click(button("Send"));
    expect(props.submit).toHaveBeenCalledOnce();
    expect(props.requestCancel).not.toHaveBeenCalled();
  });

  it.each(["running", "kenRunning", "autopilotReviewing"] as const)(
    "shows it is busy: %s",
    (who) => {
      expect(show({ [who]: true }).container.querySelector(".rf-box.is-busy")).not.toBeNull();
      cleanup();
      expect(show().container.querySelector(".rf-box.is-busy")).toBeNull();
    },
  );
});

describe("Composer, keys", () => {
  it("sends on Return and starts a line on Shift Return", () => {
    const { props } = show();
    expect(press("Enter", { shiftKey: true })).toBe(true);
    expect(props.submit).not.toHaveBeenCalled();
    expect(press("Enter")).toBe(false);
    expect(props.submit).toHaveBeenCalledOnce();
  });

  it("adds a line on the phone's own Return, except during a run", () => {
    phone(true);
    document.documentElement.classList.add("keyboard-open");
    const idle = show({ phoneComposer: true });
    expect(press("Enter")).toBe(true);
    expect(idle.props.submit).not.toHaveBeenCalled();
    cleanup();
    const mid = show({ phoneComposer: true, running: true });
    press("Enter");
    expect(mid.props.submit).toHaveBeenCalledOnce();
  });

  it("stops the run on Escape, or the Helper when only it is answering", () => {
    const run = show({ running: true, kenRunning: true });
    press("Escape");
    expect(run.props.requestCancel).toHaveBeenCalledOnce();
    expect(cancelKen).not.toHaveBeenCalled();
    cleanup();
    const helper = show({ kenRunning: true });
    press("Escape");
    expect(cancelKen).toHaveBeenCalledOnce();
    expect(helper.props.requestCancel).not.toHaveBeenCalled();
  });

  it("picks from the command menu instead of sending, and Escape clears it", () => {
    const { props } = show({ slashOpen: true, input: "/s", clampedSlashIndex: 1, running: true });
    press("Enter");
    press("Tab");
    expect(props.pickSlashCommand).toHaveBeenCalledTimes(2);
    expect(props.pickSlashCommand).toHaveBeenCalledWith(COMMANDS[1]);
    expect(props.submit).not.toHaveBeenCalled();
    press("ArrowDown");
    const next = vi.mocked(props.setSlashIndex).mock.lastCall![0] as (at: number) => number;
    expect([next(0), next(1)]).toEqual([1, 0]);
    press("Escape");
    expect(props.setInput).toHaveBeenCalledWith("");
    expect(props.requestCancel).not.toHaveBeenCalled();
  });

  it("picks from the file menu instead of sending, and Escape closes it", () => {
    const { props } = show({ mentionOpen: true, mention: { query: "a", start: 0 } });
    press("Enter");
    expect(props.pickMentionFile).toHaveBeenCalledWith(FILES[0]);
    expect(props.submit).not.toHaveBeenCalled();
    press("ArrowUp");
    const next = vi.mocked(props.setFileIndex).mock.lastCall![0] as (at: number) => number;
    expect(next(0)).toBe(1);
    press("Escape");
    expect(props.setMention).toHaveBeenCalledWith(null);
  });

  it("goes through what was sent with the arrows", () => {
    const { props } = show();
    expect(press("ArrowUp")).toBe(false);
    expect(props.navigateHistory).toHaveBeenCalledWith(-1, box());
    vi.mocked(props.navigateHistory).mockReturnValue(false);
    // Declined: the cursor moves as usual.
    expect(press("ArrowDown")).toBe(true);
  });

  it("holds still while the draft is being made clearer", () => {
    const { props } = show({ enhanceAnim: { oldText: "hello", newText: null } });
    expect(box().readOnly).toBe(true);
    expect(press("Enter")).toBe(false);
    expect(props.submit).not.toHaveBeenCalled();
  });
});

describe("Composer, the draft", () => {
  it("takes typing, leaves history and drops a clearer version that no longer matches", () => {
    const { props } = show({ historyIndex: 2, enhancement: { plain: "hello", segments: [] } });
    fireEvent.change(box(), { target: { value: "hello you" } });
    expect(props.onKeystroke).toHaveBeenCalledOnce();
    expect(props.setInput).toHaveBeenCalledWith("hello you");
    expect(props.setHistoryIndex).toHaveBeenCalledWith(null);
    expect(props.setEnhancement).toHaveBeenCalledWith(null);
    expect(props.updateMention).toHaveBeenCalledWith("hello you", 9);
  });

  it("attaches pasted and picked files, and pastes words as usual", () => {
    const { props, container } = show();
    const file = new File(["x"], "a.png", { type: "image/png" });
    expect(fireEvent.paste(box(), { clipboardData: { files: [] } })).toBe(true);
    expect(props.addFiles).not.toHaveBeenCalled();
    expect(fireEvent.paste(box(), { clipboardData: { files: [file] } })).toBe(false);
    expect(props.addFiles).toHaveBeenCalledWith([file]);
    const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const click = vi.spyOn(picker, "click").mockImplementation(() => {});
    fireEvent.click(button("Attach"));
    expect(click).toHaveBeenCalledOnce();
    fireEvent.change(picker, { target: { files: [file] } });
    expect(props.addFiles).toHaveBeenCalledTimes(2);
  });

  it("marks a word to the Helper, and shows a file held over it or a wrong schedule", () => {
    const { container } = show({
      kenActive: true,
      kenInputParts: { lead: "", token: "@help", rest: " why?" },
      input: "@help why?",
      isFileDragOver: true,
      scheduleInvalid: true,
    });
    const copy = container.querySelector(".ken-input-highlight")!;
    expect(copy.textContent).toBe("@help why?");
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".rf-box.is-over.is-wrong")).not.toBeNull();
  });

  it.each([
    [{}, false, "Make it clearer"],
    [{ enhanceHintVisible: false }, true, "Make it clearer"],
    [{ dictating: true }, true, "Make it clearer"],
    [{ enhancing: true }, true, "Making it clearer"],
  ])("makes the draft clearer only when it can: %j", (over, disabled, name) => {
    const { props } = show(over);
    expect(button(name).disabled).toBe(disabled);
    fireEvent.click(button(name));
    expect(props.runEnhance).toHaveBeenCalledTimes(disabled ? 0 : 1);
  });
});

describe("Composer on a Mac", () => {
  it("opens the model picker on its search, and Escape gives the button its focus back", async () => {
    const { props } = show();
    const model = button("Model: Sonnet 5, thinking low");
    expect(model.getAttribute("aria-expanded")).toBe("false");
    model.focus();
    fireEvent.click(model);
    const panel = screen.getByRole("dialog", { name: "Model" });
    expect(model.getAttribute("aria-expanded")).toBe("true");
    expect(model.getAttribute("aria-controls")).toBe(panel.id);
    const search = within(panel).getByRole("searchbox", { name: "Search models" });
    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.click(within(panel).getByRole("button", { name: /Sol/ }));
    expect(props.tools.model.onUseModel).toHaveBeenCalledWith("gpt-6.1-sol");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(model);
    expect(props.requestCancel).not.toHaveBeenCalled();
  });

  it("puts a command or the Helper into the message from its buttons", () => {
    const { props } = show();
    fireEvent.click(button("Commands"));
    fireEvent.click(button(/^\/scan/));
    expect(props.tools.onCommand).toHaveBeenCalledWith(COMMANDS[1]);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button("Mention a file or your Helper"));
    fireEvent.click(button(/^Your Helper/));
    expect(props.tools.onHelper).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("has the strip, not the phone's bar", () => {
    show();
    expect(screen.getByRole("group", { name: "Session" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Tools" })).toBeNull();
    cleanup();
    show({ workspaceMode: "chat" });
    expect(screen.queryByRole("button", { name: /^Mention/ })).toBeNull();
  });
});

it("keeps the phone's bar to four things, with the rest in Tools", () => {
  phone(true);
  const { container } = show({ phoneComposer: true });
  const bar = container.querySelector<HTMLElement>(".rf-bar-row")!;
  expect(
    within(bar)
      .getAllByRole("button")
      .map((each) => each.getAttribute("aria-label")),
  ).toEqual(["Tools", "Send"]);
  expect(bar.contains(box())).toBe(true);
  expect(screen.queryByRole("group", { name: "Session" })).toBeNull();
  expect(button(/^Model and settings/).textContent).toBe("Sonnet 5, Low");
  fireEvent.click(button("Tools"));
  expect(screen.getByRole("dialog", { name: "Tools" })).toBeDefined();
});

// Regression: a specialist's message box handed the picture's data to the
// project opener, which takes a path, and on an iPhone a chat's did nothing.
it("opens a picture waiting to be sent in the viewer, under its own name", async () => {
  phone(true);
  const previewUrl = "data:image/png;base64,d2FpdGluZw==";
  const waiting = [{ id: 1, name: "holiday.png", kind: "image", previewUrl }] as never;
  render(
    <FileViewerProvider>
      <AttachmentBar attachments={waiting} onRemove={vi.fn()} />
    </FileViewerProvider>,
  );
  fireEvent.click(button("Open holiday.png"));
  const viewer = await screen.findByRole("dialog", { name: "holiday.png" });
  expect(within(viewer).getByRole("img", { name: "holiday.png" }).getAttribute("src")).toBe(
    previewUrl,
  );
  expect(openImageDataUrl).not.toHaveBeenCalled();
});
