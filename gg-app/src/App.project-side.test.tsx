// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState, HistoryEntry, ProjectTask, SidecarEvent } from "./agent";
import { SETUP_SEEN_KEY } from "./app-entry-view";

mockWindows("main");
mockIPC(() => new Promise(() => {}));
const { default: App } = await import("./App");
const agent = await import("./agent");
const scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

const REPO = "https://github.com/acme/cookbook";
const STATE: AgentState = {
  cwd: "/workspaces/chrome",
  mode: "code",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  running: false,
  isGitRepo: true,
  gitBranch: "main",
  gitDirtyFileCount: 3,
  gitHubPRs: 7,
  gitHubIssues: 1,
  gitHubRepoUrl: REPO,
};
const TASK: ProjectTask = {
  id: "t1",
  title: "Add export",
  prompt: "Add it",
  status: "pending",
  createdAt: "",
};
const row = (path: string, preview: string) => ({
  id: path,
  path,
  preview,
  lastActiveDisplay: "now",
  lastActiveMs: Date.now(),
  messageCount: 2,
});

/** jsdom lays nothing out, so the page is as wide as a test says. */
function pageWidth(px: number): void {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => px,
  });
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  localStorage.setItem(SETUP_SEEN_KEY, "1");
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.classList.remove("platform-ios");
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
  if (scrollToDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

interface Host {
  container: HTMLElement;
  calls: { command: string; args: unknown }[];
  count: (command: string) => number;
  emit: (event: SidecarEvent) => void;
}

/** Opens the window on a session. `git` is what the host says of the project's Git. */
async function openWork(
  state: AgentState = STATE,
  {
    git,
    histories = {},
    path = null,
  }: {
    git?: unknown;
    histories?: Record<string, HistoryEntry[]>;
    path?: string | null;
  } = {},
): Promise<Host> {
  const listeners = new Set<(event: SidecarEvent) => void>();
  vi.spyOn(agent, "subscribe").mockImplementation((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  });
  const calls: Host["calls"] = [];
  let sessionPath = path;
  mockWindows("main");
  mockIPC((command, args) => {
    calls.push({ command, args });
    const sent = args as Record<string, unknown>;
    switch (command) {
      case "window_restore_target":
        return { mode: state.mode, cwd: state.cwd, sessionPath };
      case "sidecar_port":
        return 12345;
      case "agent_state":
        return state;
      case "agent_models":
        return { models: [{ id: state.model, provider: state.provider }] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [TASK] };
      case "agent_history":
        return { history: histories[sessionPath ?? ""] ?? [] };
      case "agent_projects":
        return {
          projects: [
            { name: "chrome", path: state.cwd, lastActiveDisplay: "now", sources: ["ggcoder"] },
          ],
        };
      case "agent_sessions":
        return {
          sessions: Object.entries(histories).map(([at, said]) => row(at, said[0]?.text ?? "")),
        };
      case "select_project":
        sessionPath = sent.sessionPath as string | null;
        return null;
      case "agent_request":
        // The host can rename, so the session goes by the name it was given.
        if (String(sent.path).startsWith("/sessions/peek")) return { status: 200, body: {} };
        if (sent.path === "/git/changes" && git === "waiting") return new Promise(() => {});
        return sent.path === "/git/changes" && git
          ? { status: 200, body: git }
          : { status: 404, body: { error: "not found" } };
      case "agent_prompt":
      case "agent_cancel":
      case "agent_run_tasks":
      case "open_url":
      case "plugin:log|log":
        return null;
      default:
        return new Promise(() => {});
    }
  });
  const { container } = render(<App />);
  await screen.findByRole("textbox");
  return {
    container,
    calls,
    emit: (event) => {
      if (event.type === "session_reset") sessionPath = null;
      for (const listener of listeners) listener(event);
    },
    count: (command) => calls.filter((call) => call.command === command).length,
  };
}

const NO_GIT = { repo: false };
const GIT = {
  repo: true,
  branch: "main",
  detached: false,
  head: "abc1234",
  upstream: null,
  ahead: 0,
  behind: 0,
  state: "clean",
  files: [],
  added: 0,
  removed: 0,
  more: 0,
  commits: [],
  github: null,
};
const openProject = async (): Promise<HTMLElement> => {
  fireEvent.click(await screen.findByRole("button", { name: "Show project" }));
  const side = await screen.findByRole("complementary", { name: "Project" });
  await within(side).findByRole("button", { name: /^Notes/ });
  return side;
};
const views = (side: HTMLElement): (string | null)[] =>
  [...within(side).getByRole("group", { name: "Show" }).querySelectorAll("button")].map(
    (button) => button.textContent,
  );

describe("the project beside a Code session", () => {
  it("shows the branch and the counts it knows, and nothing until it is asked for", async () => {
    const { calls } = await openWork(STATE, { git: "waiting" });
    const asked = (): boolean =>
      calls.some((call) => (call.args as { path?: string } | undefined)?.path === "/git/changes");
    expect(asked()).toBe(false);
    const side = await openProject();
    expect(asked()).toBe(true);
    expect(within(side).getByRole("button", { name: "On main, switch branch" })).toBeDefined();
    expect(views(side)).toEqual(["Changes3", "Branches", "Issues1", "Pull requests7"]);
  });

  it("has GitHub's views only for a project that is on GitHub", async () => {
    await openWork({ ...STATE, gitHubRepoUrl: null }, { git: GIT });
    let side = await openProject();
    await waitFor(() => expect(views(side)).toEqual(["Changes", "Branches"]));
    expect(within(side).queryByRole("button", { name: /on GitHub$/ })).toBeNull();
    cleanup();
    await openWork(STATE, { git: { ...GIT, github: "acme/cookbook" } });
    side = await openProject();
    await waitFor(() =>
      expect(views(side)).toEqual(["Changes", "Branches", "Issues1", "Pull requests7"]),
    );
  });

  it("opens the repository through the app's open_url, and keeps the draft", async () => {
    const { calls } = await openWork(STATE, { git: GIT });
    const draft = screen.getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(draft, { target: { value: "half a thought" } });
    const side = await openProject();
    fireEvent.click(within(side).getByRole("button", { name: "Open chrome on GitHub" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.command === "open_url").map((call) => call.args)).toEqual([
        { url: REPO },
      ]),
    );
    fireEvent.click(within(side).getByRole("button", { name: "On main, switch branch" }));
    expect(await within(side).findByRole("region", { name: "Branches, scrollable" })).toBeDefined();
    expect(screen.getByRole("textbox")).toBe(draft);
    expect(draft.value).toBe("half a thought");
  });

  it("offers to set up Git in a folder without it", async () => {
    await openWork({ ...STATE, isGitRepo: false, gitBranch: null }, { git: NO_GIT });
    const side = await openProject();
    fireEvent.click(await within(side).findByRole("button", { name: "Set up Git" }));
    expect(await screen.findByRole("dialog", { name: "Initialize Git" })).toBeDefined();
  });

  it("closes the iPhone's sheet when Git is set up from it", async () => {
    document.documentElement.classList.add("platform-ios");
    await openWork({ ...STATE, isGitRepo: false, gitBranch: null }, { git: NO_GIT });
    fireEvent.click(await screen.findByRole("button", { name: /^Project/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Set up Git" }));
    expect(await screen.findByRole("dialog", { name: "Initialize Git" })).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "chrome" })).toBeNull());
  });

  it.each(["platform-macos", "platform-ios"])(
    "says what GitHub's checks came to with the project shut: %s",
    async (platform) => {
      document.documentElement.classList.add(platform);
      const ci = { key: "a", url: REPO, total: 6, completed: 4, failed: 0 };
      const { container, emit } = await openWork(
        { ...STATE, gitHubCI: { ...ci, active: true, conclusion: null } },
        { git: GIT },
      );
      const top = within(container.querySelector<HTMLElement>(".rf-top")!);
      expect(await top.findByRole("button", { name: /^CI running/ })).toBeDefined();
      const failed = { ...ci, completed: 6, failed: 1, active: false, conclusion: "failure" };
      act(() => emit({ type: "extras", data: { gitHubCI: failed } }));
      expect(await top.findByRole("button", { name: /^CI failed/ })).toBeDefined();
      expect(top.getByRole("button", { name: "Dismiss CI failure" })).toBeDefined();
      document.documentElement.classList.remove(platform);
    },
  );

  it("reads the tasks again each time they are looked at", async () => {
    const { count } = await openWork(STATE, { git: GIT });
    const side = await openProject();
    const before = count("agent_tasks");
    fireEvent.click(within(side).getByRole("button", { name: /^Tasks/ }));
    expect(await within(side).findByText("Add export")).toBeDefined();
    await waitFor(() => expect(count("agent_tasks")).toBe(before + 1));
    fireEvent.click(within(side).getByRole("button", { name: /^Notes/ }));
    fireEvent.click(within(side).getByRole("button", { name: /^Tasks/ }));
    await waitFor(() => expect(count("agent_tasks")).toBe(before + 2));
  });
});

