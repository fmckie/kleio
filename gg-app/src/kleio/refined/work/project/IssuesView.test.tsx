// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IssuesView, plainParagraphs } from "./IssuesView";
import { NO_GITHUB, type GitDesk, type Issue, type Issues, type Load } from "./git";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const issue = (number: number, title: string, more: Partial<Issue> = {}): Issue => ({
  number,
  title,
  body: "",
  labels: [],
  at: Date.now() - 3 * 86_400_000,
  url: `https://github.com/me/shop/issues/${number}`,
  ...more,
});
const LIST = [
  issue(12, "Basket forgets", { labels: ["bug", "later"], body: "## Steps\n\nIt **forgets**." }),
  issue(9, "Dark mode", { labels: ["idea"] }),
];
const load = (data: Issues | null, more: Partial<Load<Issues>> = {}): Load<Issues> => ({
  data,
  error: null,
  missing: false,
  again: vi.fn(async () => {}),
  ...more,
});
const have = (items: readonly Issue[]): Issues => ({ available: true, items });
const desk = (): GitDesk => ({
  changes: load(null) as unknown as GitDesk["changes"],
  running: false,
  stamp: 0,
  changing: null,
  change: vi.fn(),
  fill: vi.fn(),
  open: vi.fn(),
  cwd: "/work",
});
const press = (name: string | RegExp): void =>
  void fireEvent.click(screen.getByRole("button", { name }));

afterEach(cleanup);

describe("IssuesView", () => {
  it("lists each with its number, age and first label", () => {
    render(<IssuesView desk={desk()} issues={load(have(LIST))} repo="me/shop" />);
    const row = screen.getByRole("button", { name: /Basket forgets/ });
    expect(row.textContent).toContain("#12, 3d ago");
    expect(screen.getByText("bug").className).toContain("is-you");
    expect(screen.getByText("idea").className).not.toContain("is-you");
    expect(screen.queryByText("later")).toBeNull();
  });

  it("opens to plain words, and hands it to Kleio or GitHub", () => {
    const d = desk();
    render(<IssuesView desk={d} issues={load(have(LIST))} repo="me/shop" />);
    press(/Basket forgets/);
    expect(screen.getByText("Steps").tagName).toBe("P");
    expect(screen.getByText("It forgets.").tagName).toBe("P");
    press("Work on this");
    expect(d.fill).toHaveBeenCalledWith('Fix "Basket forgets" (#12)');
    press("Open on GitHub");
    expect(d.open).toHaveBeenCalledWith("https://github.com/me/shop/issues/12");
    expect(d.change).not.toHaveBeenCalled();
  });

  it("says so when an issue has no description", () => {
    render(<IssuesView desk={desk()} issues={load(have(LIST))} repo={null} />);
    press(/Dark mode/);
    expect(screen.getByText("Nothing more was written.")).toBeTruthy();
  });

  it("finds by title, number or label", () => {
    render(<IssuesView desk={desk()} issues={load(have(LIST))} repo={null} />);
    const find = screen.getByRole("searchbox", { name: "Find an issue" });
    fireEvent.change(find, { target: { value: "#9" } });
    expect(screen.queryByText("Basket forgets")).toBeNull();
    fireEvent.change(find, { target: { value: "BUG" } });
    expect(screen.getByText("Basket forgets")).toBeTruthy();
    fireEvent.change(find, { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches that.")).toBeTruthy();
  });

  it("offers a new issue only when it knows where", () => {
    const d = desk();
    const view = render(<IssuesView desk={d} issues={load(have([]))} repo="me/shop" />);
    expect(screen.getByRole("heading", { name: "No open issues" })).toBeTruthy();
    press("New issue");
    expect(d.open).toHaveBeenCalledWith("https://github.com/me/shop/issues/new");
    view.rerender(<IssuesView desk={d} issues={load(have([]))} repo={null} />);
    expect(screen.queryByRole("button", { name: "New issue" })).toBeNull();
  });

  it.each(["no-gh", "signed-out", "offline", "failed", "no-remote"] as const)(
    "says what is wrong with GitHub: %s",
    (reason) => {
      const issues = load({ available: false, reason });
      render(<IssuesView desk={desk()} issues={issues} repo={null} />);
      expect(screen.getByRole("heading", { name: NO_GITHUB[reason].title })).toBeTruthy();
      expect(screen.getByText(NO_GITHUB[reason].words)).toBeTruthy();
      const again = screen.queryByRole("button", { name: "Try again" });
      expect(again === null).toBe(reason === "no-remote");
      if (again) fireEvent.click(again);
      expect(issues.again).toHaveBeenCalledTimes(again ? 1 : 0);
    },
  );

  it("shows that it is reading, and what went wrong", () => {
    const view = render(<IssuesView desk={desk()} issues={load(null)} repo={null} />);
    expect(screen.getByRole("status").textContent).toBe("Reading the issues");
    const failed = load(null, { error: "Can't reach your host." });
    view.rerender(<IssuesView desk={desk()} issues={failed} repo={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Can't reach your host.");
    expect(screen.queryByRole("status")).toBeNull();
    press("Try again");
    expect(failed.again).toHaveBeenCalledTimes(1);
  });

  it("keeps the older list when a reread fails, here or at GitHub", () => {
    const view = render(<IssuesView desk={desk()} issues={load(have(LIST))} repo={null} />);
    const failed = load(have(LIST), { error: "Can't reach your host." });
    view.rerender(<IssuesView desk={desk()} issues={failed} repo={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Can't reach your host.");
    expect(screen.getByText("Dark mode")).toBeTruthy();
    const offline = load({ available: false, reason: "offline" });
    view.rerender(<IssuesView desk={desk()} issues={offline} repo={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Can't reach GitHub");
    expect(screen.getByText("Dark mode")).toBeTruthy();
    const out = load({ available: false, reason: "signed-out" });
    view.rerender(<IssuesView desk={desk()} issues={out} repo={null} />);
    expect(screen.queryByText("Dark mode")).toBeNull();
  });
});

describe("plainParagraphs", () => {
  it("keeps paragraphs, headings and list items apart, without their marks", () => {
    const text =
      "<!-- template -->\r\n# Why\r\nIt is `slow`\nand [old](https://x.y).\n\n- [ ] one\n- **two**\n\n---\n```ts\nrun();\n```";
    expect(plainParagraphs(text)).toEqual(["Why", "It is slow and old.", "one", "two", "run();"]);
  });

  it("is empty for nothing", () => {
    expect(plainParagraphs(" \n\n<!-- only this -->")).toEqual([]);
  });
});
