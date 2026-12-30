// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { authStatusWithError, getLocalModels, getSettings, listGoals } from "../agent";
import { toast } from "../toast";
import { diagnoseLink, diagnosisText, type Diagnosis } from "./connectionDiagnosis";
import { KleioHome } from "./KleioHome";
import { setVoiceReady } from "./VoiceMode";
import { shortHost } from "./host-name";
import type * as KleioApi from "./kleioApi";
import { listBlobs, listProjects } from "./kleioApi";
import type * as VoiceCall from "./voiceCall";
import { startCall } from "./voiceCall";
import { markWelcomed, WELCOMES_KEY } from "./welcomeSeen";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "0.73.2") }));
vi.mock("./refined/HomeSmoke", () => ({
  default: ({ paused }: { paused?: boolean }) => (
    <div data-testid="smoke" data-paused={String(Boolean(paused))} />
  ),
}));
const voice = vi.hoisted(() => ({ open: false }));
vi.mock("./voiceCall", async (importOriginal) => ({
  ...(await importOriginal<typeof VoiceCall>()),
  useCallOpen: () => voice.open,
  startCall: vi.fn(async () => undefined),
}));
vi.mock("./kleioApi", async (original) => ({
  ...(await original<typeof KleioApi>()),
  listBlobs: vi.fn(async () => []),
  listGroups: async () => [],
  listProjects: vi.fn(async () => ({ projects: [] })),
}));
vi.mock("../toast", () => ({ toast: vi.fn() }));
vi.mock("./assets/kleio-mark.png", () => ({ default: "kleio-mark.png" }));
vi.mock("./useKleioRemote", () => ({
  useKleioRemote: () => ({
    status: {
      active: {
        base: "https://mac-mini-1.x.ts.net:8443",
        host: "mac-mini-1.x.ts.net",
        deviceId: "d1",
        label: "Laptop",
        admin: true,
      },
      paired: null,
    },
    refresh: vi.fn(),
  }),
}));
// Whether the Mac mini answers right now (HostReachProvider, mounted in main.tsx),
// and over Kleio's link, why not.
const reach = vi.hoisted(() => ({
  value: "connected" as "checking" | "connected" | "disconnected",
  words: null as Diagnosis | null,
}));
vi.mock("./hostReach", () => ({
  useHostReach: () => reach.value,
  useHostReachWords: () => reach.words,
}));

vi.mock("../agent", () => ({
  waitForReady: vi.fn(async () => undefined),
  listGoals: vi.fn(async () => []),
  getSettings: vi.fn(),
  authStatusWithError: vi.fn(),
  getLocalModels: vi.fn(),
}));

const TOOL_MODEL = {
  id: "local/tinfoil/kimi-k3",
  rawId: "kimi-k3",
  contextWindow: 128_000,
  contextWindowKnown: true,
  supportsTools: true,
  supportsImages: false,
  supportsThinking: false,
};

function renderHome() {
  const props = {
    onChat: vi.fn(),
    onCode: vi.fn(),
    onMotion: vi.fn(),
    onGoals: vi.fn(),
    onBlobs: vi.fn(),
    onSpecialist: vi.fn(),
    onSettings: vi.fn(),
  };
  render(<KleioHome {...props} />);
  return props;
}

beforeEach(() => {
  // The plates draw on canvases, which jsdom doesn't have.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.mocked(getSettings).mockResolvedValue({
    projectsRoot: "/Users/me/kleio-projects",
    configured: true,
  });
  vi.mocked(authStatusWithError).mockResolvedValue({
    providers: [{ provider: "openai", connected: true }],
    error: null,
  } as never);
  vi.mocked(getLocalModels).mockResolvedValue({ endpoints: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  voice.open = false;
  reach.value = "connected";
  reach.words = null;
  localStorage.removeItem(WELCOMES_KEY);
});

