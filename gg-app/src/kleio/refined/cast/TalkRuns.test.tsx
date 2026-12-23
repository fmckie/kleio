// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { HistoryEntry } from "../../../agent";
import type { Run, ToolActivityEntry } from "../../kleioApi";
import { blocksOf, QuietChecks } from "./TalkRuns";
import { TalkNow } from "./TalkSteps";

afterEach(cleanup);

const task: HistoryEntry = { role: "user", text: '\u23F0 Scheduled task "Flights": Check them.' };
const you: HistoryEntry = { role: "user", text: "Thanks" };
const says = (text: string): HistoryEntry => ({ role: "assistant", text });
const run = (id: string, quiet: boolean): Run => ({
  id,
  blobId: "b1",
  scheduleId: "s1",
  label: "Flights",
  startedAt: "2026-12-20T08:00:00Z",
  endedAt: "2026-12-20T08:01:00Z",
  outcome: "ok",
  ...(quiet ? { quiet } : {}),
});

describe("quiet runs", () => {
  const shape = (history: HistoryEntry[], runs: [number, Run][]): (number | string)[] =>
    blocksOf(history, new Map(runs)).map(({ at, quiet }) =>
      quiet ? quiet.map((c) => c.run.id).join("+") : at,
    );

  it("fold together only when next to each other", () => {
    const history = [task, says("a"), task, says("b"), task, says("News"), task, says("c"), you];
    expect(
      shape(history, [
        [0, run("r1", true)],
        [2, run("r2", true)],
        [4, run("r3", false)],
        [6, run("r4", true)],
      ]),
    ).toEqual(["r1+r2", 4, 5, "r4", 8]);
  });

  it("stay open as the newest thing, when unknown, and around a summary", () => {
    expect(shape([task, says("a")], [[0, run("r1", true)]])).toEqual([0, 1]);
    expect(shape([task, says("a"), you], [])).toEqual([0, 1, 2]);
    const summarised: HistoryEntry = { role: "assistant", text: "", compacted: true };
    expect(shape([task, summarised, says("a"), you], [[0, run("r1", true)]])).toEqual([0, 1, 2, 3]);
  });

  it("count one as one", () => {
    const asked = { label: "Flights", prompt: "Check them." };
    render(
      <QuietChecks
        checks={[{ run: run("r1", true), asked, said: [says("All on time.")] }]}
        read={(m) => m.text}
      />,
    );
    expect(screen.getByRole("button", { name: "1 check with nothing to report" })).toBeTruthy();
  });
});

describe("its steps while it works", () => {
  const step = (n: number, status: ToolActivityEntry["status"] = "done"): ToolActivityEntry => ({
    id: `t${n}`,
    name: "read",
    summary: `file-${n}.md`,
    status,
    startedAt: "2026-12-20T08:00:00Z",
    ...(status === "running" ? {} : { endedAt: "2026-12-20T08:00:02Z" }),
  });

  it("shows the last three, with the earlier ones and how they went in a fold", () => {
    const entries = [step(1, "failed"), step(2), step(3), step(4), step(5, "running")];
    render(<TalkNow entries={entries} nowMs={0} label="Doing" />);
    const rows = within(screen.getByRole("list", { name: "Doing" })).getAllByRole("listitem");
    expect(rows.map((r) => /file-\d/.exec(r.textContent ?? "")?.[0])).toEqual([
      "file-3",
      "file-4",
      "file-5",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "2 earlier steps" }));
    const earlier = screen.getByRole("list", { name: "Earlier steps" });
    expect(within(earlier).getAllByRole("listitem")).toHaveLength(2);
    expect(earlier.textContent).toMatch(/failed · 2/);
  });

  it("has nothing to fold with three or fewer", () => {
    render(<TalkNow entries={[step(1), step(2)]} nowMs={0} label="Doing" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
