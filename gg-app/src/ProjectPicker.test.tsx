// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import {
  arrangeAllWindows,
  focusWindowByOffset,
  getSettings,
  importTranscript,
  listHostProjectFolders,
  readProjects,
  readSessions,
  restoreTarget,
  selectProject,
  setProjectHidden,
  waitForReady,
  type DiscoveredProject,
  type RecentSession,
} from "./agent";
import { folderPlace } from "./HostFoldersModal";
import { useKleioRemote } from "./kleio/useKleioRemote";
import { WELCOMES_KEY } from "./kleio/welcomeSeen";
import { ProjectPicker } from "./ProjectPicker";
import { announceSessionRenewed } from "./session-renewal";

vi.mock("./agent", () => ({
  arrangeAllWindows: vi.fn(),
  focusWindowByOffset: vi.fn(),
  getSettings: vi.fn(),
  importTranscript: vi.fn(),
  listHostProjectFolders: vi.fn(),
  readProjects: vi.fn(),
  readSessions: vi.fn(),
  restoreTarget: vi.fn(),
  selectProject: vi.fn(),
  setProjectHidden: vi.fn(),
  waitForReady: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("./kleio/useKleioRemote", () => ({ useKleioRemote: vi.fn() }));
vi.mock("./RadioButton", () => ({ RadioButton: () => <button>Radio</button> }));
vi.mock("./WindowLayoutButton", () => ({ WindowLayoutButton: () => <button>Windows</button> }));
vi.mock("./NewProjectModal", () => ({ NewProjectModal: () => null }));

const getSettingsMock = vi.mocked(getSettings);
const importTranscriptMock = vi.mocked(importTranscript);
const listHostProjectFoldersMock = vi.mocked(listHostProjectFolders);
const openFolderDialogMock = vi.mocked(openFolderDialog);
const useKleioRemoteMock = vi.mocked(useKleioRemote);

/** Not paired, unless a test says otherwise. */
function setPaired(host: string | null): void {
  useKleioRemoteMock.mockReturnValue({
    status: {
      active: host
        ? { base: `https://${host}:8443`, host, deviceId: "d1", label: "Laptop", admin: false }
        : null,
      paired: null,
    },
    refresh: vi.fn(),
  });
}
const readProjectsMock = vi.mocked(readProjects);
const readSessionsMock = vi.mocked(readSessions);
const selectProjectMock = vi.mocked(selectProject);
const setProjectHiddenMock = vi.mocked(setProjectHidden);
const waitForReadyMock = vi.mocked(waitForReady);

const PROJECT: DiscoveredProject = {
  name: "ui-test",
  path: "/Users/dev/ui-test",
  lastActiveDisplay: "1w ago",
  sources: ["claude-code"],
};

const NATIVE_SESSION: RecentSession = {
  id: "gg-1",
  path: "/sessions/gg-1.jsonl",
  preview: "Native GG Coder session",
  lastActiveDisplay: "2m ago",
  messageCount: 4,
};

const FOREIGN_SESSION: RecentSession = {
  id: "cc-1",
  path: "/Users/dev/.claude/projects/-Users-dev-ui-test/cc-1.jsonl",
  preview: "Build a UI dashboard in HTML",
  lastActiveDisplay: "1w ago",
  messageCount: 44,
  source: "claude-code",
};

/** Render the picker already opened on the project's session list. */
async function renderSessionList(sessions: RecentSession[]): Promise<void> {
  getSettingsMock.mockResolvedValue({ projectsRoot: "/Users/dev", configured: true });
  waitForReadyMock.mockResolvedValue();
  readProjectsMock.mockResolvedValue([PROJECT]);
  readSessionsMock.mockResolvedValue(sessions);
  selectProjectMock.mockResolvedValue();

  render(<ProjectPicker nav={nav} onChosen={vi.fn()} initialProjectPath={PROJECT.path} />);
  await screen.findByText(sessions[0]!.preview);
}

const nav = { home: vi.fn(), go: vi.fn(), settings: vi.fn() };
/** A row's details, where it is hidden or renamed. */
const more = (name: string): void => {
  fireEvent.click(screen.getByRole("button", { name: `More about ${name}` }));
};

beforeEach(() => {
  setPaired(null);
  // An older host: it can't rename or look inside, unless a test says so.
  vi.mocked(invoke).mockRejectedValue(new Error("unknown command"));
  readSessionsMock.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.documentElement.classList.remove("platform-ios");
  localStorage.removeItem("kleio.pins");
  localStorage.removeItem("kleio.folds");
});

const OTHER_PROJECT: DiscoveredProject = {
  name: "scratch",
  path: "/private/tmp",
  lastActiveDisplay: "1d ago",
  sources: ["ggcoder"],
};

/** Render the picker on the project list (no deep link). */
async function renderProjectList(projects: DiscoveredProject[]): Promise<void> {
  getSettingsMock.mockResolvedValue({ projectsRoot: "/Users/dev", configured: true });
  waitForReadyMock.mockResolvedValue();
  readProjectsMock.mockResolvedValue(projects);

  render(<ProjectPicker nav={nav} onChosen={vi.fn()} />);
  await screen.findByText(projects[0]!.name);
}

describe("ProjectPicker window shortcuts", () => {
  it("leaves them to App's one listener, so a press moves one window, not two", async () => {
    await renderProjectList([PROJECT, OTHER_PROJECT]);
    fireEvent.keyDown(window, { key: "`", code: "Backquote", metaKey: true });
    fireEvent.keyDown(window, { key: "~", code: "Backquote", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "A", code: "KeyA", metaKey: true, shiftKey: true });
    expect(focusWindowByOffset).not.toHaveBeenCalled();
    expect(arrangeAllWindows).not.toHaveBeenCalled();
  });
});

describe("ProjectPicker hide", () => {
  it("removes the row and persists the decision", async () => {
    setProjectHiddenMock.mockResolvedValue();
    await renderProjectList([PROJECT, OTHER_PROJECT]);

    more("scratch");
    fireEvent.click(screen.getByRole("button", { name: "Hide scratch" }));

    await waitFor(() => expect(screen.queryByText("scratch")).toBeNull());
    expect(setProjectHiddenMock).toHaveBeenCalledWith("/private/tmp", true);
    // The untouched project stays put.
    expect(screen.getByText("ui-test")).toBeTruthy();
  });

  it("restores the row in place when persisting fails", async () => {
    setProjectHiddenMock.mockRejectedValue(new Error("disk full"));
    await renderProjectList([PROJECT, OTHER_PROJECT]);

    more("ui-test");
    fireEvent.click(screen.getByRole("button", { name: "Hide ui-test" }));

    // Comes back rather than lying about what the next launch will show, and
    // returns to its original position rather than the end of the list.
    expect((await screen.findByRole("alert")).textContent).toBe("ui-test could not be hidden.");
    const names = screen.getAllByText(/^(ui-test|scratch)$/).map((n) => n.textContent);
    expect(names).toEqual(["ui-test", "scratch"]);
  });
});

describe("ProjectPicker session list", () => {
  it("badges a Claude Code session with its source", async () => {
    await renderSessionList([NATIVE_SESSION, FOREIGN_SESSION]);

    // The foreign row is labelled; the native one carries no source.

    const foreignRow = screen.getByText(FOREIGN_SESSION.preview).closest("button");
    expect(foreignRow?.textContent).toContain("Claude Code");
    expect(foreignRow?.getAttribute("title")).toContain("opens as a Kleio session");

    const nativeRow = screen.getByText(NATIVE_SESSION.preview).closest("button");
    expect(nativeRow?.textContent).not.toContain("Claude Code");
    expect(nativeRow?.getAttribute("title")).toBeNull();
  });

  it("imports then opens when a foreign session is clicked", async () => {
    importTranscriptMock.mockResolvedValue({
      ok: true,
      sessionId: "imported-1",
      sessionPath: "/sessions/imported-1.jsonl",
      cwd: PROJECT.path,
      format: "claude",
      messageCount: 44,
      dropped: "nothing",
    });
    await renderSessionList([FOREIGN_SESSION]);

    fireEvent.click(screen.getByText(FOREIGN_SESSION.preview));

    await waitFor(() => {
      // Imported from the foreign transcript...
      expect(importTranscriptMock).toHaveBeenCalledWith(FOREIGN_SESSION.path, PROJECT.path);
      // ...then opened by the NEW session path, not the transcript path.
      expect(selectProjectMock).toHaveBeenCalledWith(PROJECT.path, "/sessions/imported-1.jsonl");
    });
  });

  it("opens a native session directly, with no import", async () => {
    await renderSessionList([NATIVE_SESSION]);

    fireEvent.click(screen.getByText(NATIVE_SESSION.preview));

    await waitFor(() => {
      expect(selectProjectMock).toHaveBeenCalledWith(PROJECT.path, NATIVE_SESSION.path);
    });
    expect(importTranscriptMock).not.toHaveBeenCalled();
  });

  it("surfaces a failed import instead of opening a broken session", async () => {
    importTranscriptMock.mockResolvedValue({ ok: false, error: "Could not read transcript" });
    await renderSessionList([FOREIGN_SESSION]);

    fireEvent.click(screen.getByText(FOREIGN_SESSION.preview));

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("Could not read transcript");
    expect(selectProjectMock).not.toHaveBeenCalled();
  });

  it("stays usable after a failed import", async () => {
    importTranscriptMock.mockRejectedValue(new Error("daemon not ready"));
    await renderSessionList([FOREIGN_SESSION]);

    fireEvent.click(screen.getByText(FOREIGN_SESSION.preview));
    await screen.findByRole("alert");

    // `busy` must be released, or every later click is silently ignored.
    const row = screen.getByText(FOREIGN_SESSION.preview).closest("button");
    expect(row?.hasAttribute("disabled")).toBe(false);
  });
});

describe("ProjectPicker open existing", () => {
  it("uses this Mac's folder picker when not paired", async () => {
    openFolderDialogMock.mockResolvedValue("/Users/dev/picked");
    selectProjectMock.mockResolvedValue();
    await renderProjectList([PROJECT]);

    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));

    await waitFor(() =>
      expect(selectProjectMock).toHaveBeenCalledWith("/Users/dev/picked", undefined),
    );
    expect(listHostProjectFoldersMock).not.toHaveBeenCalled();
  });

  it("lists the Mac mini's folders when paired, and opens a hidden one after un-hiding it", async () => {
    setPaired("mac-mini-1.taila6c237.ts.net");
    listHostProjectFoldersMock.mockResolvedValue([
      { name: "test", path: "/Users/willmckie/kleio-projects/test", hidden: true },
      { name: "site", path: "/Users/willmckie/kleio-projects/site", hidden: false },
    ]);
    setProjectHiddenMock.mockResolvedValue();
    selectProjectMock.mockResolvedValue();
    await renderProjectList([PROJECT]);

    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));

    expect(await screen.findByText("Open from mac-mini-1")).toBeDefined();
    expect(openFolderDialogMock).not.toHaveBeenCalled();
    const hiddenGroup = await screen.findByRole("list", { name: "Hidden" });
    const testRow = within(hiddenGroup).getByText("test").closest("button");
    expect(within(screen.getByRole("list", { name: "Projects" })).getByText("site")).toBeDefined();
    expect(within(hiddenGroup).queryByText("site")).toBeNull();

    fireEvent.click(testRow!);

    await waitFor(() =>
      expect(selectProjectMock).toHaveBeenCalledWith(
        "/Users/willmckie/kleio-projects/test",
        undefined,
      ),
    );
    expect(setProjectHiddenMock).toHaveBeenCalledWith(
      "/Users/willmckie/kleio-projects/test",
      false,
    );
    expect(setProjectHiddenMock.mock.invocationCallOrder[0]).toBeLessThan(
      selectProjectMock.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("opens a visible host folder straight away", async () => {
    setPaired("mac-mini-1.taila6c237.ts.net");
    listHostProjectFoldersMock.mockResolvedValue([
      { name: "site", path: "/Users/willmckie/kleio-projects/site", hidden: false },
    ]);
    selectProjectMock.mockResolvedValue();
    await renderProjectList([PROJECT]);

    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));
    fireEvent.click(await screen.findByText("site"));

    await waitFor(() =>
      expect(selectProjectMock).toHaveBeenCalledWith(
        "/Users/willmckie/kleio-projects/site",
        undefined,
      ),
    );
    expect(setProjectHiddenMock).not.toHaveBeenCalled();
  });

  it("shows why the Mac mini's folders couldn't be listed", async () => {
    setPaired("mac-mini-1.taila6c237.ts.net");
    listHostProjectFoldersMock.mockRejectedValue(
      "Your host needs a Kleio update before it can list its folders here.",
    );
    await renderProjectList([PROJECT]);

    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Your host needs a Kleio update before it can list its folders here.",
    );
    expect(selectProjectMock).not.toHaveBeenCalled();
  });

  it("lists the host's folders again after Try again", async () => {
    setPaired("mac-mini-1.taila6c237.ts.net");
    listHostProjectFoldersMock
      .mockRejectedValueOnce("Couldn't reach your host.")
      .mockResolvedValueOnce([
        { name: "site", path: "/Users/willmckie/kleio-projects/site", hidden: false },
      ]);
    await renderProjectList([PROJECT]);

    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByText("site")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(listHostProjectFoldersMock).toHaveBeenCalledTimes(2);
  });

  it("searches a long folder list, and shows where same-named folders live", async () => {
    setPaired("mac-mini-1.taila6c237.ts.net");
    const many = Array.from({ length: 9 }, (_, i) => ({
      name: `app-${i}`,
      path: `/Users/willmckie/kleio-projects/app-${i}`,
      hidden: false,
    }));
    listHostProjectFoldersMock.mockResolvedValue([
      ...many,
      { name: "site", path: "/Users/willmckie/kleio-projects/site", hidden: false },
      { name: "site", path: "/Volumes/Work/site", hidden: false },
    ]);
    await renderProjectList([PROJECT]);

    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));
    // Only a name two folders share needs to say where it lives.
    expect((await screen.findByText("app-0")).closest("button")?.textContent).toBe("app-0");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search folders" }), {
      target: { value: "SITE" },
    });

    const rows = screen.getAllByText("site").map((name) => name.closest("button")?.textContent);
    expect(rows).toEqual(["site~/kleio-projects", "site/Volumes/Work"]);
    expect(screen.queryByText("app-0")).toBeNull();
  });
});

