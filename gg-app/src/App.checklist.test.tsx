// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState, ChecklistSnapshot, HistoryEntry, SidecarEvent } from "./agent";

mockWindows("main");
mockIPC(() => new Promise(() => {}));
const { default: App } = await import("./App");
const agent = await import("./agent");
const scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearMocks();
  // What the closed app still asks for is never answered.
  mockWindows("main");
  mockIPC(() => new Promise(() => {}));
  localStorage.clear();
  if (scrollToDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

const CHECKLIST_PROMPT = `# Checklist: Git & GitHub

Check this project for one item of its health checklist and report in plain words.

Check and report only. Do not edit project files.

- id: \`git-github\``;

const SNAPSHOT: ChecklistSnapshot = {
  staleAfterDays: 30,
  detectionWarnings: [],
  items: [
    {
      id: "git-github",
      group: "Source control",
      title: "Git & GitHub",
      description: "Repository setup",
      check: "Inspect git",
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
      detection: { summary: "Git initialized", facts: ["Git repository initialized"] },
      runPrompt: CHECKLIST_PROMPT,
    },
    {
      id: "agent-setup",
      group: "Foundations",
      title: "Agent setup",
      description: "A current agent context file and useful skills.",
      check: "Inspect agent instructions",
      skill: null,
      setupCommand: "init",
      status: "not-run",
      checkedAt: null,
      commit: null,
      uncommittedChanges: false,
      result: null,
      summary: null,
      findings: [],
      evidence: [],
      detection: null,
      runPrompt: CHECKLIST_PROMPT.replace("Git & GitHub", "Agent setup"),
    },
  ],
};
function harness(history: HistoryEntry[] = []): {
  fetches: ReturnType<typeof vi.fn>;
  sends: ReturnType<typeof vi.fn>;
  emit: (event: SidecarEvent) => void;
} {
  const listeners = new Set<(event: SidecarEvent) => void>();
  vi.spyOn(agent, "subscribe").mockImplementation((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  });
  const state: AgentState = {
    cwd: "/workspaces/checklist",
    mode: "code",
    provider: "anthropic",
    model: "claude-sonnet-4-6",
    running: false,
  };
  const fetches = vi.fn(() => SNAPSHOT);
  const sends = vi.fn();
  mockWindows("main");
  mockIPC((command, payload) => {
    switch (command) {
      case "window_restore_target":
        return { mode: "code", cwd: state.cwd, sessionPath: null };
      case "sidecar_port":
        return 12345;
      case "agent_state":
        return state;
      case "agent_models":
        return { models: [{ id: state.model, provider: state.provider }] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [] };
      case "agent_history":
        return { history };
      case "agent_checklist":
        return fetches();
      case "agent_prompt":
        sends(payload);
        return null;
      case "plugin:log|log":
        return null;
      default:
        return new Promise(() => {});
    }
  });
  return {
    fetches,
    sends,
    emit: (event) => {
      for (const listener of listeners) listener(event);
    },
  };
}

/** One of the project side's views, by its button. */
const view = (name: string): HTMLElement =>
  screen.getByRole("button", { name: new RegExp(`^${name}`) });
async function openChecklist(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Show project" }));
  fireEvent.click(await screen.findByRole("button", { name: /^Checklist/ }));
}

describe("the checklist beside the session", () => {
  it("is read when its view is opened, and again after a run ends", async () => {
    const { fetches, emit } = harness();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Show project" }));
    await screen.findByRole("button", { name: /^Checklist/ });
    await act(async () => {
      emit({ type: "run_end", data: {} });
    });
    expect(fetches).not.toHaveBeenCalled();
    fireEvent.click(view("Checklist"));
    expect(await screen.findByText("Git initialized · Not reviewed")).toBeTruthy();
    expect(screen.queryByText("Reading project setup…")).toBeNull();
    expect(fetches).toHaveBeenCalledOnce();
    await act(async () => {
      emit({ type: "run_end", data: {} });
    });
    await waitFor(() => expect(fetches).toHaveBeenCalledTimes(2));
    // Out of sight again, it asks for nothing.
    fireEvent.click(view("Notes"));
    await act(async () => {
      emit({ type: "run_end", data: {} });
    });
    expect(fetches).toHaveBeenCalledTimes(2);
  });

  it.each(["reopen", "normal-chat completion"])(
    "clears a stale no-result notice after a later record on %s",
    async (refresh) => {
      const { fetches, sends, emit } = harness();
      render(<App />);
      await openChecklist();
      fireEvent.click(await screen.findByRole("button", { name: "Check Git & GitHub" }));
      await waitFor(() => expect(sends).toHaveBeenCalledOnce());
      await act(async () => {
        emit({ type: "run_end", data: {} });
      });
      expect(
        await screen.findByText("No result recorded. View the conversation for details."),
      ).toBeTruthy();
      const recorded: ChecklistSnapshot = {
        ...SNAPSHOT,
        items: SNAPSHOT.items.map((item) =>
          item.id === "git-github"
            ? { ...item, status: "passed", result: "pass", checkedAt: "2026-10-05T12:00:00Z" }
            : item,
        ),
      };
      fetches.mockReturnValue(recorded);
      if (refresh === "reopen") {
        fireEvent.click(view("Notes"));
        fireEvent.click(view("Checklist"));
      } else {
        await act(async () => {
          emit({ type: "run_end", data: {} });
        });
      }
      expect(await screen.findByText("Checked 5 Oct 2026")).toBeTruthy();
      expect(
        screen.queryByText("No result recorded. View the conversation for details."),
      ).toBeNull();
    },
  );

  it("ignores an older fetch that finishes after a newer record", async () => {
    const { fetches, emit } = harness();
    let resolveOld: ((snapshot: ChecklistSnapshot) => void) | undefined;
    fetches.mockReturnValueOnce(
      new Promise<ChecklistSnapshot>((resolve) => {
        resolveOld = resolve;
      }),
    );
    render(<App />);
    await openChecklist();
    await waitFor(() => expect(fetches).toHaveBeenCalledOnce());
    fetches.mockReturnValue({
      ...SNAPSHOT,
      items: SNAPSHOT.items.map((item) => ({
        ...item,
        status: "passed",
        result: "pass",
        checkedAt: "2026-10-05T12:00:00Z",
      })),
    });
    await act(async () => {
      emit({ type: "run_end", data: {} });
    });
    await waitFor(() => expect(screen.getAllByText("Checked 5 Oct 2026")).toHaveLength(2));
    await act(async () => {
      resolveOld?.(SNAPSHOT);
    });
    expect(screen.getAllByText("Checked 5 Oct 2026")).toHaveLength(2);
    expect(screen.queryByText("Git initialized · Not reviewed")).toBeNull();
  });

  it.each([
    ["Git & GitHub", SNAPSHOT.items[0]!.runPrompt, "Checking Git & GitHub"],
    ["Agent setup", "/init", "/init"],
  ])("checks %s in the conversation, once, and keeps the draft", async (title, text, label) => {
    const { sends } = harness();
    render(<App />);
    const draft = await screen.findByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(draft, { target: { value: "Keep this draft" } });
    await openChecklist();
    const check = await screen.findByRole("button", { name: `Check ${title}` });
    fireEvent.click(check);
    await waitFor(() => expect(sends).toHaveBeenCalledOnce());
    expect(sends.mock.calls[0]?.[0]).toMatchObject({ text, attachments: [] });
    expect(screen.getByText(label).classList.contains("command-shimmer")).toBe(true);
    expect(screen.getByRole("textbox")).toBe(draft);
    expect(draft.value).toBe("Keep this draft");
    expect(check.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(check);
    expect(sends).toHaveBeenCalledOnce();
  });

  it("restores the same shimmer label on session return and reload without exposing or recalling the full prompt", async () => {
    const history: HistoryEntry[] = [
      { role: "user", text: "Keep this real user prompt" },
      { role: "user", text: CHECKLIST_PROMPT },
      { role: "assistant", text: "The check is complete." },
    ];
    harness(history);
    // First mount resumes an existing session; the second reloads that same
    // persisted history. Neither relies on the original in-memory label.
    for (let mount = 0; mount < 2; mount++) {
      const view = render(<App />);
      const label = await screen.findByText("Checking Git & GitHub");
      expect(label.classList.contains("command-shimmer")).toBe(true);
      expect(label.closest(".user-msg")?.textContent).toBe("Checking Git & GitHub");
      expect(screen.queryByText(/Check this project for one item/)).toBeNull();
      // It is the session's title too.
      expect(
        screen.getByText("Keep this real user prompt", { selector: ".user-msg, .user-msg *" }),
      ).toBeTruthy();
      expect(screen.getByText("The check is complete.")).toBeTruthy();
      const input = screen.getByRole<HTMLTextAreaElement>("textbox");
      fireEvent.keyDown(input, { key: "ArrowUp" });
      expect(input.value).toBe("Keep this real user prompt");
      // Recovery is display-only; retain the complete instructions in history.
      expect(history[1]?.text).toBe(CHECKLIST_PROMPT);
      view.unmount();
    }
  });
});