describe("the two sides", () => {
  it.each([
    [800, []],
    [1024, ["Sessions"]],
    [1400, ["Sessions", "Project"]],
  ])("dock where there is room: %i wide", async (width, docked) => {
    pageWidth(width);
    const { container } = await openWork(STATE, { git: GIT });
    await waitFor(() => expect(container.querySelectorAll(".rf-side")).toHaveLength(2));
    expect(
      [...container.querySelectorAll(".rf-side.is-open")].map((el) =>
        el.getAttribute("aria-label"),
      ),
    ).toEqual(docked);
  });

  it("closes an open side on Escape before it stops a run", async () => {
    const { count } = await openWork({ ...STATE, running: true }, { git: GIT });
    const side = await openProject();
    expect(side.classList.contains("is-over")).toBe(true);
    const box = screen.getByRole("textbox");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(side.classList.contains("is-over")).toBe(false);
    expect(count("agent_cancel")).toBe(0);
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(count("agent_cancel")).toBe(1));
  });

  it("opens another session from the left, and keeps nothing of the last one", async () => {
    pageWidth(1400);
    const { container, calls } = await openWork(STATE, {
      git: GIT,
      path: "/sessions/a.jsonl",
      histories: {
        "/sessions/a.jsonl": [
          { role: "user", text: "Plan my week" },
          { role: "assistant", text: "Gladly." },
        ],
        "/sessions/b.jsonl": [
          { role: "user", text: "Fix the login" },
          { role: "assistant", text: "Fixed." },
        ],
      },
    });
    await screen.findByText("Gladly.");
    const left = screen.getByRole("complementary", { name: "Sessions" });
    const other = await within(left).findByRole("button", { name: /^Fix the login/ });
    fireEvent.click(other);
    expect(await screen.findByText("Fixed.")).toBeDefined();
    expect(calls.find((call) => call.command === "select_project")?.args).toMatchObject({
      mode: "code",
      cwd: STATE.cwd,
      sessionPath: "/sessions/b.jsonl",
    });
    expect(screen.queryByText("Gladly.")).toBeNull();
    expect(container.querySelectorAll('[data-kind="user"], .user-msg')).toHaveLength(1);
    expect(await screen.findByRole("heading", { name: "Fix the login" })).toBeDefined();
  });
});