describe("folderPlace", () => {
  it("names a folder's parent, with the home folder as ~", () => {
    expect(folderPlace("/Users/will/kleio-projects/site")).toBe("~/kleio-projects");
    expect(folderPlace("/home/will/code/site/")).toBe("~/code");
    expect(folderPlace("/Users/will/site")).toBe("~");
    expect(folderPlace("/Volumes/Work/site")).toBe("/Volumes/Work");
    expect(folderPlace("/site")).toBe("/");
  });
});

describe("ProjectPicker rows", () => {
  it("says where a project is and which apps it came from, once its row is opened", async () => {
    readSessionsMock.mockResolvedValue([NATIVE_SESSION]);
    await renderProjectList([
      { ...PROJECT, sources: ["ggcoder", "claude-code"] },
      { ...OTHER_PROJECT, sources: ["folder"] },
    ]);
    expect(screen.getByRole("searchbox").getAttribute("placeholder")).toBe("Search 2 projects");
    expect(readSessionsMock).not.toHaveBeenCalled();
    more("ui-test");
    expect(screen.getByText("~/ui-test, from Kleio and Claude Code")).toBeDefined();
    expect(await screen.findByText(NATIVE_SESSION.preview)).toBeDefined();
    more("scratch");
    expect(screen.getByText("/private/tmp, not opened yet")).toBeDefined();
  });

  it("finds a project by its name or its folder", async () => {
    await renderProjectList([PROJECT, OTHER_PROJECT]);
    const search = screen.getByRole("searchbox", { name: "Search projects" });
    fireEvent.change(search, { target: { value: "private" } });
    expect(screen.getByText("scratch")).toBeDefined();
    expect(screen.queryByText("ui-test")).toBeNull();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByRole("status").textContent).toBe("No projects match “zzz”");
  });

  it("never shows one project's sessions under another, however slow the first is", async () => {
    let slow: (sessions: RecentSession[]) => void = () => {};
    readSessionsMock.mockImplementation((path) =>
      path === PROJECT.path
        ? new Promise((resolve) => (slow = resolve))
        : Promise.resolve([{ ...NATIVE_SESSION, preview: "In scratch" }]),
    );
    await renderProjectList([PROJECT, OTHER_PROJECT]);
    fireEvent.click(screen.getByTitle(PROJECT.path));
    fireEvent.click(await screen.findByRole("button", { name: "Back to Code" }));
    fireEvent.click(screen.getByTitle(OTHER_PROJECT.path));
    expect(await screen.findByText("In scratch")).toBeDefined();
    await act(async () => slow([{ ...NATIVE_SESSION, preview: "In ui-test" }]));
    expect(screen.queryByText("In ui-test")).toBeNull();
    expect(screen.getByText("In scratch")).toBeDefined();
  });

  it("says when a project's sessions couldn't be read, and tries again", async () => {
    readSessionsMock.mockRejectedValueOnce(new Error("offline"));
    await renderProjectList([PROJECT]);
    fireEvent.click(screen.getByTitle(PROJECT.path));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Its sessions could not be loaded.",
    );
    expect(screen.queryByText("No previous sessions yet.")).toBeNull();
    readSessionsMock.mockResolvedValue([NATIVE_SESSION]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(NATIVE_SESSION.preview)).toBeDefined();
  });

  it("renames Kleio's own sessions, and leaves another app's alone", async () => {
    vi.mocked(invoke).mockResolvedValue({ status: 200, body: { last: null } });
    await renderSessionList([NATIVE_SESSION, FOREIGN_SESSION]);
    more(FOREIGN_SESSION.preview);
    expect(screen.queryByRole("button", { name: /^Rename/ })).toBeNull();
    more(NATIVE_SESSION.preview);
    fireEvent.click(
      await screen.findByRole("button", { name: `Rename ${NATIVE_SESSION.preview}` }),
    );
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "Dark mode" } });
    fireEvent.submit(field.closest("form")!);
    expect(await screen.findByText("Dark mode")).toBeDefined();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("agent_request", {
      method: "POST",
      path: "/sessions/rename",
      body: { path: NATIVE_SESSION.path, name: "Dark mode" },
    });
  });

  it("marks the session that is open behind it", async () => {
    vi.mocked(restoreTarget).mockResolvedValue({
      mode: "code",
      cwd: PROJECT.path,
      sessionPath: NATIVE_SESSION.path,
    });
    getSettingsMock.mockResolvedValue({ projectsRoot: "/Users/dev", configured: true });
    readProjectsMock.mockResolvedValue([PROJECT]);
    readSessionsMock.mockResolvedValue([NATIVE_SESSION, FOREIGN_SESSION]);
    render(
      <ProjectPicker nav={nav} onChosen={vi.fn()} initialProjectPath={PROJECT.path} markCurrent />,
    );
    const mark = await screen.findByText("Current session");
    expect(mark.closest("button")?.textContent).toContain(NATIVE_SESSION.preview);
  });
});

