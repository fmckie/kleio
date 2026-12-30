// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSubscriptionUsage, killTask, searchFiles, type SlashCommand } from "../../../agent";
import { useTools, type ComposerTools } from "./Tools";

vi.mock("../../../agent", () => ({
  cycleThinking: vi.fn(),
  getSubscriptionUsage: vi.fn(),
  killTask: vi.fn(),
  searchFiles: vi.fn(),
}));

const COMMANDS = [
  { name: "review", aliases: ["check"], description: "Look over the changes" },
  { name: "scan", aliases: [], description: "Find dead code" },
] as unknown as SlashCommand[];
const FILE = { name: "App.tsx", path: "src/App.tsx" };

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.classList.add("platform-ios");
  vi.mocked(getSubscriptionUsage).mockReturnValue(new Promise(() => {}));
  vi.mocked(searchFiles).mockResolvedValue([FILE] as Awaited<ReturnType<typeof searchFiles>>);
});
afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("platform-ios");
});

type Over = {
  strip?: Partial<ComposerTools["strip"]>;
  model?: Partial<ComposerTools["model"]>;
  commands?: SlashCommand[];
  clearerReady?: boolean;
};
function show({ strip, model, commands = COMMANDS, clearerReady = true }: Over = {}) {
  const attach = vi.fn();
  const clearer = vi.fn();
  const tools: ComposerTools = {
    commands,
    onCommand: vi.fn(),
    onHelper: vi.fn(),
    onFile: vi.fn(),
    model: {
      models: [
        { id: "claude-sonnet-5", name: "Claude Sonnet 5", provider: "anthropic" },
        { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", provider: "openai" },
      ],
      currentModel: "claude-sonnet-5",
      thinkingLevel: "medium",
      thinkingLevels: ["low", "medium"],
      busy: false,
      onUseModel: vi.fn(),
      onThinking: vi.fn(),
      ...model,
    },
    strip: {
      mode: "code",
      ready: true,
      switches: [
        { name: "Autopilot", on: true, disabled: false, why: "Checks the work", flip: vi.fn() },
        { name: "TLDR", on: false, disabled: false, why: "Shorter replies", flip: vi.fn() },
      ],
      behind: { tasks: [], schedules: [], onStopSchedule: vi.fn() },
      planMode: false,
      kind: { value: "general", started: false, busy: false, onPick: vi.fn() },
      destination: null,
      memory: { percent: 42, used: 84_000, size: 200_000 },
      provider: "anthropic",
      specialists: false,
      onGuide: vi.fn(),
      ...strip,
    },
  };
  function Bar() {
    const { plus, line, sheet } = useTools(tools, {
      attach,
      clearer: { ready: clearerReady, run: clearer },
    });
    return (
      <>
        <textarea aria-label="Message" />
        {plus}
        {line}
        {sheet}
      </>
    );
  }
  render(<Bar />);
  return { tools, attach, clearer };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const line = () => button(/^Model and settings/);
const openTools = () => {
  fireEvent.click(button("Tools"));
  return within(screen.getByRole("dialog", { name: "Tools" }));
};
/** Opens one thing from Tools, which takes its place. */
const openFrom = (name: string | RegExp, label: string) => {
  fireEvent.click(openTools().getByRole("button", { name }));
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  return within(screen.getByRole("dialog", { name: label }));
};

describe("the line under the message bar", () => {
  it("says the model, how hard it thinks and what is on", () => {
    show();
    expect(line().textContent).toBe("Sonnet 5, Medium, Autopilot on");
  });

  it("adds Plan mode, and leaves out what a session doesn't have", () => {
    show({ strip: { planMode: true, switches: [] }, model: { thinkingLevels: [] } });
    expect(line().textContent).toBe("Sonnet 5, Plan mode");
    cleanup();
    show({ strip: { mode: "chat" } });
    expect(line().textContent).toBe("Sonnet 5, Medium");
  });

  it("waits, empty, until the session has answered", () => {
    show({ strip: { ready: false } });
    expect(line().disabled).toBe(true);
    expect(line().textContent).toBe("");
  });

  it("opens Tools too", () => {
    show();
    fireEvent.click(line());
    expect(screen.getByRole("dialog", { name: "Tools" })).toBeDefined();
  });
});

describe("Tools", () => {
  it("puts the keyboard away as it opens, and goes back to the plus when closed", async () => {
    show();
    const box = screen.getByRole("textbox", { name: "Message" });
    box.focus();
    openTools();
    expect(document.activeElement).not.toBe(box);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(button("Tools"));
  });

  it("attaches, makes the draft clearer and shows around, each closing the sheet", () => {
    const { tools, attach, clearer } = show();
    for (const [name, done] of [
      ["Attach", attach],
      ["Make it clearer", clearer],
      ["Show me around", tools.strip.onGuide],
    ] as const) {
      fireEvent.click(openTools().getByRole("button", { name }));
      expect(done).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  });

  it("can't make an empty draft clearer", () => {
    show({ clearerReady: false });
    expect(
      openTools().getByRole<HTMLButtonElement>("button", { name: "Make it clearer" }).disabled,
    ).toBe(true);
  });

  it("finds a command by its name, its other name or what it does", () => {
    const { tools } = show();
    const sheet = openFrom("Commands", "Commands");
    const search = sheet.getByRole("searchbox", { name: "Search commands" });
    const names = () => sheet.queryAllByRole("button").map((row) => row.textContent);
    expect(names()).toHaveLength(2);
    for (const words of ["/rev", "check", "changes"]) {
      fireEvent.change(search, { target: { value: words } });
      expect(names()).toEqual(["/reviewLook over the changes"]);
    }
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(sheet.getByText("No command by that name.")).toBeDefined();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(sheet.getByRole("button", { name: /scan/ }));
    expect(tools.onCommand).toHaveBeenCalledWith(COMMANDS[1]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("mentions the Helper or a file", async () => {
    const { tools } = show();
    fireEvent.click(openFrom("Mention", "Mention").getByRole("button", { name: /Your Helper/ }));
    expect(tools.onHelper).toHaveBeenCalledOnce();
    fireEvent.click(await openFrom("Mention", "Mention").findByRole("button", { name: /App.tsx/ }));
    expect(tools.onFile).toHaveBeenCalledWith(FILE);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("chooses the model, in the picker the Mac has", () => {
    const { tools } = show();
    fireEvent.click(openFrom(/^Model/, "Model").getByRole("button", { name: /Sol/ }));
    expect(tools.model.onUseModel).toHaveBeenCalledWith("gpt-6.1-sol");
  });

  it("flips a switch and stays open", () => {
    const { tools } = show();
    fireEvent.click(openTools().getByRole("switch", { name: "TLDR" }));
    expect(tools.strip.switches[1]!.flip).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog", { name: "Tools" })).toBeDefined();
  });

  it("has the kind of chat in Chat, in place of what only Code has", () => {
    const { tools } = show({ strip: { mode: "chat" }, commands: [] });
    const sheet = openTools();
    expect(sheet.queryByRole("switch")).toBeNull();
    expect(sheet.queryByRole("button", { name: "Mention" })).toBeNull();
    expect(sheet.queryByRole("button", { name: "Commands" })).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: /^Kind of chat/ }));
    fireEvent.click(screen.getByRole("button", { name: /Research/ }));
    expect(tools.strip.kind.onPick).toHaveBeenCalledWith("research");
    cleanup();
    show();
    expect(openTools().queryByRole("button", { name: /^Kind of chat/ })).toBeNull();
  });

  it("opens Memory with the reading its line shows", () => {
    show();
    expect(openTools().getByRole("button", { name: /^Memory/ }).textContent).toBe("Memory42%");
    cleanup();
    show();
    expect(openFrom(/^Memory/, "Memory").getByText("84K of 200K")).toBeDefined();
  });

  it("has Usage only when the maker says, and Running only when something is", async () => {
    show();
    const quiet = openTools();
    expect(quiet.queryByRole("button", { name: /^Usage/ })).toBeNull();
    expect(quiet.queryByRole("button", { name: /^Running/ })).toBeNull();
    cleanup();

    vi.mocked(getSubscriptionUsage).mockResolvedValue({
      provider: "openai",
      displayName: "ChatGPT",
      connected: true,
      windows: [{ kind: "current", label: "5-hour", usedPercent: 22 }],
      fetchedAt: 0,
    });
    const { tools } = show({
      strip: {
        provider: "openai",
        behind: {
          tasks: [{ id: "t1", pid: 1, command: "pnpm dev", startedAt: 0, exitCode: null }],
          schedules: [
            {
              id: "s1",
              prompt: "check the logs",
              intervalMs: 60_000,
              runCount: null,
              nextRunAt: 0,
              runsCompleted: 0,
            },
          ],
          onStopSchedule: vi.fn(),
        },
      },
    });
    fireEvent.click(await openTools().findByRole("button", { name: /^Usage\s?22%$/ }));
    expect(await screen.findByText("Your ChatGPT plan.")).toBeDefined();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const running = openFrom(/^Running/, "In the background");
    fireEvent.click(running.getByRole("button", { name: "Stop pnpm dev" }));
    expect(killTask).toHaveBeenCalledWith("t1");
    fireEvent.click(running.getByRole("button", { name: "Stop check the logs" }));
    expect(tools.strip.behind.onStopSchedule).toHaveBeenCalledWith("s1");
  });
});
