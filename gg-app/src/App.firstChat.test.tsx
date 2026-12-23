// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { noteFirstPairing, shouldOpenSetup } from "./app-entry-view";

const commands: string[] = [];
const model = { id: "chat-model", provider: "openai", name: "Test model" };
const cwd = "/synthetic/projects";
let connected = false;
mockWindows("main");
mockIPC(
  (cmd) => {
    commands.push(cmd);
    switch (cmd) {
      case "kleio_remote_status":
        return { active: { host: "studio.home", admin: true }, thisMacHost: "studio.home" };
      case "sidecar_port":
        return 12345;
      case "app_settings_get":
        return {
          projectsRoot: cwd,
          configured: true,
          chatModel: { provider: model.provider, model: model.id },
        };
      case "app_auth_status":
        return {
          providers: [
            {
              value: model.provider,
              label: "OpenAI",
              methods: ["oauth"],
              connected,
              connectedMethods: connected ? ["oauth"] : [],
            },
          ],
        };
      case "agent_state":
      case "agent_switch_model":
        return { cwd, mode: "chat", model: model.id, provider: model.provider, running: false };
      case "agent_local":
        return { endpoints: [] };
      case "agent_models":
        return { models: connected ? [model] : [] };
      case "agent_history":
        return { history: [] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [] };
      case "routines_list":
        return { routines: [] };
      case "kleio_recent_pairings":
        return [];
      case "window_restore_target":
      case "window_tray_intent":
      case "select_project":
      case "plugin:log|log":
        return null;
      default:
        return new Promise(() => {});
    }
  },
  { shouldMockEvents: true },
);
const { default: App } = await import("./App");
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

beforeEach(() => {
  commands.length = 0;
  document.documentElement.classList.add("platform-macos");
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: media.includes("prefers-reduced-motion"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("platform-macos");
  localStorage.clear();
  vi.unstubAllGlobals();
  if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollTo", scroll);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});
afterAll(clearMocks);

it("focuses the paired Mac's real composer once and preserves typing across provider refreshes", async () => {
  connected = true;
  noteFirstPairing();
  render(<App />);
  const field = await screen.findByPlaceholderText("Tell Kleio what you want");
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(await screen.findByText("Messages go to OpenAI")).toBeTruthy();
  expect(screen.getByText("What shall we create?")).toBeTruthy();
  expect(shouldOpenSetup(localStorage, false)).toBe(false);
  fireEvent.change(field, { target: { value: "A seaside hotel in Margate opens in May" } });
  const reads = () => commands.filter((cmd) => cmd === "agent_models").length;
  const before = reads();
  const refresh = () => act(async () => emit("agent-event", { type: "models_change", data: {} }));
  await refresh();
  expect(reads()).toBeGreaterThan(before);
  expect(document.activeElement).toBe(field);
  const dictate = screen.getByRole("button", { name: "Dictate" });
  dictate.focus();
  await refresh();
  expect(document.activeElement).toBe(dictate);
  expect(screen.getByDisplayValue("A seaside hotel in Margate opens in May")).toBe(field);
  expect(commands.filter((cmd) => cmd === "select_project")).toHaveLength(1);
  expect(commands.filter((cmd) => cmd === "agent_switch_model")).toHaveLength(1);
  expect(commands).not.toContain("agent_prompt");
  expect(commands).not.toContain("kleio_api");
});

it("leaves a signed-out returning Mac with no chats on Home, even without saved UI preferences", async () => {
  connected = false;
  render(<App />);
  expect(await screen.findByText("Connect AI to send messages")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Chat" })).toBeTruthy();
  expect(screen.queryByText("Choose your AI")).toBeNull();
  expect(commands).not.toContain("select_project");
  expect(commands).not.toContain("agent_history");
});
