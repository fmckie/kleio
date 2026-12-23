// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { shouldOpenSetup } from "../app-entry-view";
import { profile, simulation } from "./simulation";
import { ticket, studioUrl, pairCode } from "./studio";

const catalogue = async () => ({
  providers: ["openai", "anthropic"].map((value) => ({
    value,
    label: value === "openai" ? "OpenAI" : "Anthropic",
    description: value,
    methods: ["oauth" as const],
    connected: false,
    connectedMethods: [],
  })),
});
const immediate = async () => {};
let sim: ReturnType<typeof simulation>;
const restart = vi.fn();
mockWindows("main");
mockIPC(
  (command, args) => {
    if (command === "plugin:process|restart") return restart();
    if (command === "plugin:log|log" || command.startsWith("plugin:window|")) return;
    return sim(command, args as Parameters<typeof sim>[1]);
  },
  { shouldMockEvents: true },
);
const { default: App } = await import("../App");
const { KleioGate } = await import("../kleio/KleioGate");
const mount = () =>
  render(
    <KleioGate>
      <App />
    </KleioGate>,
  );
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
const click = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};

beforeEach(() => {
  restart.mockClear();
  vi.stubEnv("KLEIO_ISOLATED", "1");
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
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.classList.remove("platform-macos");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollTo", scroll);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});
afterAll(clearMocks);

it.each(["ChatGPT", "Claude"])(
  "uses the approved Welcome, retry and %s screens to focus the real composer",
  async (name) => {
    const state = profile(sessionStorage, localStorage, false);
    const boot = () => {
      sim = simulation(state, catalogue, (event) => emit("agent-event", event), immediate);
      return mount();
    };
    const welcome = boot();
    state.control("Digit2", restart);
    await click("Get started on this Mac");
    await click("Try again");
    await waitFor(() => expect(restart).toHaveBeenCalledOnce());
    expect(shouldOpenSetup(localStorage, false)).toBe(true);
    welcome.unmount();
    boot();
    state.control("Digit6", restart);
    await click(`Continue with ${name}`);
    await click("Try again");
    if (name === "Claude") {
      const field = await screen.findByPlaceholderText("Paste the code");
      fireEvent.change(field, { target: { value: "demo" } });
      await click("Submit");
    }
    const composer = await screen.findByPlaceholderText("Tell Kleio what you want");
    await waitFor(() => expect(document.activeElement).toBe(composer));
    expect(shouldOpenSetup(localStorage, false)).toBe(false);
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).toBe(
      name === "Claude" ? "anthropic" : "openai",
    );
    cleanup();
    localStorage.clear();
    const resumed = profile(sessionStorage, localStorage, true);
    sim = simulation(resumed, catalogue, vi.fn(), immediate);
    mount();
    expect(await screen.findByRole("button", { name: "Chat" })).toBeTruthy();
    expect(screen.queryByText("Choose your AI")).toBeNull();
  },
);

it("keeps fresh, reload and resume distinct, including interrupted installation and connection", async () => {
  const state = profile(localStorage, sessionStorage, false);
  expect(state.stage()).toBe("welcome");
  const request = simulation(state, catalogue, vi.fn(), immediate);
  state.control("Digit2", restart);
  await expect(request("kleio_host_install", { run: 1 })).rejects.toMatchObject({ kind: "failed" });
  sessionStorage.clear();
  const fresh = profile(localStorage, sessionStorage, false);
  expect(fresh.stage()).toBe("welcome");
  fresh.control("KeyR", restart);
  expect(fresh.stage()).toBe("install");
  await request("kleio_host_install", { run: 2 });
  state.control("Digit4", restart);
  await expect(request("kleio_this_mac_pair", { run: 2 })).rejects.toMatchObject({
    kind: "failed",
  });
  sessionStorage.clear();
  const resumed = profile(localStorage, sessionStorage, true);
  const retry = simulation(resumed, catalogue, vi.fn(), immediate);
  expect(await retry("kleio_remote_status")).toMatchObject({
    active: null,
    setupRecovery: "connect",
  });
  await retry("kleio_this_mac_pair", { run: 3 });
  expect(profile(localStorage, sessionStorage, false).stage()).toBe("paired");
  resumed.control("KeyW", restart);
  expect(resumed.stage()).toBe("welcome");
  expect(restart).toHaveBeenCalledTimes(2);
});

it("cancels only the named setup or sign-in, with no stale success or native fallback", async () => {
  const state = profile(localStorage, sessionStorage, false);
  const request = simulation(state, catalogue, vi.fn(), immediate);
  const start = request("kleio_host_install", { run: 1 });
  await request("kleio_host_install_cancel", { run: 1 });
  await expect(start).rejects.toMatchObject({ kind: "cancelled" });
  await request("kleio_this_mac_abandon");
  expect(state.stage()).toBe("welcome");
  const steps: string[] = [];
  await request("kleio_host_install", { run: 2, onStep: { onmessage: (s) => steps.push(s) } });
  expect(steps).toEqual(["copying", "starting", "checking"]);
  state.control("Digit3", restart);
  await expect(request("kleio_this_mac_pair", { run: 2 })).rejects.toMatchObject({
    kind: "cancelled",
  });
  await request("kleio_this_mac_pair", { run: 3 });
  const events = vi.fn();
  const signIn = simulation(state, catalogue, events, immediate);
  const login = { provider: "openai" };
  const first = signIn("agent_auth_oauth_start", login);
  await signIn("agent_auth_oauth_cancel", login);
  await first;
  expect(events).not.toHaveBeenCalled();
  state.control("Digit5", restart);
  await signIn("agent_auth_oauth_start", login);
  expect(events).toHaveBeenCalledWith({
    type: "auth_error",
    data: { ...login, reason: "cancelled" },
  });
  await signIn("agent_auth_oauth_start", login);
  expect(events).toHaveBeenLastCalledWith({ type: "auth_done", data: login });
  for (const command of [
    "agent_prompt",
    "open_url",
    "app_auth_apikey",
    "kleio_link_pair",
    "kleio_host_update",
  ]) {
    await expect(signIn(command)).rejects.toThrow("Unavailable");
  }
});

function bootStudio(resume = false) {
  const state = profile(sessionStorage, localStorage, resume);
  sim = simulation(state, catalogue, (event) => emit("agent-event", event), immediate);
  mount();
  return state;
}

const connect = () => click("Connect to another Mac");
const change = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
async function paste(value = ticket) {
  await change("Paste pairing text", value);
  await click("Use pairing text");
}
async function requestApproval() {
  await paste();
  expect(await screen.findByText(pairCode)).toBeTruthy();
  await click("Request connection");
  expect(await screen.findByText("582 319")).toBeTruthy();
  expect(screen.getByText(/Approve on Studio Mac/)).toBeTruthy();
}
async function restartStudio() {
  expect(await screen.findByRole("button", { name: "Restart now" })).toBeTruthy();
  expect(await sim("kleio_remote_status")).toMatchObject({
    active: null,
    paired: { host: "Studio Mac" },
    thisMacHost: null,
  });
  expect(screen.queryByText("Choose your AI")).toBeNull();
  expect(restart).not.toHaveBeenCalled();
  await click("Restart now");
  expect(restart).toHaveBeenCalledOnce();
  cleanup();
  bootStudio();
  expect(await sim("kleio_remote_status")).toMatchObject({
    active: { host: "Studio Mac" },
    paired: { host: "Studio Mac" },
    thisMacHost: null,
  });
}

it("opens the paste route without reading the clipboard, requires verification and approval, then names Studio Mac through restart and resume", async () => {
  const readText = vi.fn();
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { value: { readText }, configurable: true });
  try {
    const state = bootStudio();
    await connect();
    const text = await screen.findByLabelText("Paste pairing text");
    expect((text as HTMLTextAreaElement).value).toBe("");
    expect(readText).not.toHaveBeenCalled();
    await click("Use an address and code instead");
    expect(await screen.findByLabelText("Host URL")).toBeTruthy();
    await click("Back");
    await paste(ticket.replace(pairCode, "BAD-123"));
    expect((await screen.findByRole("alert")).textContent).toContain("recognised");
    expect(screen.queryByText("Request connection")).toBeNull();
    await paste();
    expect(await screen.findByText(pairCode)).toBeTruthy();
    expect(screen.queryByText("582 319")).toBeNull();
    expect(state.control("KeyA", restart)).toBe(false);
    expect(sessionStorage.length).toBe(0);
    await click("Back");
    await requestApproval();
    expect(screen.queryByText(pairCode)).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(await sim("kleio_remote_status")).toMatchObject({ active: null, paired: null });
    await act(async () => {
      state.control("KeyA", restart);
    });
    await screen.findByRole("button", { name: "Restart now" });
    expect(await sim("kleio_link_status")).toMatchObject({ paired: true, active: false });
    await restartStudio();
    expect(await sim("kleio_link_status")).toMatchObject({
      paired: true,
      active: true,
      host: "Studio Mac",
    });
    expect(await screen.findByText("Connected to Studio Mac")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use a model on Studio Mac" })).toBeTruthy();
    expect(
      screen.getByText("Brain can save memories on Studio Mac and share them with your AI."),
    ).toBeTruthy();
    await click("Continue with ChatGPT");
    const composer = await screen.findByPlaceholderText("Tell Kleio what you want");
    await waitFor(() => expect(document.activeElement).toBe(composer));
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).toBe("link:openai");
    cleanup();
    localStorage.clear();
    bootStudio(true);
    expect(await screen.findByRole("button", { name: "Chat" })).toBeTruthy();
    expect(await sim("kleio_remote_status")).toMatchObject({ active: { host: "Studio Mac" } });
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it.each([
  ["KeyD", "declined"],
  ["KeyE", "expired"],
  ["KeyI", "recognised"],
  ["KeyU", "no longer available"],
])("handles %s without saving and retries on the paste screen", async (key, message) => {
  const state = bootStudio();
  await connect();
  await requestApproval();
  await act(async () => {
    state.control(key, restart);
  });
  expect((await screen.findByRole("alert")).textContent).toContain(message);
  expect(screen.queryByText("582 319")).toBeNull();
  await click("Try again");
  expect(((await screen.findByLabelText("Paste pairing text")) as HTMLTextAreaElement).value).toBe(
    "",
  );
  expect(sessionStorage.length).toBe(0);
  expect(await sim("kleio_remote_status")).toMatchObject({ active: null, paired: null });
  await requestApproval();
  await click("Cancel");
  expect(await screen.findByLabelText("Paste pairing text")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(state.control("KeyA", restart)).toBe(false);
  expect(sessionStorage.length).toBe(0);
  expect(restart).not.toHaveBeenCalled();
});

it.each([false, true])(
  "validates manual credentials in place and preserves the manual restart route (Link unavailable: %s)",
  async (unavailable) => {
    const state = bootStudio();
    if (unavailable) state.control("KeyL", restart);
    await connect();
    if (!unavailable) await click("Use an address and code instead");
    await screen.findByLabelText("Host URL");
    expect(screen.queryByLabelText("Paste pairing text")).toBeNull();
    await click("Back");
    if (unavailable) {
      expect(await screen.findByRole("button", { name: "Get started on this Mac" })).toBeTruthy();
      await connect();
    } else await click("Use an address and code instead");
    await change("Host URL", "https://other.invalid");
    await change("Pair code", pairCode);
    await click("Pair");
    expect((await screen.findByRole("alert")).textContent).toContain("recognised");
    await change("Host URL", studioUrl);
    await change("Pair code", "BAD-123");
    await click("Pair");
    expect((await screen.findByRole("alert")).textContent).toContain("recognised");
    expect(sessionStorage.length).toBe(0);
    expect(await sim("kleio_remote_status")).toMatchObject({ paired: null });
    await change("Pair code", pairCode);
    await click("Pair");
    await restartStudio();
    expect(await screen.findByText("Connected to Studio Mac")).toBeTruthy();
    expect(await sim("kleio_link_status")).toMatchObject({ paired: false, active: false });
    cleanup();
    localStorage.clear();
    bootStudio(true);
    expect(await screen.findByText("Connected to Studio Mac")).toBeTruthy();
  },
);

it("uses the existing handoff to a configured model only after approval and restart", async () => {
  const state = bootStudio();
  state.control("KeyM", restart);
  await connect();
  await requestApproval();
  expect(sessionStorage.length).toBe(0);
  await act(async () => {
    state.control("KeyA", restart);
  });
  await restartStudio();
  expect(await screen.findByPlaceholderText("Tell Kleio what you want")).toBeTruthy();
  expect(screen.queryByText("Choose your AI")).toBeNull();
  expect(await sim("agent_state")).toMatchObject({ provider: "openai", mode: "chat" });
});

it("refuses unchecked, non-demo and replayed requests and cannot approve an interrupted attempt", async () => {
  const state = profile(sessionStorage, localStorage, false);
  const phases: unknown[] = [];
  const args = { ticket, onStage: { onmessage: (s: unknown) => phases.push(s) } };
  const request = simulation(state, catalogue, vi.fn(), immediate);
  await expect(request("kleio_link_pair", args)).rejects.toThrow("Unavailable");
  await expect(
    request("kleio_link_check_ticket", {
      ticket: JSON.stringify({ ...JSON.parse(ticket), extra: true }),
    }),
  ).rejects.toThrow("Invalid");
  await request("kleio_link_check_ticket", args);
  const first = request("kleio_link_pair", args);
  await request("kleio_link_pair_cancel");
  await expect(first).rejects.toThrow("cancelled");
  expect(phases).toEqual(["relay"]);
  expect(state.control("KeyA", restart)).toBe(false);
  await expect(request("kleio_link_pair", args)).rejects.toThrow("Unavailable");
  expect(sessionStorage.length).toBe(0);
});

async function enterConnection(key: string) {
  const state = profile(sessionStorage, localStorage, false);
  state.control(key, restart);
  restart.mockClear();
  const boot = () => {
    const current = profile(sessionStorage, localStorage, false);
    sim = simulation(current, catalogue, vi.fn(), immediate);
    mount();
    return current;
  };
  let current = boot();
  if (key !== "KeyS") {
    await click("Get started on this Mac");
    await waitFor(() => expect(restart).toHaveBeenCalledOnce());
    cleanup();
    current = boot();
  }
  await click("Go to Home");
  await click("Settings");
  fireEvent.click(await screen.findByRole("tab", { name: "Devices" }));
  await screen.findByRole("button", { name: "Pair a device" });
  expect(await sim("agent_models")).toEqual({ models: [] });
  return (code: string) => current.control(code, restart);
}

it.each(["Digit7", "Digit8"])(
  "opens Home without a provider and administers a fresh %s without exposing an internal admin",
  async (key) => {
    await enterConnection(key);
    expect(await screen.findByText("Keep Kleio available on your other devices")).toBeTruthy();
    fireEvent.click(screen.getByText("Keep Kleio available on your other devices"));
    expect(screen.getByText(/paired iPhone.*display can sleep.*more energy/)).toBeTruthy();
    expect(await screen.findByText(/Prevent automatic sleeping/)).toBeTruthy();
    const before = await sim("kleio_remote_status");
    await click("Forget this connection…");
    expect(screen.getByText(/another admin or the host owner.*pair again/)).toBeTruthy();
    expect(screen.getByText(/host keeps running.*other pairings stay in place/)).toBeTruthy();
    await click("Keep");
    expect(await sim("kleio_remote_status")).toEqual(before);
    expect(restart).toHaveBeenCalledOnce();
    await click("Show other devices");
    expect(await screen.findByText("No other devices paired.")).toBeTruthy();
    expect(screen.queryByText("Mayas-Mac-mini.local admin")).toBeNull();
    expect(screen.getByText("This Mac (host)")).toBeTruthy();
    expect(await sim("kleio_recent_pairings")).toEqual([]);
    await click("Pair a device");
    await click("Show pairing code");
    expect(await screen.findByLabelText("Pairing QR code for pair code D3V-001")).toBeTruthy();
    await click("Done");
  },
);

it("shows one actionable authentication failure when switching between the QR and the list", async () => {
  await enterConnection("KeyN");
  const problem = /Authentication is unavailable.*use another admin device/;
  await click("Pair a device");
  await click("Show pairing code");
  expect(await screen.findByText(problem)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Copy pairing text" })).toBeNull();
  await click("Show other devices");
  expect(screen.getAllByText(problem)).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  await click("Show pairing code");
  expect(screen.getAllByText(problem)).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Show other devices" })).toBeTruthy();
  expect(screen.queryByText("No other devices paired.")).toBeNull();
});

it("clears a failed owner check after a successful retry from the other action", async () => {
  const press = await enterConnection("Digit8");
  press("KeyJ");
  await click("Pair a device");
  await click("Show pairing code");
  expect(await screen.findByText(/Authentication failed/)).toBeTruthy();
  await click("Show other devices");
  expect(await screen.findByText("No other devices paired.")).toBeTruthy();
  expect(screen.queryByText(/Authentication failed/)).toBeNull();
});

it("keeps a standard device out of administration in the real Connection screen", async () => {
  await enterConnection("KeyS");
  await click("Pair a device");
  expect(await screen.findByText(/Only an admin device can pair another/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Show pairing code" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Show other devices" })).toBeNull();
});

it("draws the demo QR, isolates Copy, compares a contested request, registers a standard phone and announces it on refocus", async () => {
  const { isolateClipboard } = await import("./clipboard");
  const real = { readText: vi.fn(), writeText: vi.fn() };
  const fake = Object.create({ clipboard: real });
  isolateClipboard(fake);
  vi.stubGlobal(
    "navigator",
    Object.assign(fake, { onLine: true, userAgent: "Macintosh", platform: "MacIntel" }),
  );
  const press = await enterConnection("Digit9");
  expect(screen.queryByText("Keep Kleio available on your other devices")).toBeNull();
  await click("Show other devices");
  await click("Pair a device");
  await click("Show pairing code");
  expect(await screen.findByLabelText("Pairing QR code for pair code D3V-001")).toBeTruthy();
  await click("Copy pairing text");
  await screen.findByText("Copied");
  expect(real.writeText).not.toHaveBeenCalled();
  expect(real.readText).not.toHaveBeenCalled();
  expect(await navigator.clipboard.readText()).toBe("");
  press("KeyP");
  press("KeyK");
  expect(await screen.findByText("3F9 AC2", {}, { timeout: 3000 })).toBeTruthy();
  expect(screen.getByText("Another device also tried this code.")).toBeTruthy();
  await click("Allow");
  const row = await screen.findByRole("button", { name: /Maya’s iPhone/ }, { timeout: 4000 });
  expect(row.textContent).not.toContain("Admin");
  expect(row.textContent).toContain("New");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
  try {
    fireEvent.focus(window);
    const notice = await screen.findByRole("region", { name: "New device paired" });
    expect(notice.textContent).toContain("Maya’s iPhone");
    expect(screen.getByRole("button", { name: "Got it" })).toBeTruthy();
  } finally {
    clock.mockRestore();
  }
  expect(row.textContent).toContain("Online");
  expect(screen.queryByRole("region", { name: "Pair a device" })).toBeNull();
  fireEvent.click(row);
  expect(screen.getByText(/Device ID: guest-1.*Paired.*Last active/)).toBeTruthy();
  await click("Revoke this device: Maya’s iPhone");
  expect(screen.getByText(/Revoke Maya’s iPhone.*won’t erase copies.*pair again/)).toBeTruthy();
  await click("Revoke");
  await waitFor(() => expect(screen.queryByRole("button", { name: /Maya’s iPhone/ })).toBeNull());
  expect(screen.queryByRole("region", { name: "New device paired" })).toBeNull();
}, 12000);

it("withdraws an unapproved offer on close and preserves it with a warning if Done fails", async () => {
  const press = await enterConnection("KeyB");
  await click("Keep Kleio available on your other devices");
  expect(await screen.findByText(/works while this Mac is open and awake/)).toBeTruthy();
  await click("Pair a device");
  await click("Show pairing code");
  await screen.findByText("D3V-001");
  press("KeyP");
  await click("Pair a device");
  await waitFor(async () => expect(await sim("kleio_pair_state")).toMatchObject({ active: false }));
  await click("Pair a device");
  await click("Show pairing code");
  await screen.findByText("D3V-002");
  press("KeyF");
  await click("Done");
  const warning = /Couldn't cancel the invitation\. The code may still work until it expires/;
  expect(await screen.findByText(warning, { selector: ".toast-msg" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toMatch(warning);
  expect(await sim("kleio_pair_state")).toMatchObject({ active: true, redeemed: false });
});

it("uses the existing Devices pane to mint an admin offer and withdraws it before explicit lock", async () => {
  await enterConnection("Digit7");
  fireEvent.keyDown(window, { key: "K", code: "KeyK", shiftKey: true, metaKey: true });
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(await within(dialog).findByRole("tab", { name: "Devices" }));
  await screen.findByText(/Admin unlocked until/);
  await click("Pair another device");
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Grant admin access to the next device I pair" }),
  );
  await click("Show pairing code");
  await screen.findByText("D3V-001");
  expect(await sim("kleio_pair_state")).toMatchObject({ active: true, admin: true });
  await click("Lock");
  await screen.findByRole("button", { name: "Load" });
  expect(await sim("kleio_admin_state")).toMatchObject({ unlocked: false });
  expect(await sim("kleio_pair_state")).toMatchObject({ active: false });
});

it("retains a committed setup across Back and reuses a connected Mac", async () => {
  const state = profile(localStorage, sessionStorage, false);
  const request = simulation(state, catalogue, vi.fn(), immediate);
  await request("kleio_host_install", { run: 1 });
  expect(await request("kleio_this_mac_abandon")).toBe(false);
  expect(state.stage()).toBe("connect");
  const saved = await request("kleio_this_mac_pair", { run: 2 });
  const reloaded = simulation(state, catalogue, vi.fn(), immediate);
  expect(await reloaded("kleio_this_mac_pair", { run: 3 })).toMatchObject({
    deviceId: (saved as { deviceId: string }).deviceId,
  });
});

it("reviews a new admin, keeps the notice on cancelled revoke, and clears it on retry before closing Review devices", async () => {
  const press = await enterConnection("Digit7");
  fireEvent.keyDown(window, { key: "K", code: "KeyK", shiftKey: true, metaKey: true });
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(await within(dialog).findByRole("tab", { name: "Devices" }));
  await screen.findByText(/Admin unlocked until/);
  await click("Pair another device");
  await click("Show pairing code");
  await screen.findByText("D3V-001");
  press("KeyP");
  await screen.findByText("3F9 AC2", {}, { timeout: 3000 });
  await click("Deny");
  fireEvent.click(
    await screen.findByRole("checkbox", { name: "Grant admin access to the next device I pair" }),
  );
  await click("Show pairing code");
  await screen.findByText("D3V-002");
  press("KeyP");
  await screen.findByText("3F9 AC2", {}, { timeout: 3000 });
  expect(
    screen.getByRole("group", { name: "Maya’s iPhone wants to pair as an admin." }).textContent,
  ).toMatch(/Admin access.*grant admin access/);
  expect(screen.queryByText("Scan QR code")).toBeNull();
  await click("Allow as admin");
  const list = screen.getByRole("list", { name: "Paired devices" });
  await waitFor(() => expect(list.textContent).toContain("Maya’s iPhone"), { timeout: 4000 });
  expect(list.textContent).toContain("Online");
  expect(list.textContent).toContain("New");
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
  try {
    fireEvent.focus(window);
    await click("Review devices");
    await click("Revoke this device: Maya’s iPhone");
    expect(
      screen.getByText(/Revoke Maya’s iPhone.*admin controls.*won’t erase copies/),
    ).toBeTruthy();
    press("KeyL");
    press("KeyC");
    await click("Revoke");
    await waitFor(() => expect(document.querySelector(".modal-error")).toBeTruthy());
    expect(document.querySelector(".pairing-notice")?.textContent).toContain("Maya’s iPhone");
    expect(screen.queryByText("Maya’s iPhone revoked.")).toBeNull();
    await click("Revoke");
    await screen.findByText("Maya’s iPhone revoked.");
    expect(document.querySelector(".pairing-notice")).toBeNull();
  } finally {
    clock.mockRestore();
  }
}, 18000);
