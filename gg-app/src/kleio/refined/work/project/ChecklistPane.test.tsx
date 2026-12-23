// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChecklistEntry } from "../../../../agent";
import { ChecklistPane, type ChecklistLoad } from "./ChecklistPane";

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main", listen: vi.fn() }),
}));

afterEach(cleanup);

function item(id: string, overrides: Partial<ChecklistEntry> = {}): ChecklistEntry {
  return {
    id,
    title: id,
    group: "Foundations",
    description: `What ${id} is for`,
    check: "Inspect the project",
    skill: null,
    setupCommand: null,
    status: "not-run",
    checkedAt: null,
    commit: null,
    uncommittedChanges: false,
    result: null,
    summary: null,
    findings: [],
    evidence: [],
    runPrompt: `Check ${id}`,
    ...overrides,
  };
}
const passed: Partial<ChecklistEntry> = {
  status: "passed",
  result: "pass",
  checkedAt: "2026-10-05T09:00:00Z",
};
function ready(items: ChecklistEntry[], detectionWarnings: string[] = []): ChecklistLoad {
  return { kind: "ready", snapshot: { staleAfterDays: 30, items, detectionWarnings } };
}
function props(load: ChecklistLoad) {
  return {
    load,
    running: false,
    activeId: null,
    notice: null,
    onRun: vi.fn(),
    onRetry: vi.fn(),
  };
}
const row = (name: string): HTMLElement => screen.getByRole("group", { name });
const check = (name: string): HTMLElement => screen.getByRole("button", { name: `Check ${name}` });

