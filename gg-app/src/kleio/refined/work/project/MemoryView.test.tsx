// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteJiwa,
  deleteMemory,
  listJiwa,
  listMemories,
  saveMemory,
  type JiwaSnapshot,
  type Memory,
  type MemorySnapshot,
  type SidecarEvent,
} from "../../../../agent";
import { MemoryView } from "./MemoryView";

let send: ((event: SidecarEvent) => void) | undefined;
vi.mock("../../../../agent", () => ({
  deleteJiwa: vi.fn(),
  deleteMemory: vi.fn(),
  listJiwa: vi.fn(),
  listMemories: vi.fn(),
  saveJiwa: vi.fn(),
  saveMemory: vi.fn(),
  subscribe: vi.fn((handler: (event: SidecarEvent) => void) => {
    send = handler;
    return vi.fn();
  }),
  isJiwaChangeEvent: (event: SidecarEvent) => event.type === "jiwa_change",
  isMemoryChangeEvent: (event: SidecarEvent) => event.type === "memory_change",
}));

const at = "2026-07-12T00:00:00.000Z";
const entry = { importance: 5, createdAt: at, updatedAt: at };
const SHORT = "Prefers short answers.";
const NAME = "Call yourself Blargo.";
const first: Memory = { ...entry, id: "m1", text: SHORT, category: "preference" };
const second: Memory = { ...entry, id: "m2", text: "Works in Leeds.", category: "identity" };
const memories = (...list: Memory[]): MemorySnapshot => ({
  softLimit: 60,
  hardLimit: 90,
  memories: list,
});
const jiwa: JiwaSnapshot = {
  softLimit: 60,
  hardLimit: 90,
  jiwa: [{ ...entry, id: "j1", text: NAME, category: "identity" }],
};
const press = (name: string): boolean => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  vi.mocked(listMemories).mockResolvedValue(memories(first));
  vi.mocked(listJiwa).mockResolvedValue(jiwa);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MemoryView", () => {
  it("lists what is remembered in the side, not in a window", async () => {
    render(<MemoryView />);
    expect(await screen.findByText(SHORT)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What I remember" })).toBeTruthy();
    expect(screen.getByText("1 memory")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("Preference, importance 5 of 5")).toBeTruthy();
  });

  it("switches to Jiwa from the keyboard and forgets only the one pressed", async () => {
    vi.mocked(deleteJiwa).mockResolvedValue({ ...jiwa, jiwa: [] });
    render(<MemoryView />);
    await screen.findByText(SHORT);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Memories" }), { key: "ArrowRight" });
    const tab = screen.getByRole("tab", { name: "Jiwa" });
    expect(document.activeElement).toBe(tab);
    expect(screen.getByRole("tabpanel", { name: "Jiwa" }).id).toBe(
      tab.getAttribute("aria-controls"),
    );
    press(`Forget: ${NAME}`);
    expect(await screen.findByText(/^No instructions yet/)).toBeTruthy();
    expect(deleteJiwa).toHaveBeenCalledWith("j1");
    expect(deleteMemory).not.toHaveBeenCalled();
    expect(screen.getByText("0 instructions")).toBeTruthy();
  });

  it("adds one with its category and importance, says so and gives the focus back", async () => {
    vi.mocked(saveMemory).mockResolvedValue({ ...memories(first, second), memory: second });
    render(<MemoryView />);
    await screen.findByText(SHORT);
    press("Remember something");
    const form = screen.getByRole("form", { name: "New memory" });
    const words = within(form).getByRole("textbox", { name: "Memory" });
    await waitFor(() => expect(document.activeElement).toBe(words));
    expect(within(form).getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.change(words, { target: { value: " Works in Leeds. " } });
    fireEvent.click(within(form).getByRole("radio", { name: "Identity" }));
    fireEvent.click(within(form).getByRole("radio", { name: "5" }));
    press("Save");
    expect(await screen.findByText("Works in Leeds.")).toBeTruthy();
    expect(saveMemory).toHaveBeenCalledWith(null, {
      text: "Works in Leeds.",
      category: "identity",
      importance: 5,
    });
    expect(screen.getByRole("status").textContent).toBe("Memory added.");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Remember something" }),
      ),
    );
  });

  it("keeps the words when a save is refused, and Escape puts the list back", async () => {
    vi.mocked(saveMemory).mockRejectedValue("not found");
    render(<MemoryView />);
    await screen.findByText(SHORT);
    press(`Edit memory: ${SHORT}`);
    const words = screen.getByRole("textbox", { name: "Memory" });
    fireEvent.change(words, { target: { value: "a".repeat(540) } });
    expect(screen.getByText("540 / 600")).toBeTruthy();
    press("Save");
    expect((await screen.findByRole("alert")).textContent).toContain("older Kleio");
    expect(words).toHaveProperty("value", "a".repeat(540));
    fireEvent.keyDown(words, { key: "Escape" });
    expect(screen.queryByRole("form")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: `Edit memory: ${SHORT}` }),
      ),
    );
  });

  it("says what went wrong and reads again", async () => {
    vi.mocked(listMemories).mockRejectedValueOnce(new Error("daemon unavailable"));
    render(<MemoryView />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn't load memories: daemon unavailable",
    );
    press("Try again");
    expect(await screen.findByText(SHORT)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("follows changes made elsewhere", async () => {
    render(<MemoryView />);
    await screen.findByText(SHORT);
    vi.mocked(listMemories).mockResolvedValue(memories(first, second));
    act(() => send?.({ type: "memory_change", data: { count: 2 } }));
    expect(await screen.findByText("Works in Leeds.")).toBeTruthy();
    expect(screen.getByText("2 memories")).toBeTruthy();
  });

  it("warns when it is full", async () => {
    const full = Array.from({ length: 90 }, (_, n) => ({ ...first, id: `n${n}`, text: `No ${n}` }));
    vi.mocked(listMemories).mockResolvedValue(memories(...full));
    render(<MemoryView />);
    expect(await screen.findByText("Full. Adding one removes the least important.")).toBeTruthy();
  });
});
