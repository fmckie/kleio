// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { BranchesView } from "./BranchesView";
import type { Branch, Changed, Changes, GitDesk } from "./git";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const branch = (name: string, more: Partial<Branch> = {}): Branch => ({
  name,
  current: false,
  at: Date.now() - 2 * 86_400_000,
  subject: `Last on ${name}`,
  merged: false,
  upstream: null,
  gone: false,
  ahead: 0,
  behind: 0,
  worktree: false,
  ...more,
});
const LIST = [
  branch("main", { current: true }),
  branch("search"),
  branch("old-fix", { merged: true }),
  branch("side", { worktree: true }),
  branch("lost", { gone: true }),
];
const changes = (files: number): Changes => ({
  repo: true,
  branch: "main",
  detached: false,
  head: "abc",
  upstream: null,
  ahead: 0,
  behind: 0,
  state: "clean",
  files: Array.from({ length: files }, (_, n) => ({
    path: `f${n}`,
    status: "changed" as const,
    added: 1,
    removed: 0,
    binary: false,
  })),
  added: files,
  removed: 0,
  more: 0,
  commits: [{ hash: "abc", subject: "Tidy the shelf", at: Date.now() }],
  github: null,
});
const change = vi.fn();
const desk = (more: Partial<GitDesk> = {}, files = 0): GitDesk => ({
  changes: { data: changes(files), error: null, missing: false, again: vi.fn() },
  running: false,
  stamp: 0,
  changing: null,
  change: change as unknown as GitDesk["change"],
  fill: vi.fn(),
  open: vi.fn(),
  cwd: "/work",
  ...more,
});
const answer = (branches: readonly Branch[] = LIST, more = 0): void => {
  invoke.mockResolvedValue({ status: 200, body: { repo: true, branches, more } });
};
const show = async (with_: GitDesk = desk()) => {
  const view = render(<BranchesView desk={with_} />);
  await act(async () => {});
  return view;
};
const row = (name: RegExp): HTMLElement => screen.getByRole("button", { name });
const click = (el: HTMLElement): void => void fireEvent.click(el);
const settle = (): Promise<void> => act(async () => {});

beforeEach(() => {
  invoke.mockReset();
  change.mockReset();
  change.mockResolvedValue({ ok: true, data: {} });
  answer();
});
afterEach(cleanup);

