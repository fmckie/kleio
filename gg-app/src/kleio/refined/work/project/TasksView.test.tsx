// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectTask } from "../../../../agent";
import { TasksView } from "./TasksView";

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main", listen: vi.fn() }),
}));

afterEach(cleanup);

function task(id: string, status: ProjectTask["status"] = "pending"): ProjectTask {
  return { id, title: `Task ${id}`, prompt: `Do all of ${id}`, status, createdAt: "2026-12-01" };
}
function draw(tasks: ProjectTask[], running = false) {
  const on = { onRun: vi.fn(), onRunAll: vi.fn(), onDelete: vi.fn(), fill: vi.fn() };
  render(<TasksView tasks={tasks} running={running} {...on} />);
  return on;
}
const button = (name: string): HTMLButtonElement => screen.getByRole("button", { name });

describe("TasksView", () => {
  it("counts what is left and says each one's status", () => {
    draw([task("a"), task("b", "in-progress"), task("c", "done")]);
    expect(screen.getByRole("heading", { name: "2 to do" })).toBeTruthy();
    expect(screen.getByText("1 of 3 finished")).toBeTruthy();
    expect(button("Task a, Pending")).toBeTruthy();
    expect(button("Task b, Running")).toBeTruthy();
    expect(button("Task c, Done")).toBeTruthy();
    expect(screen.getByText("Task c").className).toContain("is-done");
  });

  it("runs one, runs all and deletes without asking", () => {
    const on = draw([task("a"), task("c", "done")]);
    fireEvent.click(button("Run Task a"));
    expect(on.onRun).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("button", { name: "Run Task c" })).toBeNull();
    fireEvent.click(button("Run all"));
    expect(on.onRunAll).toHaveBeenCalledOnce();
    fireEvent.click(button("Delete Task c"));
    expect(on.onDelete).toHaveBeenCalledWith("c");
  });

  it("can't run while Kleio is working, but can still delete", () => {
    draw([task("a")], true);
    expect(button("Run Task a").disabled).toBe(true);
    expect(button("Run all").disabled).toBe(true);
    expect(button("Delete Task a").disabled).toBe(false);
  });

  it("has nothing to run when all are done", () => {
    draw([task("c", "done")]);
    expect(screen.getByRole("heading", { name: "All done" })).toBeTruthy();
    expect(button("Run all").disabled).toBe(true);
  });

  it("keeps the full prompt behind the row", () => {
    draw([task("a")]);
    expect(screen.queryByText("Do all of a")).toBeNull();
    const row = button("Task a, Pending");
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Do all of a")).toBeTruthy();
  });

  it("offers to ask for one when there are none", () => {
    const on = draw([]);
    expect(screen.queryByRole("button", { name: "Run all" })).toBeNull();
    fireEvent.click(button("Ask for a task"));
    expect(on.fill).toHaveBeenCalledWith("Add a task to ");
  });
});
