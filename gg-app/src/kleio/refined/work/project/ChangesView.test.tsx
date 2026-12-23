// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ChangesView } from "./ChangesView";
import type { ChangedFile, Changed, Changes, FileDiff, GitDesk, NoRepo } from "./git";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  invoke.mockReset();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const file = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  status: "changed",
  added: 2,
  removed: 1,
  binary: false,
  ...more,
});
const FILES = [file("src/app/one.ts"), file("two.ts", { status: "untracked" })];
const changes = (more: Partial<Changes> = {}): Changes => ({
  repo: true,
  branch: "feat/x",
  detached: false,
  head: "aaa",
  upstream: "origin/feat/x",
  ahead: 0,
  behind: 0,
  state: "clean",
  files: FILES,
  added: 4,
  removed: 2,
  more: 0,
  commits: [{ hash: "aaa", subject: "Start here", at: Date.now() }],
  github: "me/shop",
  ...more,
});
const clean = (more: Partial<Changes> = {}): Changes =>
  changes({ files: [], added: 0, removed: 0, ...more });

interface Extra extends Partial<Omit<GitDesk, "changes" | "change">> {
  error?: string;
  missing?: boolean;
  again?: () => Promise<void>;
  change?: ReturnType<typeof answers>;
}
const answers = (reply: Changed<unknown> | Promise<Changed<unknown>>) =>
  vi.fn((_path: string, _body?: Record<string, unknown>) => Promise.resolve(reply));
const desk = (data: Changes | NoRepo | null, extra: Extra = {}): GitDesk => {
  const { error = null, missing = false, again = async () => {}, change, ...rest } = extra;
  return {
    changes: { data, error, missing, again },
    running: false,
    stamp: 0,
    changing: null,
    change: (change ?? answers({ ok: true, data: {} })) as unknown as GitDesk["change"],
    fill: vi.fn(),
    open: vi.fn(),
    cwd: "/p",
    ...rest,
  };
};

const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole("button", { name });
const press = async (name: string | RegExp): Promise<void> => {
  await act(async () => void fireEvent.click(button(name)));
};
const note = (): HTMLInputElement => screen.getByRole("textbox", { name: "What changed" });
const type = (value: string): void => void fireEvent.change(note(), { target: { value } });
const yes = async (name: string): Promise<void> => {
  const ask = screen.getByRole("group", { name: /\?/ });
  await act(async () => void fireEvent.click(within(ask).getByRole("button", { name })));
};
const says = (words: string | RegExp): void => void expect(screen.getByText(words)).toBeTruthy();
const silent = (words: string | RegExp): void => expect(screen.queryByText(words)).toBeNull();

describe("before there is anything to show", () => {
  it("says it is reading", () => {
    render(<ChangesView desk={desk(null)} />);
    expect(screen.getByRole("status").textContent).toBe("Looking for changes");
  });
  it("shows nothing on a host that doesn't have it", () => {
    const { container } = render(<ChangesView desk={desk(null, { missing: true })} />);
    expect(container.childElementCount).toBe(0);
  });
  it("says what went wrong, over what was read before", async () => {
    const again = vi.fn(async () => {});
    const { rerender } = render(<ChangesView desk={desk(null, { error: "No luck.", again })} />);
    expect(screen.getByRole("alert").textContent).toContain("No luck.");
    await press("Try again");
    expect(again).toHaveBeenCalledTimes(1);
    rerender(<ChangesView desk={desk(changes(), { error: "No luck." })} />);
    says("No luck.");
    says("2 files changed");
  });
  it("offers what it is given when there is no Git", () => {
    render(<ChangesView desk={desk({ repo: false })} start={<button>Initialize Git</button>} />);
    expect(screen.getByRole("heading", { name: "No Git here yet" })).toBeTruthy();
    says("Git keeps every version of your files.");
    expect(button("Initialize Git")).toBeTruthy();
  });
});