describe("ProjectPicker on the iPhone", () => {
  const inScratch: RecentSession = {
    ...NATIVE_SESSION,
    id: "gg-2",
    path: "/sessions/gg-2.jsonl",
    preview: "Sort the photos",
  };
  const many = (n: number): DiscoveredProject[] =>
    Array.from({ length: n }, (_, i) => ({ ...PROJECT, name: `app-${i}`, path: `/p/app-${i}` }));

  beforeEach(() => {
    document.documentElement.classList.add("platform-ios");
    selectProjectMock.mockResolvedValue();
    readSessionsMock.mockImplementation(async (path) =>
      path === OTHER_PROJECT.path ? [inScratch] : path === PROJECT.path ? [NATIVE_SESSION] : [],
    );
  });

  it("lists each project with its sessions under it, and opens one", async () => {
    await renderProjectList([PROJECT, OTHER_PROJECT]);
    const project = screen.getByRole("region", { name: "scratch" });
    fireEvent.click(await within(project).findByText("Sort the photos"));
    await waitFor(() =>
      expect(selectProjectMock).toHaveBeenCalledWith(OTHER_PROJECT.path, inScratch.path),
    );
  });

  it("starts a session in the project whose plus is pressed", async () => {
    await renderProjectList([PROJECT, OTHER_PROJECT]);
    fireEvent.click(screen.getByRole("button", { name: "New session in scratch" }));
    await waitFor(() =>
      expect(selectProjectMock).toHaveBeenCalledWith(OTHER_PROJECT.path, undefined),
    );
  });

  it("reads only the projects that are open, and remembers which", async () => {
    await renderProjectList(many(5));
    await waitFor(() => expect(readSessionsMock).toHaveBeenCalledTimes(3));
    fireEvent.click(screen.getByRole("button", { name: "app-4" }));
    await waitFor(() => expect(readSessionsMock).toHaveBeenCalledWith("/p/app-4"));
    fireEvent.click(screen.getByRole("button", { name: "app-0" }));
    cleanup();

    await renderProjectList(many(5));
    const open = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-expanded");
    expect([open("app-0"), open("app-1"), open("app-3"), open("app-4")]).toEqual([
      "false",
      "true",
      "false",
      "true",
    ]);
  });

  it("finds a session in any project, reading the ones it hasn't yet", async () => {
    await renderProjectList([...many(4), OTHER_PROJECT]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a session" }), {
      target: { value: "photos" },
    });
    expect(await screen.findByText("Sort the photos")).toBeDefined();
    expect(screen.queryByText("app-0")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("Nothing matches that.")).toBeDefined();
  });

  it("shows a pinned session even when its project is folded", async () => {
    localStorage.setItem(
      "kleio.pins",
      JSON.stringify({ code: [`${OTHER_PROJECT.path}#${inScratch.id}`] }),
    );
    await renderProjectList([...many(4), OTHER_PROJECT]);
    const pinned = await screen.findByRole("region", { name: "Pinned" });
    expect(within(pinned).getByText("Sort the photos")).toBeDefined();
    expect(screen.getAllByText("Sort the photos")).toHaveLength(1);
  });

  it("offers a session, a project or a folder from its plus", async () => {
    openFolderDialogMock.mockResolvedValue("/Users/dev/picked");
    await renderProjectList([PROJECT, OTHER_PROJECT]);
    fireEvent.click(screen.getByRole("button", { name: "New session or project" }));
    const sheet = screen.getByRole("dialog", { name: "New" });
    expect(within(sheet).getByText("In ui-test")).toBeDefined();
    expect(within(sheet).getByText("New project")).toBeDefined();
    fireEvent.click(within(sheet).getByText("Open a folder"));
    await waitFor(() =>
      expect(selectProjectMock).toHaveBeenCalledWith("/Users/dev/picked", undefined),
    );
  });

  it("hides a project from its choices", async () => {
    setProjectHiddenMock.mockResolvedValue();
    await renderProjectList([PROJECT, OTHER_PROJECT]);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    more("scratch");
    fireEvent.click(await screen.findByRole("button", { name: "Hide scratch" }));
    await waitFor(() => expect(screen.queryByText("scratch")).toBeNull());
    expect(setProjectHiddenMock).toHaveBeenCalledWith(OTHER_PROJECT.path, true);
  });

  it("unfolds the project it was opened from", async () => {
    getSettingsMock.mockResolvedValue({ projectsRoot: "/Users/dev", configured: true });
    readProjectsMock.mockResolvedValue([...many(4), OTHER_PROJECT]);
    render(<ProjectPicker nav={nav} onChosen={vi.fn()} initialProjectPath={OTHER_PROJECT.path} />);
    expect(await screen.findByText("Sort the photos")).toBeDefined();
  });
});