describe("BranchesView", () => {
  it("marks the current one, tags the others, and shows what was committed lately", async () => {
    await show();
    const here = screen.getByText("main").closest("li");
    expect(here?.getAttribute("aria-current")).toBe("true");
    expect(within(here as HTMLElement).queryByRole("button")).toBeNull();
    expect(row(/^search/).textContent).toContain("2d");
    expect(row(/^old-fix/).textContent).toContain("Merged");
    expect(row(/^side/).textContent).toContain("In use elsewhere");
    expect(row(/^lost/).textContent).toContain("Deleted on GitHub");
    expect(screen.getByText("Lately on main")).toBeTruthy();
    expect(screen.getByText("Tidy the shelf")).toBeTruthy();
  });

  it("finds by name and says when nothing matches", async () => {
    await show();
    const find = screen.getByRole("searchbox", { name: "Find a branch" });
    fireEvent.change(find, { target: { value: "SEAR" } });
    expect(row(/^search/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^side/ })).toBeNull();
    fireEvent.change(find, { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches that.")).toBeTruthy();
  });

  it("asks before switching, and sends it once", async () => {
    let finish: (reply: Changed<unknown>) => void = () => {};
    change.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await show();
    click(row(/^search/));
    expect(screen.getByText(/^Switch to search\?/)).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
    const yes = row(/^Switch$/);
    click(yes);
    click(yes);
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith("/git/switch", { branch: "search" });
    await act(async () => finish({ ok: true, data: {} }));
    expect(screen.queryByText(/^Switch to search\?/)).toBeNull();
  });

  it("sends nothing when it is taken back, and returns to the row", async () => {
    await show();
    click(row(/^search/));
    click(row(/^Cancel$/));
    expect(change).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(row(/^search/));
  });

  it("keeps a refusal on screen", async () => {
    change.mockResolvedValue({ ok: false, error: "The branch moved." });
    await show();
    click(row(/^search/));
    click(row(/^Switch$/));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("The branch moved.");
  });

  it("goes to the new current row once the list has caught up", async () => {
    const view = await show();
    click(row(/^search/));
    click(row(/^Switch$/));
    await settle();
    answer([branch("search", { current: true }), branch("main")]);
    view.rerender(<BranchesView desk={desk({ stamp: 1 })} />);
    await settle();
    expect(document.activeElement).toBe(screen.getByText("search").closest("li"));
  });

  it("says why it can't switch with uncommitted changes, or to one open elsewhere", async () => {
    await show(desk({}, 2));
    click(row(/^search/));
    expect(screen.getByText(/Commit or undo them first/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Switch" })).toBeNull();
    click(row(/^side/));
    expect(screen.getByText(/^side is open in another folder/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Switch" })).toBeNull();
  });

  it.each([
    [{ running: true }, /^Kleio is working/],
    [{ changing: "/git/commit" }, /^A change is being made/],
  ])("is held while something else is going on: %o", async (more, words) => {
    await show(desk(more));
    expect(screen.getAllByText(words)).toHaveLength(1);
    expect((row(/^search/) as HTMLButtonElement).disabled).toBe(true);
    expect((row(/^New branch$/) as HTMLButtonElement).disabled).toBe(true);
  });

  it("drops an open question when Kleio starts working", async () => {
    const view = await show();
    click(row(/^search/));
    view.rerender(<BranchesView desk={desk({ running: true })} />);
    expect(screen.queryByRole("button", { name: "Switch" })).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it("makes a branch: spaces turn into dashes, and it is sent once", async () => {
    let finish: (reply: Changed<unknown>) => void = () => {};
    change.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await show(desk({}, 1));
    click(row(/^New branch$/));
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Branch name" });
    expect(document.activeElement).toBe(field);
    expect(field.maxLength).toBe(200);
    expect(field.getAttribute("autocapitalize")).toBe("none");
    expect(screen.getByText(/uncommitted changes come along/)).toBeTruthy();
    const make = row(/^Make it$/) as HTMLButtonElement;
    expect(make.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "new search " } });
    expect(field.value).toBe("new-search-");
    const form = screen.getByRole("form", { name: "New branch" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith("/git/branch", { name: "new-search" });
    await act(async () => finish({ ok: true, data: {} }));
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("keeps the name and the reason when a branch is refused, and closes on Cancel", async () => {
    change.mockResolvedValue({ ok: false, error: "That name is taken." });
    await show();
    click(row(/^New branch$/));
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Branch name" });
    fireEvent.change(field, { target: { value: "main" } });
    click(row(/^Make it$/));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("That name is taken.");
    expect(field.value).toBe("main");
    click(row(/^Cancel$/));
    expect(row(/^New branch$/)).toBeTruthy();
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("counts the ones it leaves out", async () => {
    answer(LIST, 3);
    await show();
    expect(screen.getByText("3 older branches aren't shown.")).toBeTruthy();
  });

  it("says when there is no Git, or it can't be read, and tries again", async () => {
    invoke.mockResolvedValue({ status: 200, body: { repo: false } });
    await show();
    expect(screen.getByRole("heading", { name: "No branches here" })).toBeTruthy();
    cleanup();
    invoke.mockResolvedValue({ status: 500, body: { error: "Git is stuck." } });
    await show();
    expect(screen.getByRole("alert").textContent).toContain("Git is stuck.");
    answer();
    click(row(/^Try again$/));
    await settle();
    expect(row(/^search/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the list when reading it again fails", async () => {
    const view = await show();
    invoke.mockRejectedValue(new Error("gone"));
    view.rerender(<BranchesView desk={desk({ stamp: 1 })} />);
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Can't reach your host");
    expect(row(/^search/)).toBeTruthy();
  });
});
