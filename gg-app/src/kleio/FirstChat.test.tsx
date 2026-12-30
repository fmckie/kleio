// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { noteFirstPairing, shouldOpenSetup, markSetupSeen } from "../app-entry-view";
import { SettingsScreen } from "../SettingsScreen";
import { announceSessionRenewed } from "../session-renewal";
import type { SidecarEvent } from "../agent";

const native = vi.hoisted(() => ({
  waitForReady: vi.fn(async () => {}),
  retryWindowSession: vi.fn(async () => {}),
  getSettings: vi.fn(),
  authStatusWithError: vi.fn(),
  getLocalModels: vi.fn(),
  listModels: vi.fn(),
  getState: vi.fn(),
  authOAuthStart: vi.fn(async () => {}),
  authOAuthCancel: vi.fn(async () => {}),
  getSteroidsStatus: vi.fn(async () => null),
  onSteroidsChange: () => () => {},
}));
const listeners = vi.hoisted(() => new Set<(event: SidecarEvent) => void>());
vi.mock("../agent", () => ({
  ...native,
  subscribe: (fn: (event: SidecarEvent) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./settingsLayout", () => ({
  kleioSettingsTabs: (tabs: unknown) => tabs,
  KleioSettingsPage: () => <p>Normal settings</p>,
}));

const provider = (value: string, label: string, connected = false) => ({
  value,
  label,
  methods: ["oauth"],
  connected,
  connectedMethods: connected ? ["oauth"] : [],
});
const available = [
  provider("xai", "xAI (Grok)"),
  provider("openai", "OpenAI"),
  provider("gemini", "Gemini"),
];
const CLAUDE = {
  ...provider("anthropic", "Anthropic"),
  methods: ["apikey"],
  apiKeyLabel: "Anthropic",
  apiKeyUrl: "https://platform.claude.com/keys/api-keys",
};
const choice = { id: "chat-model", provider: "xai", name: "Chat model" };
const start = vi.fn(async () => {});
const off = vi.fn();
const launch = () =>
  render(
    <SettingsScreen onClose={off} initialTab="setup" onIntroduce={vi.fn()} onStartChat={start} />,
  );
const choose = () => screen.findByRole("heading", { name: "Choose your AI" });

beforeEach(() => {
  document.documentElement.classList.add("platform-macos");
  noteFirstPairing();
  vi.mocked(invoke).mockResolvedValue({
    active: { host: "studio.home" },
    thisMacHost: "studio.home",
  });
  native.authStatusWithError.mockResolvedValue({ providers: available, error: null });
  native.getLocalModels.mockResolvedValue({ endpoints: [] });
  native.listModels.mockResolvedValue([]);
  native.getState.mockResolvedValue({ provider: choice.provider, model: choice.id });
  native.getSettings.mockResolvedValue({ projectsRoot: "/chat" });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.classList.remove("platform-macos", "platform-ios");
  vi.clearAllMocks();
});

describe("Mac hand-off after pairing", () => {
  it("uses the device marker, never missing history or an upgrade, and leaves iPhone alone", async () => {
    expect(shouldOpenSetup(localStorage, false)).toBe(true);
    expect(shouldOpenSetup(localStorage, true)).toBe(false);
    markSetupSeen(localStorage);
    noteFirstPairing();
    expect(shouldOpenSetup(localStorage, false)).toBe(false);
    launch();
    expect(await screen.findByText("Normal settings")).toBeTruthy();
    expect(native.authStatusWithError).not.toHaveBeenCalled();
    localStorage.clear();
    expect(shouldOpenSetup(localStorage, false)).toBe(false);
    document.documentElement.classList.replace("platform-macos", "platform-ios");
    expect(shouldOpenSetup(localStorage, false)).toBe(true);
  });
  it("waits for credentials then shows only supported routes without optional checks", async () => {
    let finish!: (v: unknown) => void;
    native.authStatusWithError.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    launch();
    expect(screen.getByRole("status").textContent).toContain("Checking");
    expect(screen.queryByRole("heading")).toBeNull();
    finish({
      providers: [...available, { value: "key-only", label: "Key only", methods: ["apikey"] }],
      error: null,
    });
    await choose();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByRole("button", { name: "Use a model on this Mac" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "API key or server" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "More providers" })).toBeTruthy();
    expect(native.getSteroidsStatus).not.toHaveBeenCalled();
    expect(native.authOAuthStart).not.toHaveBeenCalled();
    expect(vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)).toEqual(["kleio_remote_status"]);
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Go to Home"));
    expect(off).toHaveBeenCalledOnce();
    expect(shouldOpenSetup(localStorage, false)).toBe(false);
  });
  it("cancels, retries and uses only the chosen account’s non-premium model", async () => {
    launch();
    await choose();
    fireEvent.click(screen.getByRole("button", { name: "Continue with Grok" }));
    await waitFor(() => expect(native.authOAuthStart).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(native.authOAuthCancel).toHaveBeenCalledWith("xai");
    await choose();
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue with ChatGPT" }));
    await waitFor(() => expect(native.authOAuthStart).toHaveBeenCalledWith("openai"));
    native.authStatusWithError.mockResolvedValue({
      providers: [provider("xai", "xAI (Grok)", true), provider("openai", "OpenAI", true)],
      error: null,
    });
    native.listModels.mockResolvedValue([
      choice,
      { id: "paid", provider: "openai", billing: { paid: true } },
      { id: "standard", provider: "openai" },
    ]);
    await act(async () => {
      for (const fn of listeners)
        fn({ type: "auth_done", data: { provider: "openai" } } as SidecarEvent);
    });
    expect(start).toHaveBeenCalledWith(expect.any(AbortSignal), "standard");
    expect(start).toHaveBeenCalledOnce();
    expect(shouldOpenSetup(localStorage, false)).toBe(false);
  });
  it("reuses the selected model once after a delayed read, never a different connected provider", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: [provider("openai", "OpenAI", true), provider("xai", "xAI (Grok)", true)],
      error: null,
    });
    native.getSettings.mockResolvedValue({
      chatModel: { provider: choice.provider, model: choice.id },
    });
    native.getState.mockResolvedValue({ provider: "openai", model: "other" });
    native.listModels.mockResolvedValue([{ id: "other", provider: "openai" }, choice]);
    launch();
    expect(await screen.findByText("Opening chat…")).toBeTruthy();
    expect(start).toHaveBeenCalledWith(expect.any(AbortSignal), choice.id);
    await act(async () => {
      announceSessionRenewed();
    });
    expect(start).toHaveBeenCalledOnce();
  });
  it("keeps the hand-off resumable if the workspace fails to open", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: [provider("xai", "xAI (Grok)", true)],
      error: null,
    });
    native.listModels.mockResolvedValue([choice]);
    native.getSettings.mockResolvedValue({
      chatModel: { provider: choice.provider, model: choice.id },
    });
    start.mockRejectedValueOnce(new Error("Couldn't select the model. private detail"));
    launch();
    expect((await screen.findByRole("alert")).textContent).not.toContain("private detail");
    expect(shouldOpenSetup(localStorage, false)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Use Chat model with xAI (Grok)" }));
    await waitFor(() => expect(shouldOpenSetup(localStorage, false)).toBe(false));
    expect(start).toHaveBeenCalledTimes(2);
  });
  it("does not replace an offline local selection with cloud", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: [provider("xai", "xAI (Grok)", true)],
      error: null,
    });
    native.listModels.mockResolvedValue([choice]);
    native.getSettings.mockResolvedValue({
      chatModel: { provider: "local", model: "local/ollama/test" },
    });
    launch();
    await choose();
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use Chat model with xAI (Grok)" }));
    expect(start).toHaveBeenCalledWith(expect.any(AbortSignal), choice.id);
  });
  it("offers Claude only through an Anthropic API key", async () => {
    native.authStatusWithError.mockResolvedValue({ providers: [CLAUDE, ...available] });
    launch();
    await choose();
    expect(screen.queryByRole("button", { name: /Claude|Anthropic/ })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "API key or server" }));
    expect(
      await screen.findByRole("button", { name: "Paste an API key for Anthropic" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Get a key from Anthropic" })).toBeTruthy();
  });
  it("tells someone with an old Claude sign-in that Claude now needs a key, and offers the rest", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: [{ ...CLAUDE, signInRetired: true }, ...available],
    });
    launch();
    await choose();
    expect(screen.getByRole("note").textContent).toBe(
      "Kleio no longer uses Claude sign-ins. To keep using Claude, add an Anthropic API key, which is billed separately from any Claude plan. Or choose another AI below.",
    );
    expect(screen.queryByRole("button", { name: "Continue with Claude" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue with ChatGPT" })).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
  });
  it("restarts a failed window session before checking readiness again", async () => {
    native.waitForReady.mockRejectedValueOnce(new Error("start failed"));
    launch();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await choose();
    expect(native.retryWindowSession).toHaveBeenCalledOnce();
    expect(native.retryWindowSession.mock.invocationCallOrder[0]).toBeLessThan(
      native.waitForReady.mock.invocationCallOrder[1]!,
    );
  });
  it("refreshes available models on renewal without repeating the opening request", async () => {
    native.getSettings.mockResolvedValue({
      chatModel: { provider: choice.provider, model: choice.id },
    });
    launch();
    await choose();
    native.authStatusWithError.mockResolvedValue({
      providers: [provider("xai", "xAI (Grok)", true)],
    });
    native.listModels.mockResolvedValue([choice]);
    await act(async () => announceSessionRenewed());
    expect(
      await screen.findByRole("button", { name: "Use Chat model with xAI (Grok)" }),
    ).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
  });
  it("keeps a connected Xiaomi key usable when a different variant was refused", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: [
        {
          ...provider("xiaomi", "Xiaomi", true),
          methods: ["apikey"],
          connectedMethods: ["apikey"],
          activeMethod: "apikey",
          keyState: "refused",
        },
      ],
    });
    native.listModels.mockResolvedValue([{ id: "mimo", provider: "xiaomi", name: "MiMo" }]);
    launch();
    expect(await screen.findByRole("button", { name: "Use MiMo with Xiaomi" })).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
  });
  it("names a remote Mac and accepts a verified local model without a cloud account", async () => {
    vi.mocked(invoke).mockResolvedValue({ active: { host: "studio.home" }, thisMacHost: null });
    native.getLocalModels.mockRejectedValueOnce(new Error("private detail"));
    launch();
    expect((await screen.findByRole("alert")).textContent).not.toContain("private detail");
    expect(screen.queryByText("Choose your AI")).toBeNull();
    fireEvent.click(screen.getByText("Try again"));
    await choose();
    expect(screen.getByText("Use a model on studio")).toBeTruthy();
    const local = {
      id: "local/ollama/test",
      provider: "local",
      local: true,
      supportsTools: true,
      endpoint: "Ollama",
      name: "Test",
    };
    native.getLocalModels.mockResolvedValue({ endpoints: [{ reachable: true, models: [local] }] });
    native.listModels.mockResolvedValue([local]);
    native.getSettings.mockResolvedValue({ chatModel: { provider: "local", model: local.id } });
    cleanup();
    launch();
    await waitFor(() => expect(start).toHaveBeenCalledWith(expect.any(AbortSignal), local.id));
    expect(native.authOAuthStart).not.toHaveBeenCalled();
  });
});

it("returns keyboard focus after cancelling a first-run sign-in and keeps the pairing", async () => {
  launch();
  await choose();
  const login = screen.getByRole("button", { name: "Continue with ChatGPT" });
  expect(login.textContent).toContain("Messages go to OpenAI");
  login.focus();
  fireEvent.click(login);
  await waitFor(() => expect(native.authOAuthStart).toHaveBeenCalledWith("openai"));
  expect(screen.getByRole("dialog").classList.contains("fr-sheet")).toBe(true);
  const cancel = screen.getByRole("button", { name: "Cancel" });
  const close = screen.getByRole("button", { name: "Close" });
  expect(document.activeElement).toBe(cancel);
  fireEvent.keyDown(cancel, { key: "Tab" });
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Tab" });
  expect(document.activeElement).toBe(cancel);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(login));
  expect(native.authOAuthCancel).toHaveBeenCalledExactlyOnceWith("openai");
  expect(shouldOpenSetup(localStorage, false)).toBe(true);
  expect(start).not.toHaveBeenCalled();
});