describe("ProjectPicker after the host restarts", () => {
  it("says it is reconnecting, never No projects yet, then lists them once the session is back", async () => {
    setPaired("mac-mini-1.tail.ts.net");
    getSettingsMock.mockResolvedValue({ projectsRoot: "/Users/dev", configured: true });
    waitForReadyMock.mockResolvedValue();
    readProjectsMock.mockRejectedValue("agent_projects failed: unknown session");

    render(<ProjectPicker nav={nav} onChosen={vi.fn()} />);

    expect(await screen.findByText("Reconnecting to mac-mini-1…")).toBeDefined();
    expect(screen.queryByText("No projects yet.")).toBeNull();

    readProjectsMock.mockResolvedValue([PROJECT]);
    act(() => announceSessionRenewed());

    expect(await screen.findByText(PROJECT.name)).toBeDefined();
    expect(screen.queryByText("Reconnecting to mac-mini-1…")).toBeNull();
  });

  it("says the list couldn't be read when it fails another way", async () => {
    getSettingsMock.mockResolvedValue({ projectsRoot: "/Users/dev", configured: true });
    waitForReadyMock.mockResolvedValue();
    readProjectsMock.mockRejectedValue(new Error("boom"));

    render(<ProjectPicker nav={nav} onChosen={vi.fn()} />);

    expect(await screen.findByText("Projects could not be loaded.")).toBeDefined();
    expect(screen.queryByText("No projects yet.")).toBeNull();
  });
});

