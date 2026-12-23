// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PullsView } from "./PullsView";
import { NO_GITHUB, type Changed, type GitDesk, type Load, type Pull, type Pulls } from "./git";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const pull = (number: number, title: string, more: Partial<Pull> = {}): Pull => ({
  number,
  title,
  body: "Smaller pictures.",
  author: "me",
  at: Date.now() - 3 * 86_400_000,
  url: `https://github.com/me/shop/pull/${number}`,
  branch: "pictures",
  base: "main",
  head: `sha${number}`,
  draft: false,
  added: 112,
  removed: 48,
  review: "wanted",
  checks: { passed: 12, failed: 0, running: 0, total: 12 },
  mergeable: "yes",
  state: "open",
  ...more,
});
const checks = (passed: number, failed: number, running: number) => ({
  passed,
  failed,
  running,
  total: passed + failed + running,
});
const load = (data: Pulls | null, more: Partial<Load<Pulls>> = {}): Load<Pulls> => ({
  data,
  error: null,
  missing: false,
  again: vi.fn(async () => {}),
  ...more,
});
const have = (...items: readonly Pull[]): Load<Pulls> => load({ available: true, items });
const change = vi.fn();
const desk = (more: Partial<GitDesk> = {}): GitDesk => ({
  changes: load(null) as unknown as GitDesk["changes"],
  running: false,
  stamp: 0,
  changing: null,
  change: change as unknown as GitDesk["change"],
  fill: vi.fn(),
  open: vi.fn(),
  cwd: "/work",
  ...more,
});
const show = (pulls: Load<Pulls>, d: GitDesk = desk()) =>
  render(<PullsView desk={d} pulls={pulls} repo="me/shop" />);
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole("button", { name });
const press = (name: string | RegExp): void => void fireEvent.click(button(name));
const QUESTION = /^Merge "Faster pictures" into main\?.*GitHub/;

beforeEach(() => {
  change.mockReset();
  change.mockResolvedValue({ ok: true, data: {} });
});
afterEach(cleanup);