describe("nothing to commit", () => {
  it.each([
    [clean(), "It's on GitHub too."],
    [clean({ upstream: null }), "It's saved in this project."],
    [clean({ github: null }), "It's on origin/feat/x too."],
    [clean({ behind: 2 }), "It's on GitHub too. GitHub has 2 commits you don't have here."],
    [
      clean({ detached: true, branch: null, upstream: null }),
      "No branch: you're looking at an older version.",
    ],
  ])("says where the work is (%#)", (data, words) => {
    render(<ChangesView desk={desk(data)} />);
    expect(screen.getByRole("heading", { name: "All committed" })).toBeTruthy();
    says(words);
    says("Start here");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("doesn't call an empty or half-merged project committed", () => {
    const { rerender } = render(<ChangesView desk={desk(clean({ head: null, commits: [] }))} />);
    expect(screen.getByRole("heading", { name: "Nothing here yet" })).toBeTruthy();
    rerender(<ChangesView desk={desk(clean({ state: "merging", ahead: 1 }))} />);
    expect(screen.getByRole("heading", { name: "A merge is half finished" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("pushes once it is told yes, and shows why it was refused", async () => {
    const change = answers({ ok: false, error: "The remote has newer commits." });
    render(<ChangesView desk={desk(clean({ ahead: 2 }), { change })} />);
    says("2 commits aren't on GitHub yet.");
    await press("Push");
    says("Push 2 commits on feat/x to me/shop on GitHub?");
    expect(change).not.toHaveBeenCalled();
    await yes("Push");
    expect(change.mock.calls).toEqual([["/git/push"]]);
    says("The remote has newer commits.");
  });
});

describe("the list", () => {
  it("names each file, its folder and what happened to it", () => {
    const files = [
      file("src/a.ts"),
      file("src/b.ts", { status: "added" }),
      file("src/c.ts", { status: "deleted" }),
      file("src/d.ts", { status: "renamed", from: "src/old.ts" }),
      file("src/e.ts", { status: "renamed", from: "lib/e.ts" }),
      file("src/f.ts", { status: "conflict", added: null, removed: null }),
    ];
    render(<ChangesView desk={desk(changes({ files, more: 3, ahead: 1, behind: 1 }))} />);
    expect(screen.getByRole("heading", { name: "9 files changed" })).toBeTruthy();
    says("1 commit isn't on GitHub yet. GitHub has 1 commit you don't have here.");
    for (const words of ["src", "src, new", "src, deleted", "src, was old.ts"]) says(words);
    says("src, was lib/e.ts");
    says("src, needs merging");
    says("3 more files aren't listed here.");
  });
  it("says when there is no branch, and offers no push", () => {
    render(<ChangesView desk={desk(changes({ branch: null, detached: true }))} />);
    says("No branch: you're looking at an older version");
    expect(screen.queryByRole("button", { name: "Other ways to commit" })).toBeNull();
  });
  it("offers no changes while a rebase is half finished", async () => {
    invoke.mockResolvedValue({
      status: 200,
      body: { path: "", binary: false, cut: false, lines: [] },
    });
    render(<ChangesView desk={desk(changes({ state: "rebasing" }))} />);
    says("A rebase is half finished. Finish it first, then commit here.");
    expect(screen.queryByRole("form")).toBeNull();
    await press(/one\.ts/);
    expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
  });
});

describe("one file", () => {
  const show = async (body: Partial<FileDiff>): Promise<void> => {
    invoke.mockResolvedValue({
      status: 200,
      body: { path: "src/app/one.ts", binary: false, cut: false, lines: [], ...body },
    });
    render(<ChangesView desk={desk(changes())} />);
    expect(invoke).not.toHaveBeenCalled();
    await press(/one\.ts/);
  };
  it("reads and draws its lines when it is opened", async () => {
    await show({
      cut: true,
      lines: [
        { kind: "hunk", text: "@@ -1,2 +1,2 @@ run()", n: null },
        { kind: "removed", text: "old", n: 1 },
        { kind: "added", text: "new", n: 1 },
        { kind: "same", text: "end", n: 2 },
      ],
    });
    expect(invoke).toHaveBeenCalledWith("agent_request", {
      method: "GET",
      path: "/git/diff?path=src%2Fapp%2Fone.ts",
      body: null,
    });
    const lines = screen.getByRole("group", { name: "Changes in one.ts" });
    expect(lines.tabIndex).toBe(0);
    expect(
      [...lines.children].map((l) => [l.className, l.textContent, l.getAttribute("data-n")]),
    ).toEqual([
      ["is-hunk", "run()", ""],
      ["is-removed", "-old", ""],
      ["is-added", "+new", "1"],
      ["", " end", "2"],
    ]);
    says("This is only the start. The file has more changes.");
  });
  it("says when there are no lines to show", async () => {
    await show({ binary: true });
    says("This isn't a text file, so there are no lines.");
    cleanup();
    invoke.mockReset();
    await show({});
    says("No lines changed in this file.");
  });
  it("shows an error, and reads again", async () => {
    invoke.mockResolvedValueOnce({ status: 500, body: { error: "Git is busy." } });
    render(<ChangesView desk={desk(changes())} />);
    await press(/one\.ts/);
    says("Git is busy.");
    invoke.mockResolvedValueOnce({
      status: 200,
      body: { path: "", binary: false, cut: false, lines: [{ kind: "added", text: "x", n: 1 }] },
    });
    await press("Try again");
    silent("Git is busy.");
    expect(screen.getByRole("group", { name: "Changes in one.ts" })).toBeTruthy();
  });
});

describe("committing", () => {
  const made = (more: object = {}): Changed<unknown> => ({
    ok: true,
    data: { hash: "bbb", pushed: false, ...more },
  });
  const choose = async (name: RegExp): Promise<void> => {
    await press("Other ways to commit");
    await press(name);
  };

  it("needs a note, and says why", async () => {
    const change = answers(made());
    render(<ChangesView desk={desk(changes(), { change })} />);
    await press("Commit");
    says("Say what changed first. Every commit needs a note.");
    expect(document.activeElement).toBe(note());
    expect(screen.queryByRole("group", { name: /\?/ })).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });
  it("sends nothing until it is told yes, and gives the button back its focus on no", async () => {
    const change = answers(made());
    render(<ChangesView desk={desk(changes(), { change })} />);
    type("  Fix it ");
    await press("Commit");
    says("Commit 2 files on feat/x? This stays in the project and isn't sent anywhere.");
    await press("Cancel");
    expect(document.activeElement).toBe(button("Commit"));
    expect(note().value).toBe("  Fix it ");
    expect(change).not.toHaveBeenCalled();
    await press("Commit");
    await yes("Commit");
    expect(change.mock.calls).toEqual([
      ["/git/commit", { message: "Fix it", push: false, pull: false }],
    ]);
  });
  it("sends once however often it is pressed", async () => {
    let answer = (_: Changed<unknown>): void => {};
    const change = answers(new Promise((resolve) => (answer = resolve)));
    render(<ChangesView desk={desk(changes(), { change })} />);
    type("Fix it");
    fireEvent.click(button("Commit"));
    const sure = within(screen.getByRole("group", { name: /\?/ })).getByRole("button", {
      name: "Commit",
    });
    fireEvent.click(sure);
    fireEvent.click(sure);
    fireEvent.submit(screen.getByRole("form", { name: "Commit" }));
    expect(change).toHaveBeenCalledTimes(1);
    await act(async () => answer(made()));
    expect(screen.getByRole("heading", { name: "All committed" })).toBeTruthy();
  });
  it("keeps the note when it is refused", async () => {
    const change = answers({ ok: false, error: "“.env” may hold a secret." });
    render(<ChangesView desk={desk(changes(), { change })} />);
    type("Fix it");
    await press("Commit");
    await yes("Commit");
    says("“.env” may hold a secret.");
    await press("Cancel");
    expect(note().value).toBe("Fix it");
  });
  it("takes a plain commit back, with its note", async () => {
    const change = answers(made());
    const { rerender } = render(<ChangesView desk={desk(changes(), { change })} />);
    type("Fix it");
    await press("Commit");
    await yes("Commit");
    // The project hasn't been read again yet, so what is on screen can't be acted on.
    says("1 commit isn't on GitHub yet.");
    expect(button("Undo").disabled).toBe(true);
    rerender(<ChangesView desk={desk(clean({ head: "bbb", ahead: 1 }), { change })} />);
    expect(button("Push").disabled).toBe(false);
    await press("Undo");
    expect(change).toHaveBeenCalledTimes(1);
    await yes("Undo the commit");
    expect(change.mock.calls[1]).toEqual(["/git/uncommit", { hash: "bbb" }]);
    rerender(<ChangesView desk={desk(changes(), { change })} />);
    expect(note().value).toBe("Fix it");
  });
  it("forgets what it said once there is a newer commit", async () => {
    const change = answers(made());
    const { rerender } = render(<ChangesView desk={desk(changes(), { change })} />);
    type("Fix it");
    await press("Commit");
    await yes("Commit");
    rerender(<ChangesView desk={desk(clean({ head: "ccc" }), { change })} />);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
  it("pushes too, and keeps that choice", async () => {
    const change = answers(made({ pushed: true }));
    const { rerender } = render(<ChangesView desk={desk(changes(), { change })} />);
    await choose(/^Commit and push/);
    expect(document.activeElement).toBe(button("Other ways to commit"));
    expect(JSON.parse(storage.get("kleio.commit") ?? "{}")).toEqual({ way: "push" });
    type("Fix it");
    await press("Commit and push");
    says("Commit 2 files on feat/x and push them to me/shop on GitHub?");
    await yes("Commit and push");
    expect(change.mock.calls[0]?.[1]).toEqual({ message: "Fix it", push: true, pull: false });
    rerender(<ChangesView desk={desk(clean({ head: "bbb" }), { change })} />);
    says("It's on GitHub too.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    cleanup();
    render(<ChangesView desk={desk(changes())} />);
    expect(button("Commit and push")).toBeTruthy();
  });
  it("opens a pull request, and links to it", async () => {
    const url = "https://github.com/me/shop/pull/7";
    const change = answers(made({ pushed: true, pull: { number: 7, url } }));
    const open = vi.fn();
    render(<ChangesView desk={desk(changes(), { change, open })} />);
    await choose(/^Commit and open a pull request/);
    type("Fix it");
    await press("Commit and open a pull request");
    says("Commit 2 files on feat/x, push them to me/shop on GitHub and open a pull request?");
    await yes("Commit and open a pull request");
    expect(change.mock.calls[0]?.[1]).toEqual({ message: "Fix it", push: true, pull: true });
    says("The pull request is open.");
    await press("Open");
    expect(open).toHaveBeenCalledWith(url);
  });
  it("passes on a warning, and lets a failed first push be tried again", async () => {
    const warning = "Your commit is saved, but it wasn't pushed.";
    const change = answers(made({ warning }));
    const none = { upstream: null };
    const { rerender } = render(<ChangesView desk={desk(changes(none), { change })} />);
    await choose(/^Commit and push/);
    type("Fix it");
    await press("Commit and push");
    await yes("Commit and push");
    says(warning);
    rerender(<ChangesView desk={desk(clean({ ...none, head: "bbb" }), { change })} />);
    says(warning);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(button("Push").disabled).toBe(false);
    // Something changed right after: the warning still counts.
    rerender(<ChangesView desk={desk(changes({ ...none, head: "bbb" }), { change })} />);
    says(warning);
    says("2 files changed");
  });
  it("offers only the ways this branch has", async () => {
    const { rerender } = render(<ChangesView desk={desk(changes({ branch: "main" }))} />);
    await press("Other ways to commit");
    expect(screen.queryByRole("button", { name: /pull request/ })).toBeNull();
    expect(button(/^Commit and push/)).toBeTruthy();
    rerender(<ChangesView desk={desk(changes({ github: null, upstream: null }))} />);
    expect(screen.queryByRole("button", { name: "Other ways to commit" })).toBeNull();
    expect(button("Commit")).toBeTruthy();
  });
  it("asks for a review first", async () => {
    const [fill, onReview] = [vi.fn(), vi.fn()];
    render(<ChangesView desk={desk(changes(), { fill })} onReview={onReview} />);
    await press("Review first");
    expect(fill).toHaveBeenCalledWith("Review these changes before I commit them.");
    expect(onReview).toHaveBeenCalledTimes(1);
  });
});

describe("the note written for you", () => {
  const later = (): ((reply: object) => Promise<void>) => {
    let answer = (_: object): void => {};
    invoke.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    return (reply) => act(async () => answer(reply));
  };
  it("asks once, says it is writing, then fills in the first line", async () => {
    const answer = later();
    render(<ChangesView desk={desk(changes())} />);
    fireEvent.click(button("Write it for me"));
    fireEvent.click(button("Write it for me"));
    says("Writing it for you");
    expect(invoke.mock.calls).toEqual([
      ["agent_request", { method: "POST", path: "/git/message", body: {} }],
    ]);
    await answer({ status: 200, body: { message: "Keep the basket\n\nMore" } });
    expect(note().value).toBe("Keep the basket");
    silent("Writing it for you");
  });
  it("leaves words typed meanwhile alone", async () => {
    const answer = later();
    render(<ChangesView desk={desk(changes())} />);
    fireEvent.click(button("Write it for me"));
    type("My own");
    await answer({ status: 200, body: { message: "Keep the basket" } });
    expect(note().value).toBe("My own");
  });
  it("says when it couldn't", async () => {
    const answer = later();
    render(<ChangesView desk={desk(changes())} />);
    type("Mine");
    fireEvent.click(button("Write it for me"));
    await answer({ status: 502, body: { error: "Kleio couldn't write a message." } });
    expect(screen.getByRole("alert").textContent).toBe("Kleio couldn't write a message.");
    expect(note().value).toBe("Mine");
  });
});

describe("undoing", () => {
  const saved = "refs/kleio/undo/1";
  it("puts everything back, and can bring it back again", async () => {
    const change = answers({ ok: true, data: { saved, files: 2 } });
    const { rerender } = render(<ChangesView desk={desk(changes(), { change })} />);
    await press("Undo all changes");
    says(/^Undo all changes in 2 files\?.*Kleio keeps a copy, so you can bring it back\.$/);
    expect(change).not.toHaveBeenCalled();
    await yes("Undo all changes");
    expect(change.mock.calls).toEqual([["/git/undo", {}]]);
    rerender(<ChangesView desk={desk(clean(), { change })} />);
    says("2 files are back as they were.");
    await press("Bring them back");
    expect(change).toHaveBeenCalledTimes(1);
    await yes("Bring them back");
    expect(change.mock.calls[1]).toEqual(["/git/undo/restore", { saved }]);
    silent("2 files are back as they were.");
  });
  it("puts one file back, until the next change", async () => {
    invoke.mockResolvedValue({
      status: 200,
      body: { path: "", binary: true, cut: false, lines: [] },
    });
    const change = answers({ ok: true, data: { saved, files: 1, hash: "bbb", pushed: false } });
    render(<ChangesView desk={desk(changes(), { change })} />);
    await press(/one\.ts/);
    await press("Undo this file");
    says("Put one.ts back as it was? Kleio keeps a copy, so you can bring it back.");
    await yes("Undo this file");
    expect(change.mock.calls).toEqual([["/git/undo", { paths: ["src/app/one.ts"] }]]);
    says("1 file is back as it was.");
    type("The rest");
    await press("Commit");
    await yes("Commit");
    silent("1 file is back as it was.");
  });
  it("says why it was refused", async () => {
    const change = answers({ ok: false, error: "“two.ts” changed just now." });
    render(<ChangesView desk={desk(changes(), { change })} />);
    await press("Undo all changes");
    await yes("Undo all changes");
    says("“two.ts” changed just now.");
    silent(/back as/);
  });
});

describe("while something is going on", () => {
  it("waits for Kleio, and says why once", async () => {
    invoke.mockResolvedValue({
      status: 200,
      body: { path: "", binary: true, cut: false, lines: [] },
    });
    const { rerender } = render(<ChangesView desk={desk(changes(), { running: true })} />);
    await press(/one\.ts/);
    for (const name of ["Commit", "Undo all changes", "Undo this file", "Write it for me"])
      expect(button(name).disabled).toBe(true);
    expect(screen.getAllByText(/Kleio is working/)).toHaveLength(1);
    expect(button("Review first").disabled).toBe(false);
    rerender(<ChangesView desk={desk(clean({ ahead: 1 }), { running: true })} />);
    expect(button("Push").disabled).toBe(true);
    expect(screen.getAllByText(/Kleio is working/)).toHaveLength(1);
  });
  it("takes an open question back when Kleio starts", async () => {
    const { rerender } = render(<ChangesView desk={desk(changes())} />);
    await press("Undo all changes");
    rerender(<ChangesView desk={desk(changes(), { running: true })} />);
    await waitFor(() => expect(screen.queryByRole("group", { name: /\?/ })).toBeNull());
  });
  it("waits for the change being made", () => {
    render(<ChangesView desk={desk(changes(), { changing: "/git/switch" })} />);
    expect(button("Commit").disabled).toBe(true);
    expect(button("Undo all changes").disabled).toBe(true);
    silent(/Kleio is working/);
  });
});