describe("KleioHome", () => {
  it("is Kleio's: the mark, none of Ken's links, and the credit moved to Settings", async () => {
    renderHome();
    expect(screen.getByRole("img", { name: "Kleio" })).toBeDefined();
    // The credit lives on Settings → About now (AboutPage), not under the buttons.
    expect(screen.queryByText(/Ken Kai/)).toBeNull();
    expect(screen.queryByText("Skool")).toBeNull();
    expect(screen.queryByText("YouTube")).toBeNull();
    expect(screen.queryByText(/piss me off/)).toBeNull();
    // The version is with the host, a press away.
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Connected to mac-mini-1" }));
    expect(await screen.findByText("Connected to mac-mini-1. This is Kleio 0.73.2.")).toBeDefined();
  });

  it("Chat opens the chat and Specialists opens the specialists; Apps is in Settings", async () => {
    const p = renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Specialists" }));
    expect(p.onChat).toHaveBeenCalledOnce();
    expect(p.onBlobs).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /Blobs/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Apps/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Agents/ })).toBeNull();
  });

  it("Motion opens the video studio", async () => {
    const p = renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    const motion = await screen.findByRole("button", { name: "Motion" });
    await waitFor(() => expect(motion.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(motion);
    expect(p.onMotion).toHaveBeenCalledOnce();
  });

  it("Motion asks for a projects folder first: its videos are saved there", async () => {
    vi.mocked(getSettings).mockResolvedValue({ projectsRoot: "", configured: false });
    const p = renderHome();
    const motion = screen.getByRole("button", { name: "Motion" });
    await waitFor(() => expect(motion.getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(motion);
    expect(p.onMotion).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Set a projects folder on your host first.", "warning");
    expect(p.onSettings).toHaveBeenCalledWith("general");
  });

  it("says what a plate is for while it is pointed at, and to a screen reader always", async () => {
    renderHome();
    await act(async () => {});
    const goals = screen.getByRole("button", { name: "Goals" });
    const hint = "Hand over something bigger than one session";
    expect(goals.getAttribute("aria-description")).toBe(hint);
    expect(screen.queryByText(hint)).toBeNull();
    fireEvent.pointerOver(goals, { pointerType: "touch" });
    expect(screen.queryByText(hint)).toBeNull();
    fireEvent.pointerOut(goals, { pointerType: "touch" });
    fireEvent.pointerOver(goals, { pointerType: "mouse" });
    expect(screen.getByText(hint)).toBeDefined();
    fireEvent.pointerOut(goals, { pointerType: "mouse" });
    expect(screen.queryByText(hint)).toBeNull();
  });

  it("says what Kleio is on the first day, and asks what's next once any section is known", async () => {
    renderHome();
    expect(screen.getByText(/^Talk to your work/)).toBeDefined();
    await act(async () => {});
    cleanup();
    markWelcomed("chat");
    renderHome();
    expect(screen.getByText("What are we doing today?")).toBeDefined();
    await act(async () => {});
  });

  it("on the iPhone, lists what needs you and opens the specialist whose run failed", async () => {
    vi.mocked(listBlobs).mockResolvedValue([
      {
        id: "ledger",
        name: "Ledger",
        color: "slate",
        running: false,
        schedules: [],
        lastRun: { outcome: "error", endedAt: "2026-12-20T17:00:00Z" },
      },
    ] as never);
    vi.mocked(listGoals).mockResolvedValue([
      { id: "g", name: "Flaky tests", status: "interrupted" },
      { id: "h", name: "Docs", status: "paused" },
    ] as never);
    document.documentElement.classList.add("platform-ios");
    try {
      const p = renderHome();
      fireEvent.click(await screen.findByRole("button", { name: "2 things need you" }));
      const sheet = screen.getByRole("dialog", { name: "Waiting for you" });
      expect(within(sheet).getByText("Flaky tests")).toBeDefined();
      expect(within(sheet).queryByText("Docs")).toBeNull();
      fireEvent.click(within(sheet).getByRole("button", { name: /Ledger/ }));
      expect(p.onSpecialist).toHaveBeenCalledWith("ledger");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      cleanup();
      vi.mocked(listBlobs).mockRejectedValue(new Error("offline"));
      vi.mocked(listGoals).mockRejectedValue(new Error("offline"));
      vi.mocked(listProjects).mockRejectedValue(new Error("offline"));
      renderHome();
      await act(async () => {});
      expect(screen.queryByText(/need(s)? you/)).toBeNull();
    } finally {
      document.documentElement.classList.remove("platform-ios");
      vi.mocked(listBlobs).mockResolvedValue([]);
      vi.mocked(listGoals).mockResolvedValue([]);
      vi.mocked(listProjects).mockResolvedValue({ projects: [] });
    }
  });

  it("opens Goals from its own button", async () => {
    const p = renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Goals" }));
    expect(p.onGoals).toHaveBeenCalledOnce();
  });

  it("makes every way in a plate, Voice agent (Talk to Kleio) among them, with the shortcuts in the hover tips", async () => {
    renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    // The host's answer (no voice here) can land late; set it until it holds.
    const talk = await waitFor(() => {
      act(() => setVoiceReady(true));
      return screen.getByRole("button", { name: "Voice agent" });
    });
    const specialists = screen.getByRole("button", { name: "Specialists" });
    // Three to a row (refined/home.css), read across.
    const plates = [...document.querySelectorAll(".home-actions > button")];
    expect(plates.map((b) => b.textContent)).toEqual([
      "Chat",
      "Code",
      "Motion",
      "Goals",
      "Specialists",
      "Voice agent",
    ]);
    for (const plate of plates) {
      expect(plate.classList.contains("kleio-plate")).toBe(true);
      expect(plate.querySelectorAll("canvas[aria-hidden='true']")).toHaveLength(3);
    }
    expect(document.querySelector(".home-quiet, .kleio-cloisonne, kbd")).toBeNull();
    expect(specialists.getAttribute("aria-keyshortcuts")).toBe("Meta+Shift+L");
    expect(specialists.getAttribute("title")).toBe("Specialists (⌘⇧L)");
    expect(talk.getAttribute("aria-keyshortcuts")).toBe("Meta+Shift+B");
    expect(talk.getAttribute("title")).toBe(
      "Talk to Kleio: ask what's happening, or plan something out (⌘⇧B)",
    );
    act(() => setVoiceReady(false));
  });

  it("calls it Voice agent without voice set up too, and says what it needs instead of briefing", async () => {
    markWelcomed("voice");
    const p = renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    // The host's answer (no voice) can land late; set it until it holds.
    const talk = await waitFor(() => {
      act(() => setVoiceReady(false));
      const plate = screen.getByRole("button", { name: "Voice agent" });
      expect(plate.getAttribute("aria-keyshortcuts")).toBeNull();
      return plate;
    });
    expect(screen.queryByRole("button", { name: "Brief me" })).toBeNull();
    expect(talk.getAttribute("title")).toBe(
      "Talk to Kleio out loud. Needs an OpenAI key on your host.",
    );

    fireEvent.click(talk);
    const box = await screen.findByRole("dialog", { name: "Voice agent needs an OpenAI key" });
    expect(box.textContent).toContain(
      "Kleio talks out loud with OpenAI's voice, so it needs an OpenAI key saved on your host. You add it in Settings, under Kleio.",
    );
    expect(screen.queryByText("Your briefing")).toBeNull();
    expect(startCall).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(p.onSettings).not.toHaveBeenCalled();

    fireEvent.click(talk);
    fireEvent.click(await screen.findByRole("button", { name: "Open Kleio settings" }));
    expect(p.onSettings).toHaveBeenCalledWith("kleio");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Your briefing")).toBeNull();
  });

  it("introduces voice before the first call, then starts it straight from the tap", async () => {
    renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    act(() => setVoiceReady(true));
    fireEvent.click(screen.getByRole("button", { name: "Voice agent" }));
    const welcome = await screen.findByRole("dialog", {
      name: "Voice agent Let’s talk it through",
    });
    expect((await screen.findByTestId("smoke")).dataset.paused).toBe("true");
    expect(startCall).not.toHaveBeenCalled();
    // Things to say, not buttons: there is nothing to fill in.
    expect(within(welcome).getByText("Catch me up on my website project").tagName).toBe("Q");
    act(() => setVoiceReady(true));
    fireEvent.click(within(welcome).getByRole("button", { name: "Start the call" }));
    await waitFor(() => expect(startCall).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("smoke").dataset.paused).toBe("false");
    act(() => setVoiceReady(false));
  });

  it("offers the key instead of a call when the first welcome finds none", async () => {
    const p = renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    act(() => setVoiceReady(false));
    fireEvent.click(screen.getByRole("button", { name: "Voice agent" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add an OpenAI key" }));
    expect(p.onSettings).toHaveBeenCalledWith("kleio");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(startCall).not.toHaveBeenCalled();
  });

  it("starts a call when voice is set up, with no window in the way", async () => {
    markWelcomed("voice");
    renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    const talk = await waitFor(() => {
      act(() => setVoiceReady(true));
      const plate = screen.getByRole("button", { name: "Voice agent" });
      expect(plate.getAttribute("aria-keyshortcuts")).toBe("Meta+Shift+B");
      return plate;
    });
    act(() => setVoiceReady(true));
    fireEvent.click(talk);
    await waitFor(() => expect(startCall).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Your briefing")).toBeNull();
    act(() => setVoiceReady(false));
  });

  it("sinks a plate that isn't ready and raises it once it is", async () => {
    vi.mocked(getSettings).mockResolvedValue({ projectsRoot: "", configured: false });
    renderHome();
    const code = screen.getByRole("button", { name: "Code" });
    await waitFor(() => expect(code.classList.contains("is-dimmed")).toBe(true));
    expect(code.getAttribute("aria-disabled")).toBe("true");
    const goals = screen.getByRole("button", { name: "Goals" });
    expect(goals.classList.contains("is-dimmed")).toBe(false);
    expect(goals.getAttribute("aria-disabled")).toBeNull();
  });

  it("draws the iPhone's Home in the desktop's plates: the same six, Voice agent last", async () => {
    document.documentElement.classList.add("platform-ios");
    try {
      renderHome();
      await waitFor(() => expect(getSettings).toHaveBeenCalled());
      const talk = await waitFor(() => {
        act(() => setVoiceReady(true));
        return screen.getByRole("button", { name: "Voice agent" });
      });
      const plates = [...document.querySelectorAll(".home-actions > button")];
      expect(plates.map((b) => b.textContent)).toEqual([
        "Chat",
        "Code",
        "Motion",
        "Goals",
        "Specialists",
        "Voice agent",
      ]);
      for (const plate of plates) {
        expect(plate.classList.contains("kleio-plate")).toBe(true);
        expect(plate.querySelectorAll("canvas[aria-hidden='true']")).toHaveLength(3);
      }
      expect(talk.classList.contains("home-voice")).toBe(true);
      expect(talk.getAttribute("aria-keyshortcuts")).toBe("Meta+Shift+B");
      expect(document.querySelector(".home-quiet, .kleio-cloisonne")).toBeNull();
      act(() => setVoiceReady(false));
    } finally {
      document.documentElement.classList.remove("platform-ios");
    }
  });

  it("holds its smoke still while the voice screen covers it, so a call draws one set", async () => {
    renderHome();
    expect((await screen.findByTestId("smoke")).dataset.paused).toBe("false");
    cleanup();
    voice.open = true;
    renderHome();
    expect((await screen.findByTestId("smoke")).dataset.paused).toBe("true");
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
  });

  it("names the Mac mini quietly, says the rest when pressed, and leads to Devices", async () => {
    const p = renderHome();
    const pill = screen.getByRole("button", { name: "Connected to mac-mini-1" });
    expect(pill.textContent).toBe("mac-mini-1");
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Devices" })).toBeNull();
    fireEvent.click(pill);
    expect(pill.getAttribute("aria-expanded")).toBe("true");
    expect(pill.textContent).toContain("Connected to mac-mini-1.");
    expect(p.onSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Devices" }));
    expect(p.onSettings).toHaveBeenCalledWith("connection");
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
  });

  it("says Disconnected when the Mac mini stops answering, not a Connected left over from launch", async () => {
    reach.value = "disconnected";
    const p = renderHome();
    expect(screen.queryByRole("button", { name: /Connected to/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Disconnected from mac-mini-1/ }));
    expect(p.onSettings).toHaveBeenCalledWith("connection");
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
  });

  it("over Kleio's link, says why it can't reach the host, with the rest on hover", async () => {
    reach.value = "disconnected";
    reach.words = {
      tone: "bad",
      badge: "Asleep or offline",
      headline: "mac-mini-1 is asleep or offline",
      detail: "Last reached 3 min ago.",
      checks: [],
      fix: [],
    };
    const p = renderHome();
    const pill = screen.getByRole("button", { name: "mac-mini-1 is asleep or offline" });
    expect(pill.getAttribute("title")).toBe(
      "mac-mini-1 is asleep or offline. Last reached 3 min ago.",
    );
    expect(pill.className).toContain("is-down");
    fireEvent.click(pill);
    expect(p.onSettings).toHaveBeenCalledWith("connection");
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
  });

  it("a laptop host that's asleep: the same words as everywhere, the rest on hover", async () => {
    const NOW = Date.parse("2026-11-12T12:00:00Z");
    const asleep = diagnoseLink(
      {
        link: {
          paired: true,
          active: true,
          running: true,
          error: null,
          host: "mac-mini-1.x.ts.net",
          hostKey: "ab".repeat(32),
          relay: "https://euc1-1.relay.n0.iroh.link./",
          relayN0: true,
          refused: null,
          refusal: null,
          connected: false,
          dialling: false,
          unreached: { kind: "host-silent", relays: [] },
          lastReachedMs: NOW - 3 * 60_000,
          path: null,
          pathAddr: null,
          pathN0: false,
          rateLimited: false,
          rttMs: null,
          connectedSinceMs: null,
          redials: 0,
          lastResumeMs: null,
          events: [],
          debugBuild: false,
        },
        health: { state: "error", kleioDown: false },
        host: { os: "darwin", laptop: true, alwaysOn: { state: "laptop", reasons: [] } },
        hostLabel: "mac-mini-1",
        device: "iPhone",
        online: true,
      },
      NOW,
    );
    reach.value = "disconnected";
    reach.words = asleep;
    renderHome();
    const pill = screen.getByRole("button", { name: "Kleio lives on mac-mini-1, which is asleep" });
    expect(pill.getAttribute("title")).toBe(
      "Kleio lives on mac-mini-1, which is asleep. Open it and Kleio reconnects by itself. Last reached 3 min ago.",
    );
    expect(pill.getAttribute("title")).toBe(diagnosisText(asleep));
    expect(pill.className).toContain("is-down");
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
  });

  it("over Kleio's link, says so while it reconnects", async () => {
    reach.value = "checking";
    reach.words = {
      tone: "warn",
      badge: "Reconnecting",
      headline: "Reconnecting to mac-mini-1…",
      detail: "Kleio is looking for it through its relays.",
      checks: [],
      fix: [],
    };
    renderHome();
    const pill = screen.getByRole("button", { name: "Reconnecting to mac-mini-1…" });
    expect(pill.className).toContain("is-checking");
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
  });

  it("Code goes to the projects when the Mac mini is set up", async () => {
    const p = renderHome();
    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: /Code/ }));
      expect(p.onCode).toHaveBeenCalled();
    });
  });

  it("counts a running private model (Tinfoil) as ready, with no provider signed in", async () => {
    vi.mocked(authStatusWithError).mockResolvedValue({
      providers: [{ provider: "openai", connected: false }],
      error: null,
    } as never);
    vi.mocked(getLocalModels).mockResolvedValue({
      endpoints: [
        {
          id: "tinfoil",
          label: "Tinfoil",
          baseUrl: "http://127.0.0.1:3301/v1",
          kind: "custom",
          custom: true,
          reachable: true,
          models: [TOOL_MODEL],
        },
      ],
    });
    const p = renderHome();
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: /Code/ }));
      expect(p.onCode).toHaveBeenCalled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(p.onChat).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
  });

  it("with no model because a key was refused, Chat says whose and where to fix it", async () => {
    vi.mocked(authStatusWithError).mockResolvedValue({
      providers: [
        { value: "openai", label: "OpenAI", connected: false },
        {
          value: "glm",
          label: "Z.AI (GLM)",
          apiKeyLabel: "Z.AI",
          connected: false,
          keyState: "refused",
        },
      ],
      error: null,
    } as never);
    const p = renderHome();
    const code = screen.getByRole("button", { name: /Code/ });
    await waitFor(() => expect(code.getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(p.onChat).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Z.AI refused your key. Fix it in AI Providers.", "warning");
    expect(p.onSettings.mock.calls).toEqual([["providers"]]);
  });

  it("with only an old Claude sign-in, Chat says Claude needs a key and where to add it", async () => {
    vi.mocked(authStatusWithError).mockResolvedValue({
      providers: [
        { value: "anthropic", label: "Anthropic", connected: false, signInRetired: true },
        { value: "openai", label: "OpenAI", connected: false },
      ],
      error: null,
    } as never);
    const p = renderHome();
    const code = screen.getByRole("button", { name: /Code/ });
    await waitFor(() => expect(code.getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(p.onChat).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      "Claude needs an Anthropic API key. Fix it in AI Providers.",
      "warning",
    );
    expect(p.onSettings.mock.calls).toEqual([["providers"]]);
  });

  it("only offers chat setup when nothing is configured", async () => {
    vi.mocked(authStatusWithError).mockResolvedValue({ providers: [], error: null });
    const p = renderHome();
    const chat = await screen.findByRole("button", { name: "Set up chat" });
    for (const name of ["Code", "Motion", "Goals", "Specialists", "Voice agent"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveProperty("disabled", true);
      fireEvent.click(button);
    }
    fireEvent.click(chat);
    for (const fn of [p.onCode, p.onMotion, p.onGoals, p.onBlobs, p.onChat])
      expect(fn).not.toHaveBeenCalled();
    expect(p.onSettings.mock.calls).toEqual([["setup"]]);
  });
  it("keeps existing goals reachable after losing a model", async () => {
    vi.mocked(authStatusWithError).mockResolvedValue({ providers: [], error: null });
    vi.mocked(listGoals).mockResolvedValueOnce([{ id: "saved" }] as never);
    const p = renderHome();
    await screen.findByRole("button", { name: "Set up chat" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Goals" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Goals" }));
    expect(p.onGoals).toHaveBeenCalledOnce();
  });

  // The Mac mini restarting forgets the phone's session; until it is replaced,
  // the sign-in list can't be read. That is "unknown", not "no model": the
  // phone must not send someone who is signed in to AI Providers.
  it("keeps Chat and Code open when the Mac mini can't say who is signed in", async () => {
    vi.mocked(authStatusWithError).mockResolvedValue({
      providers: [],
      error: "unknown session",
    });
    const p = renderHome();
    await waitFor(() => expect(authStatusWithError).toHaveBeenCalled());
    await waitFor(() => expect(getLocalModels).toHaveBeenCalled());
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: /Code/ }));
      expect(p.onCode).toHaveBeenCalled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(p.onChat).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
    expect(p.onSettings).not.toHaveBeenCalled();
  });

  it("Code without a projects folder points to General", async () => {
    vi.mocked(getSettings).mockResolvedValue({ projectsRoot: "", configured: false });
    const p = renderHome();
    const code = screen.getByRole("button", { name: /Code/ });
    await waitFor(() => expect(code.getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(code);
    expect(p.onCode).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Set a projects folder on your host first.", "warning");
    expect(p.onSettings).toHaveBeenCalledWith("general");
  });

  it("shortens the tailnet host", () => {
    expect(shortHost("mac-mini-1.taila6c237.ts.net")).toBe("mac-mini-1");
    expect(shortHost("mini")).toBe("mini");
    // An address keeps every part: "100" alone would name nothing.
    expect(shortHost("100.101.102.103")).toBe("100.101.102.103");
    expect(shortHost("fd7a:115c::1")).toBe("fd7a:115c::1");
  });
});

it("keeps Chat available on a returning Mac with no model or previous chats", async () => {
  document.documentElement.classList.add("platform-macos");
  try {
    vi.mocked(authStatusWithError).mockResolvedValue({ providers: [], error: null });
    const p = renderHome();
    const reconnect = await screen.findByRole("button", { name: "Connect AI to send messages" });
    expect(p.onSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(p.onChat).toHaveBeenCalledOnce();
    fireEvent.click(reconnect);
    expect(p.onSettings).toHaveBeenCalledWith("providers");
  } finally {
    document.documentElement.classList.remove("platform-macos");
  }
});