describe("PullsView", () => {
  it("shows the open one in full", () => {
    const d = desk();
    show(have(pull(214, "Faster pictures")), d);
    expect(screen.getByRole("heading", { name: "Faster pictures" })).toBeTruthy();
    expect(screen.getByText("#214, waiting for your review")).toBeTruthy();
    expect(screen.getByLabelText("112 lines added")).toBeTruthy();
    expect(screen.getByLabelText("48 lines removed")).toBeTruthy();
    expect(screen.getByText("Smaller pictures.")).toBeTruthy();
    expect(screen.getByText("All 12 checks pass")).toBeTruthy();
    press("Ask for changes");
    expect(d.fill).toHaveBeenCalledWith("Changes for #214: ");
    press("Open on GitHub");
    expect(d.open).toHaveBeenCalledWith("https://github.com/me/shop/pull/214");
    expect(change).not.toHaveBeenCalled();
  });

  it.each([
    [null, "No checks"],
    [checks(10, 2, 0), "2 of 12 checks failed"],
    [checks(10, 0, 2), "Checks are running"],
    [checks(1, 0, 0), "The check passes"],
  ])("says how its checks went: %o", (counts, words) => {
    show(have(pull(214, "Faster pictures", { checks: counts })));
    expect(screen.getByText(words)).toBeTruthy();
  });

  it("asks before merging, and sends it once", async () => {
    let finish: (reply: Changed<unknown>) => void = () => {};
    change.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    show(have(pull(214, "Faster pictures")));
    press("Merge it");
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
    const yes = button("Merge it");
    fireEvent.click(yes);
    fireEvent.click(yes);
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith("/git/merge-pull", { number: 214, head: "sha214" });
    await act(async () => finish({ ok: true, data: {} }));
    expect(screen.getByRole("status").textContent).toBe("#214 is merged.");
    // The list still has it as open: it isn't offered a second time.
    expect(screen.queryByRole("button", { name: "Merge it" })).toBeNull();
  });

  it("sends nothing when it is taken back, and returns to the button", () => {
    show(have(pull(214, "Faster pictures")));
    press("Merge it");
    press("Cancel");
    expect(change).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button("Merge it"));
  });

  it("shows a warning that came with the merge", async () => {
    change.mockResolvedValue({ ok: true, data: { warning: "GitHub hasn't finished it yet." } });
    show(have(pull(214, "Faster pictures")));
    press("Merge it");
    press("Merge it");
    await act(async () => {});
    expect(screen.getByRole("status").textContent).toBe("GitHub hasn't finished it yet.");
  });

  it("keeps a refusal on screen", async () => {
    change.mockResolvedValue({ ok: false, error: "GitHub said no." });
    show(have(pull(214, "Faster pictures")));
    press("Merge it");
    press("Merge it");
    await act(async () => {});
    expect(screen.getByRole("alert").textContent).toBe("GitHub said no.");
    expect(button("Merge it").disabled).toBe(false);
  });

  it("puts the question again when new commits came in", () => {
    const view = show(have(pull(214, "Faster pictures")));
    press("Merge it");
    view.rerender(
      <PullsView
        desk={desk()}
        pulls={have(pull(214, "Faster pictures", { head: "newer" }))}
        repo="me/shop"
      />,
    );
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it.each<[Partial<Pull>, RegExp]>([
    [{ draft: true }, /still a draft/],
    [{ mergeable: "no" }, /clashes with main/],
    [{ checks: checks(10, 2, 0) }, /until its failed checks pass/],
    [{ checks: checks(10, 0, 2) }, /once its checks finish/],
    [{ review: "changes" }, /Changes were asked for/],
  ])("says why it can't be merged: %o", (more, words) => {
    show(have(pull(214, "Faster pictures", more)));
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Merge it" })).toBeNull();
    expect(screen.queryByText("Draft") !== null).toBe(more.draft === true);
  });

  it.each([
    [{ running: true }, /^Kleio is working/],
    [{ changing: "/git/commit" }, /^A change is being made/],
  ])("is held while something else is going on: %o", (more, words) => {
    show(have(pull(214, "Faster pictures"), pull(215, "Second")), desk(more));
    fireEvent.click(button(/^Second/));
    const all = screen.getAllByRole<HTMLButtonElement>("button", { name: "Merge it" });
    expect(all.map((one) => one.disabled)).toEqual([true, true]);
    expect(screen.getAllByText(words)).toHaveLength(1);
  });

  it("holds the others in rows with the same inside, one question at a time", () => {
    show(have(pull(214, "Faster pictures"), pull(215, "Second", { body: "More of it." })));
    expect(screen.queryByText("More of it.")).toBeNull();
    press(/^Second/);
    expect(screen.getByText("More of it.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Merge it" })[0] as HTMLElement);
    expect(screen.getByText(QUESTION)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Merge it" })[1] as HTMLElement);
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(screen.getByText(/^Merge "Second" into main\?/)).toBeTruthy();
  });

  it("shortens a long description until it is asked for", () => {
    const body = `${"word ".repeat(80)}\n\nThe very end.`;
    show(have(pull(214, "Faster pictures", { body })));
    expect(screen.queryByText("The very end.")).toBeNull();
    press("Show all");
    expect(screen.getByText("The very end.")).toBeTruthy();
    press("Show less");
    expect(screen.queryByText("The very end.")).toBeNull();
  });

  it("lists what was merged, and says when none are open", () => {
    const d = desk();
    const done = pull(209, "Refund email", { state: "merged", mergedAt: Date.now() - 86_400_000 });
    show(have(done), d);
    expect(screen.getByRole("heading", { name: "No open pull requests" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Merged" });
    const row = within(list).getByRole("button", { name: /Refund email/ });
    expect(row.textContent).toContain("#209, 1d ago");
    fireEvent.click(row);
    expect(d.open).toHaveBeenCalledWith("https://github.com/me/shop/pull/209");
  });

  it("says what is wrong with GitHub, and tries again", () => {
    const out = load({ available: false, reason: "signed-out" });
    show(out);
    expect(screen.getByRole("heading", { name: NO_GITHUB["signed-out"].title })).toBeTruthy();
    press("Try again");
    expect(out.again).toHaveBeenCalledTimes(1);
  });

  it("shows that it is reading, and keeps the older list when a reread fails", () => {
    const view = show(load(null));
    expect(screen.getByRole("status").textContent).toBe("Reading the pull requests");
    const items = [pull(214, "Faster pictures")];
    const failed = load({ available: true, items }, { error: "Can't reach your host." });
    view.rerender(<PullsView desk={desk()} pulls={failed} repo={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Can't reach your host.");
    expect(screen.getByRole("heading", { name: "Faster pictures" })).toBeTruthy();
  });
});