describe("another session's name", () => {
  it("is gone once a new session has its first message", async () => {
    const { emit } = await openWork(STATE, {
      git: GIT,
      path: "/sessions/a.jsonl",
      histories: { "/sessions/a.jsonl": [{ role: "user", text: "Plan my week" }] },
    });
    await screen.findByRole("heading", { name: "Plan my week" });
    fireEvent.click(document.querySelector(".rf-title")!);
    expect(await screen.findByRole("button", { name: "Rename" })).toBeDefined();
    fireEvent.click(document.querySelector(".rf-title")!);

    act(() => emit({ type: "session_reset", data: {} }));
    expect(await screen.findByRole("heading", { name: "New session" })).toBeDefined();
    const draft = screen.getByRole("textbox");
    fireEvent.change(draft, { target: { value: "Fix the login" } });
    fireEvent.keyDown(draft, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "Fix the login" })).toBeDefined();
    // Renaming now would have renamed the last session.
    fireEvent.click(document.querySelector(".rf-title")!);
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  });
});

describe("the project on the iPhone", () => {
  beforeEach(() => document.documentElement.classList.add("platform-ios"));

  it("has no sides, only a sheet behind its button", async () => {
    const { container } = await openWork(STATE, { git: GIT });
    const button = await screen.findByRole("button", { name: "Project, 3 files changed" });
    expect(container.querySelector(".rf-side, .rf-side-edge")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Show (project|sessions)$/ })).toBeNull();
    fireEvent.click(button);
    expect(await screen.findByRole("dialog", { name: "chrome" })).toBeDefined();
  });

  it("puts the sheet away when work starts from it", async () => {
    const { calls } = await openWork(STATE, { git: GIT });
    fireEvent.click(await screen.findByRole("button", { name: /^Project/ }));
    const sheet = await screen.findByRole("dialog", { name: "chrome" });
    fireEvent.click(await within(sheet).findByRole("button", { name: /^Tasks/ }));
    fireEvent.click(await within(sheet).findByRole("button", { name: "Run Add export" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "chrome" })).toBeNull());
    expect(calls.find((call) => call.command === "agent_run_tasks")?.args).toEqual({
      id: "t1",
      all: false,
    });
  });

  it("is named About this chat beside a chat", async () => {
    await openWork({ ...STATE, mode: "chat" });
    fireEvent.click(await screen.findByRole("button", { name: "About this chat" }));
    expect(await screen.findByRole("dialog", { name: "This chat" })).toBeDefined();
  });
});