describe("ProjectPicker's welcome", () => {
  function open(projects: DiscoveredProject[]) {
    localStorage.removeItem(WELCOMES_KEY);
    getSettingsMock.mockResolvedValue({ projectsRoot: "/Users/dev", configured: true });
    waitForReadyMock.mockResolvedValue();
    readProjectsMock.mockResolvedValue(projects);
    readSessionsMock.mockResolvedValue([]);
    selectProjectMock.mockResolvedValue();
    const onChosen = vi.fn();
    render(<ProjectPicker nav={nav} onChosen={onChosen} />);
    return onChosen;
  }

  it("holds a picked example until a project is chosen, then hands it over", async () => {
    // Another tool's project doesn't make Kleio's Code known.
    const onChosen = open([PROJECT]);
    const example = "Explain how this project fits together";
    fireEvent.click(await screen.findByRole("button", { name: example }));
    fireEvent.click(screen.getByRole("button", { name: "Start with this" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain(example);
    fireEvent.click(screen.getByTitle(PROJECT.path));
    fireEvent.click((await screen.findAllByRole("button", { name: "New session" }))[0]!);
    await waitFor(() => expect(onChosen).toHaveBeenCalledWith(PROJECT.path, example));
  });

  it("forgets the example when asked", async () => {
    const onChosen = open([PROJECT]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Add a dark mode to the settings page" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start with this" }));
    fireEvent.click(screen.getByRole("button", { name: "Forget the example" }));
    expect(screen.queryByText("Add a dark mode to the settings page")).toBeNull();
    fireEvent.click(screen.getByTitle(PROJECT.path));
    fireEvent.click((await screen.findAllByRole("button", { name: "New session" }))[0]!);
    await waitFor(() => expect(onChosen).toHaveBeenCalledExactlyOnceWith(PROJECT.path));
  });

  it("leaves someone with Kleio projects alone", async () => {
    open([{ ...PROJECT, sources: ["codex", "ggcoder"] }]);
    await screen.findByTitle(PROJECT.path);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