describe("ChecklistPane", () => {
  it("counts what is left, leaving out what doesn't apply", () => {
    const { rerender } = render(
      <ChecklistPane
        {...props(
          ready([item("tests"), item("docs", passed), item("ios", { status: "not-applicable" })]),
        )}
      />,
    );
    expect(screen.getByRole("heading", { name: "1 to check" })).toBeTruthy();
    expect(screen.getByText("1 of 2 pass")).toBeTruthy();
    expect(within(row("ios")).getByText("Not applicable")).toBeTruthy();
    rerender(<ChecklistPane {...props(ready([item("docs", passed)]))} />);
    expect(screen.getByRole("heading", { name: "All good" })).toBeTruthy();
  });

  it("groups the checks and says how each one stands", () => {
    const issues: Partial<ChecklistEntry> = {
      status: "needs-work",
      result: "issues",
      checkedAt: "2026-10-05T09:00:00Z",
      findings: ["a.ts:1", "b.ts:2"],
    };
    render(
      <ChecklistPane
        {...props(
          ready([
            item("git", {
              group: "Source control",
              detection: { summary: "Git initialized", facts: ["One branch"] },
            }),
            item("tests", { ...issues, changedSinceCheck: true }),
            item("docs", issues),
            item("deps", { status: "due", result: "issues" }),
            item("lint", passed),
          ]),
        )}
      />,
    );
    expect(screen.getByRole("heading", { name: "Source control" })).toBeTruthy();
    const main = screen.getByRole("region", { name: "Foundations" });
    expect(within(main).getByText("4 checks")).toBeTruthy();
    expect(within(row("git")).getByText("Git initialized · Not reviewed")).toBeTruthy();
    expect(
      within(row("tests")).getByText("2 findings reported · Code changed since, check again"),
    ).toBeTruthy();
    expect(within(row("docs")).getByText("2 findings reported")).toBeTruthy();
    expect(within(row("deps")).getByText("Review due · Findings reported")).toBeTruthy();
    expect(within(row("lint")).getByText("Checked 5 Oct 2026")).toBeTruthy();
  });

  it("keeps the rest behind the row's arrow", () => {
    render(
      <ChecklistPane
        {...props(
          ready([
            item("security", {
              status: "needs-work",
              result: "issues",
              checkedAt: "2026-10-05T09:00:00Z",
              commit: "abc1234def",
              uncommittedChanges: true,
              summary: "Login review",
              findings: ["auth.ts:4: missing check"],
              evidence: ["Read auth.ts"],
              detection: { summary: "Found", facts: ["Uses sessions"] },
            }),
          ]),
        )}
      />,
    );
    expect(screen.queryByText("What security is for")).toBeNull();
    fireEvent.click(within(row("security")).getByRole("button", { expanded: false }));
    for (const words of [
      "What security is for",
      "Login review",
      "auth.ts:4: missing check",
      "Read auth.ts",
      "Uses sessions",
      "Last checked 5 Oct 2026 at abc1234, with changes not committed yet",
    ])
      expect(screen.getByText(words)).toBeTruthy();
  });

  it("filters to what needs review and to findings", () => {
    render(
      <ChecklistPane
        {...props(
          ready([
            item("security", { status: "due", result: "issues", findings: ["a finding"] }),
            item("tests"),
            item("docs", passed),
          ]),
        )}
      />,
    );
    const views = screen.getByRole("group", { name: "Checklist views" });
    fireEvent.click(within(views).getByRole("button", { name: "Needs review" }));
    expect(check("security")).toBeTruthy();
    expect(check("tests")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check docs" })).toBeNull();
    fireEvent.click(within(views).getByRole("button", { name: "Findings" }));
    expect(check("security")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check tests" })).toBeNull();
    fireEvent.click(within(views).getByRole("button", { name: "All" }));
    expect(check("docs")).toBeTruthy();
  });

  it("checks one, and holds the buttons while Kleio is working", () => {
    const tests = item("tests");
    const setup = item("agent-setup");
    const p = props(ready([tests, setup, item("other", { runPrompt: null })]));
    const { rerender } = render(<ChecklistPane {...p} />);
    expect(check("tests").title).toBe("Check and report, then choose what to fix");
    expect(check("agent-setup").title).toBe("Run /init to create or update project instructions");
    fireEvent.click(check("other"));
    expect(check("other").getAttribute("aria-disabled")).toBe("true");
    expect(p.onRun).not.toHaveBeenCalled();
    fireEvent.click(check("tests"));
    expect(p.onRun).toHaveBeenCalledWith(tests);

    rerender(<ChecklistPane {...p} running activeId="tests" />);
    expect(row("tests").getAttribute("data-state")).toBe("checking");
    expect(row("tests").querySelector(".rf-ring.is-turning")).toBeTruthy();
    expect(check("tests").textContent).toBe("Checking…");
    // Stopping is the conversation's.
    expect(screen.queryByRole("button", { name: /stop/i })).toBeNull();
    expect(check("agent-setup").title).toBe("The agent is busy");
    fireEvent.click(check("agent-setup"));
    expect(p.onRun).toHaveBeenCalledOnce();
    expect(screen.getByText("tests: Checking…").getAttribute("aria-live")).toBe("polite");

    rerender(<ChecklistPane {...p} load={ready([item("tests", passed)])} />);
    expect(screen.getByText("tests: Checked 5 Oct 2026")).toBeTruthy();
  });

  it("says when a check left no result, and doesn't call it done", () => {
    render(
      <ChecklistPane
        {...props(ready([item("tests")]))}
        notice={{ id: "tests", checkedAt: null, message: "No result recorded." }}
      />,
    );
    expect(within(row("tests")).getByText("No result recorded.")).toBeTruthy();
    expect(row("tests").getAttribute("data-state")).toBe("needs-work");
    expect(screen.queryByText(/^Checked /)).toBeNull();
  });

  it("gives each row its state, for its mark", () => {
    render(
      <ChecklistPane
        {...props(
          ready([
            item("unrun"),
            item("docs", passed),
            item("deps", { status: "due" }),
            item("skipped", { status: "not-applicable", result: "not-applicable" }),
          ]),
        )}
      />,
    );
    expect(
      ["unrun", "docs", "deps", "skipped"].map((name) => row(name).getAttribute("data-state")),
    ).toEqual(["not-run", "passed", "due", "not-applicable"]);
  });

  it("has its loading, trouble, warning and nothing-found states", () => {
    const p = props({ kind: "loading" });
    const { rerender } = render(<ChecklistPane {...p} />);
    expect(screen.getByRole("status").textContent).toContain("Reading project setup");
    rerender(<ChecklistPane {...p} load={{ kind: "error" }} />);
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(p.onRetry).toHaveBeenCalledOnce();
    rerender(<ChecklistPane {...p} load={ready([item("docs")], ["package.json is broken"])} />);
    expect(screen.queryByText("package.json is broken")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Some setup could not be inspected" }));
    expect(screen.getByText("package.json is broken")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Findings" }));
    expect(screen.getByRole("status").textContent).toBe("No recorded findings.");
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.queryByText("No recorded findings.")).toBeNull();
    expect(check("docs")).toBeTruthy();
  });
});
