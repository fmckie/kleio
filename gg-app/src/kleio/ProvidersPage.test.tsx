// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type {
  AuthMethod,
  AuthProvider,
  LocalEndpointRow,
  LocalModelsState,
  SidecarEvent,
} from "../agent";
import { SettingsHeaderProvider } from "../settings-header";
import { ProvidersPage } from "./ProvidersPage";
import { announceSessionRenewed } from "../session-renewal";

const listeners = vi.hoisted(() => new Set<(e: SidecarEvent) => void>());
const native = vi.hoisted(() => ({
  authStatusWithError: vi.fn(),
  getLocalModels: vi.fn(),
  scanLocalModels: vi.fn(async (): Promise<LocalModelsState> => ({ endpoints: [] })),
  hfPullStatus: vi.fn(async () => null),
  hfSearch: vi.fn(async () => []),
  hfPull: vi.fn(),
  authOAuthStart: vi.fn(async () => {}),
  authOAuthCancel: vi.fn(async () => {}),
  openUrl: vi.fn(async () => {}),
  authRecheckRefusedKey: vi.fn(async () => "accepted"),
  authRemoveRefusedKey: vi.fn(async () => {}),
}));

vi.mock("../agent", () => ({
  ...native,
  isHfPullEvent: () => false,
  subscribe: (fn: (e: SidecarEvent) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
}));
vi.mock("../toast", () => ({ toast: vi.fn() }));
vi.mock("./useKleioRemote", () => ({
  useKleioRemote: () => ({
    status: { active: { host: "mac-mini-1.tail0000.ts.net" } },
    refresh: async () => {},
  }),
}));
vi.mock("../provider-logos", () => ({ providerLogo: () => undefined }));

const CLOUD: { value: string; label: string; methods: AuthMethod[] }[] = [
  { value: "anthropic", label: "Anthropic", methods: ["apikey"] },
  { value: "xai", label: "xAI (Grok)", methods: ["oauth", "apikey"] },
  { value: "glm", label: "Z.AI (GLM)", methods: ["apikey"] },
];

/** The cloud providers, with `connected` signed in by the methods given. */
function providers(connected: Record<string, AuthMethod[]>): AuthProvider[] {
  return CLOUD.map((p) => {
    const got = connected[p.value] ?? [];
    return {
      ...p,
      description: "",
      connected: got.length > 0,
      connectedMethods: got,
      ...(got[0] ? { activeMethod: got[0] } : {}),
    };
  }) as AuthProvider[];
}

function status(connected: Record<string, AuthMethod[]> = {}): {
  providers: AuthProvider[];
  error: string | null;
} {
  return { providers: providers(connected), error: null };
}

function endpoint(over: Partial<LocalEndpointRow>): LocalEndpointRow {
  return {
    id: "e",
    label: "Endpoint",
    baseUrl: "http://127.0.0.1:1/v1",
    kind: "custom",
    custom: true,
    reachable: true,
    models: [],
    ...over,
  };
}

const TOOL_MODEL = {
  id: "local/x/m",
  rawId: "m",
  contextWindow: 128_000,
  contextWindowKnown: true,
  supportsTools: true,
  supportsImages: false,
  supportsThinking: false,
};

/** Deliver one frame the way the sidecar/Rust fan-out would. */
async function emit(type: string, data: Record<string, unknown> = {}): Promise<void> {
  await act(async () => {
    for (const fn of listeners) fn({ type, data } as SidecarEvent);
    await Promise.resolve();
  });
}

/** The page inside a header with a status slot, as the Settings screen gives it. */
function Page(): React.ReactElement {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <header ref={setSlot} />
      <SettingsHeaderProvider slots={{ status: slot, actions: null }}>
        <ProvidersPage />
      </SettingsHeaderProvider>
    </>
  );
}

async function renderPage(): Promise<void> {
  await act(async () => {
    render(<Page />);
  });
}

const privateList = (): HTMLElement => screen.getByRole("list", { name: "Private models" });
const connectedList = (): HTMLElement | null =>
  screen.queryByRole("list", { name: "Connected cloud providers" });
const addSection = (): HTMLElement => screen.getByRole("region", { name: "Add a provider" });
const names = (list: HTMLElement): (string | null)[] =>
  within(list)
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));

const PRIVATE_LINE =
  "Inside the ring, messages go to your configured model server. Check where it runs before sharing sensitive information.";
const PRIVATE_LINE_WITH_TINFOIL =
  "Inside the ring, messages go to your configured server. Tinfoil processes messages remotely in secure hardware.";

beforeEach(() => {
  listeners.clear();
  native.authStatusWithError.mockReset();
  native.getLocalModels.mockReset();
  native.getLocalModels.mockResolvedValue({ endpoints: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ProvidersPage after the host restarts", () => {
  it("says it is reconnecting, never the raw words, then shows the providers", async () => {
    native.authStatusWithError.mockResolvedValue({ providers: [], error: "unknown session" });
    await renderPage();

    expect(within(addSection()).getByText("Reconnecting to mac-mini-1…")).toBeDefined();
    expect(screen.queryByText(/unknown session/)).toBeNull();

    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await act(async () => announceSessionRenewed());

    await waitFor(() => expect(connectedList()).not.toBeNull());
    expect(screen.queryByText("Reconnecting to mac-mini-1…")).toBeNull();
  });
});

describe("ProvidersPage across windows", () => {
  it("offers an explicit test message for an unchecked key, never automatically opening a chat", async () => {
    const start = vi.fn();
    native.authStatusWithError.mockResolvedValue(status());
    await act(async () => {
      render(<ProvidersPage onStartChat={start} />);
    });
    expect(screen.queryByText("Start chatting")).toBeNull();
    native.authStatusWithError.mockResolvedValue({
      providers: providers({ glm: ["apikey"] }).map((p) =>
        p.value === "glm" ? { ...p, keyState: "unchecked" } : p,
      ),
      error: null,
    });
    await emit("auth_change");
    expect(screen.getByText(/Send a message to try it/)).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start chatting" }));
    expect(start).toHaveBeenCalledOnce();
    native.authStatusWithError.mockResolvedValue({ providers: [], error: "unknown session" });
    await emit("auth_change");
    expect(screen.queryByText("Start chatting")).toBeNull();
  });

  it("follows a sign-in in another window", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    await renderPage();
    expect(screen.getByText("0 connected")).toBeTruthy();
    expect(connectedList()).toBeNull();

    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await emit("auth_change", { provider: "anthropic" });

    expect(screen.getByText("1 connected")).toBeTruthy();
    expect(names(connectedList() as HTMLElement)).toEqual([
      "Anthropic: connected with API key. Manage",
    ]);
  });

  it("follows a sign-out in another window", async () => {
    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await renderPage();
    expect(screen.getByText("1 connected")).toBeTruthy();

    native.authStatusWithError.mockResolvedValue(status());
    await emit("auth_change", { provider: "anthropic" });

    expect(screen.getByText("0 connected")).toBeTruthy();
    expect(connectedList()).toBeNull();
  });

  it("re-reads nothing for unrelated events", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    await renderPage();
    expect(native.authStatusWithError).toHaveBeenCalledTimes(1);

    await emit("text_delta", { text: "hi" });
    await emit("run_end", {});

    expect(native.authStatusWithError).toHaveBeenCalledTimes(1);
    expect(native.getLocalModels).toHaveBeenCalledTimes(1);
  });

  it("re-reads the private models when the host rescans them", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    await renderPage();
    expect(native.getLocalModels).toHaveBeenCalledTimes(1);

    native.getLocalModels.mockResolvedValue({
      endpoints: [endpoint({ id: "ollama", kind: "ollama", models: [TOOL_MODEL] })],
    });
    await emit("models_change");

    expect(native.getLocalModels).toHaveBeenCalledTimes(2);
    expect(within(privateList()).getByText("1 model")).toBeTruthy();
  });
});

describe("ProvidersPage", () => {
  it("reads the private models first, then the connected providers, the caption, and Add a provider", async () => {
    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await renderPage();
    const page = document.querySelector(".pv-page");
    const order = [
      privateList(),
      connectedList() as HTMLElement,
      screen.getByText(/^Inside the ring/),
      addSection(),
    ];
    for (const [i, el] of order.entries()) {
      expect(page?.contains(el)).toBe(true);
      const next = order[i + 1];
      if (next)
        expect(el.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // No Tinfoil: the app can't set it up, so it isn't offered until the host has it.
    expect(names(privateList())).toEqual([
      "Ollama: No key needed",
      "Hugging Face: Download models",
    ]);
    // The tiles' two section titles and the Recommended badge are gone: the ring says it.
    expect(screen.queryByText("Recommended")).toBeNull();
    expect(screen.queryByText("Cloud providers")).toBeNull();
  });

  it("labels the ring Private, and never claims the models are on your hardware", async () => {
    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await renderPage();
    expect(screen.getByText("Private")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/on your hardware/i);
    expect(document.body.textContent).not.toMatch(/Tinfoil|secure hardware/);
  });

  it("shows Tinfoil only once the host has a Tinfoil endpoint, running or not", async () => {
    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    native.getLocalModels.mockResolvedValue({
      endpoints: [
        endpoint({
          id: "tinfoil",
          label: "Tinfoil",
          baseUrl: "http://127.0.0.1:3301/v1",
          reachable: false,
        }),
      ],
    });
    await renderPage();
    expect(names(privateList())).toEqual([
      "Tinfoil: Not running",
      "Ollama: No key needed",
      "Hugging Face: Download models",
    ]);
    expect(privateList().classList.contains("is-two")).toBe(false);
    // Tinfoil runs in secure hardware that isn't yours, and the line says so.
    expect(
      within(privateList()).getByTitle(/^Tinfoil — private AI in secure hardware/),
    ).toBeTruthy();
    expect(
      screen.getByText(
        `${PRIVATE_LINE_WITH_TINFOIL} Outside it, your messages go to the company you picked.`,
      ),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/on your hardware/i);
  });

  it("says what Tinfoil and Ollama are doing on the host, marks them, and counts them as connected", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    native.getLocalModels.mockResolvedValue({
      endpoints: [
        endpoint({
          id: "tinfoil",
          label: "Tinfoil",
          baseUrl: "http://127.0.0.1:3301/v1",
          models: [TOOL_MODEL, TOOL_MODEL],
        }),
        endpoint({
          id: "ollama",
          label: "Ollama",
          kind: "ollama",
          custom: false,
          reachable: false,
          baseUrl: "http://127.0.0.1:11434/v1",
        }),
      ],
    });
    await renderPage();

    expect(names(privateList())).toEqual([
      "Tinfoil: 2 models",
      "Ollama: Not running",
      // Its downloads go into Ollama, which isn't answering.
      "Hugging Face: Needs Ollama",
    ]);
    expect(screen.getByText("1 connected")).toBeTruthy();
    const marks = within(privateList())
      .getAllByRole("button")
      .map((b) => b.querySelector(".pv-dot")?.className ?? null);
    // Filled when it answers, hollow when it doesn't; Hugging Face is an action and has no mark.
    expect(marks).toEqual(["pv-dot is-on", "pv-dot", null]);
  });

  it("says Ollama is running with no models when it answers with none", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    native.getLocalModels.mockResolvedValue({
      endpoints: [endpoint({ id: "ollama", kind: "ollama", models: [] })],
    });
    await renderPage();
    expect(screen.getByText("Running, no models")).toBeTruthy();
    expect(screen.getByText("Ollama is running")).toBeTruthy();
    expect(screen.getByText("0 connected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose a local model" })).toBeTruthy();
  });

  it("tells a missing Ollama from a stopped one, as the host found it", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    const stopped = endpoint({ id: "ollama", kind: "ollama", reachable: false, models: [] });
    native.getLocalModels.mockResolvedValue({
      endpoints: [stopped],
      ollama: { installed: false },
    });
    await renderPage();
    expect(screen.getByText("Not installed")).toBeTruthy();
    cleanup();

    native.getLocalModels.mockResolvedValue({ endpoints: [stopped], ollama: { installed: true } });
    await renderPage();
    expect(screen.getByText("Not running")).toBeTruthy();
    // A download goes into Ollama, so Hugging Face says what it is waiting for.
    expect(screen.queryByText("Ollama is running")).toBeNull();
    expect(screen.queryByText("Download models")).toBeNull();
    cleanup();

    // Models that can't run the agent still mean Ollama is up.
    native.getLocalModels.mockResolvedValue({
      endpoints: [
        endpoint({
          id: "ollama",
          kind: "ollama",
          models: [{ ...TOOL_MODEL, supportsTools: false }],
        }),
      ],
      ollama: { installed: true },
    });
    await renderPage();
    expect(screen.getByText("Running")).toBeTruthy();
  });

  it("puts a connected provider outside the ring, with how it is signed in, and not under Add", async () => {
    native.authStatusWithError.mockResolvedValue(
      status({ anthropic: ["apikey"], xai: ["oauth", "apikey"] }),
    );
    await renderPage();
    const outside = connectedList() as HTMLElement;
    expect(names(outside)).toEqual([
      "Anthropic: connected with API key. Manage",
      "xAI (Grok): connected with OAuth and API key. Manage",
    ]);
    expect(privateList().contains(outside)).toBe(false);
    // Which sign-in is in use, as the tiles said.
    expect(
      within(outside)
        .getAllByTitle(/ — connected, /)
        .map((el) => [el.textContent, el.getAttribute("title")]),
    ).toEqual([
      ["API key", "API key — connected, in use"],
      ["OAuth", "OAuth — connected, in use"],
      ["API key", "API key — connected, standby"],
    ]);
    // Add lists exactly the ones not connected, each with how it signs in.
    expect(names(addSection())).toEqual(["Add Z.AI (GLM), with API key"]);
    expect(screen.getByText("2 connected")).toBeTruthy();
  });

  it("shows a key nobody has confirmed, without counting it as connected", async () => {
    const list = providers({ anthropic: ["apikey"], glm: ["apikey"] }).map((p) =>
      p.value === "glm" ? { ...p, keyState: "unchecked" as const } : p,
    );
    native.authStatusWithError.mockResolvedValue({ providers: list, error: null });
    await renderPage();

    const outside = connectedList() as HTMLElement;
    expect(names(outside)).toEqual([
      "Anthropic: connected with API key. Manage",
      "Z.AI (GLM): key saved, not checked yet. Manage",
    ]);
    expect(within(outside).getByText("Key saved, not checked yet")).toBeTruthy();
    // On the page, with no "connected" mark, and not in the count.
    const tiles = within(outside).getAllByRole("button");
    expect(tiles.map((t) => t.querySelector(".pv-dot")?.classList.contains("is-on"))).toEqual([
      true,
      false,
    ]);
    expect(screen.getByText("1 connected")).toBeTruthy();
    // It has a key, so it isn't offered again under Add.
    expect(names(addSection())).toEqual(["Add xAI (Grok), with OAuth or API key"]);
  });

  it("counts a provider signed in by account even while its spare key is unconfirmed", async () => {
    const list = providers({ xai: ["oauth", "apikey"] }).map((p) =>
      p.value === "xai" ? { ...p, keyState: "unchecked" as const } : p,
    );
    native.authStatusWithError.mockResolvedValue({ providers: list, error: null });
    await renderPage();
    expect(names(connectedList() as HTMLElement)).toEqual([
      "xAI (Grok): connected with OAuth and API key. Manage",
    ]);
    expect(screen.getByText("1 connected")).toBeTruthy();
  });

  it("keeps a provider whose key was refused on the page, marked, and out of the count", async () => {
    const list = providers({ anthropic: ["apikey"] }).map((p) =>
      p.value === "glm" ? { ...p, keyState: "refused" as const, keyRefusedAt: 1 } : p,
    );
    native.authStatusWithError.mockResolvedValue({ providers: list, error: null });
    await renderPage();

    const outside = connectedList() as HTMLElement;
    expect(names(outside)).toEqual([
      "Anthropic: connected with API key. Manage",
      "Z.AI (GLM): key refused. Fix",
    ]);
    expect(within(outside).getByText("Key refused")).toBeTruthy();
    const dots = within(outside)
      .getAllByRole("button")
      .map((t) => t.querySelector(".pv-dot")?.className);
    expect(dots).toEqual(["pv-dot is-on", "pv-dot is-fault"]);
    expect(screen.getByText("1 connected")).toBeTruthy();
    // It is theirs already: not offered again under Add.
    expect(names(addSection())).toEqual(["Add xAI (Grok), with OAuth or API key"]);

    // The tile opens that provider's window, on the refused key.
    fireEvent.click(within(outside).getByRole("button", { name: "Z.AI (GLM): key refused. Fix" }));
    expect(screen.getByRole("group", { name: "Refused API key" })).toBeTruthy();
  });

  it("keeps Claude on the page, marked, when an old sign-in is all it has", async () => {
    const list = providers({ glm: ["apikey"] }).map((p) =>
      p.value === "anthropic" ? { ...p, signInRetired: true } : p,
    );
    native.authStatusWithError.mockResolvedValue({ providers: list, error: null });
    await renderPage();

    const outside = connectedList() as HTMLElement;
    expect(names(outside)).toEqual([
      "Anthropic: needs an api key. Fix",
      "Z.AI (GLM): connected with API key. Manage",
    ]);
    expect(within(outside).getByText("Needs an API key")).toBeTruthy();
    expect(screen.getByText("1 connected")).toBeTruthy();
    expect(names(addSection())).toEqual(["Add xAI (Grok), with OAuth or API key"]);

    fireEvent.click(
      within(outside).getByRole("button", { name: "Anthropic: needs an api key. Fix" }),
    );
    expect(screen.getByRole("group", { name: "Old Claude sign-in" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Paste your API key")).toBeTruthy();
  });

  it("shows Claude as connected once a key is saved beside the old sign-in", async () => {
    const list = providers({ anthropic: ["apikey"] }).map((p) =>
      p.value === "anthropic" ? { ...p, signInRetired: true } : p,
    );
    native.authStatusWithError.mockResolvedValue({ providers: list, error: null });
    await renderPage();
    expect(names(connectedList() as HTMLElement)).toEqual([
      "Anthropic: connected with API key. Manage",
    ]);
  });

  it("leaves a provider that is still signed in by account as connected, refused key or not", async () => {
    const list = providers({ xai: ["oauth"] }).map((p) =>
      p.value === "xai" ? { ...p, keyState: "refused" as const, keyRefusedAt: 1 } : p,
    );
    native.authStatusWithError.mockResolvedValue({ providers: list, error: null });
    await renderPage();
    expect(names(connectedList() as HTMLElement)).toEqual([
      "xAI (Grok): connected with OAuth. Manage",
    ]);
    expect(screen.getByText("1 connected")).toBeTruthy();
  });

  it("opens the asked-for provider's window once the list is read, and says it did", async () => {
    const list = providers({}).map((p) =>
      p.value === "glm" ? { ...p, keyState: "refused" as const, keyRefusedAt: 1 } : p,
    );
    native.authStatusWithError.mockResolvedValue({ providers: list, error: null });
    const onProviderOpened = vi.fn();
    await act(async () => {
      render(
        <SettingsHeaderProvider slots={{ status: null, actions: null }}>
          <ProvidersPage openProvider="glm" onProviderOpened={onProviderOpened} />
        </SettingsHeaderProvider>,
      );
    });
    expect(screen.getByRole("dialog", { name: "Connect Z.AI (GLM)" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Refused API key" })).toBeTruthy();
    expect(onProviderOpened).toHaveBeenCalledTimes(1);
  });

  it("says nothing goes to the cloud while only a private model is in use", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    native.getLocalModels.mockResolvedValue({
      endpoints: [endpoint({ id: "ollama", kind: "ollama", models: [TOOL_MODEL] })],
    });
    await renderPage();
    expect(names(addSection())).toEqual([
      "Add Anthropic, with API key",
      "Add xAI (Grok), with OAuth or API key",
      "Add Z.AI (GLM), with API key",
    ]);
    expect(screen.getByText(`${PRIVATE_LINE} No cloud account is connected here.`)).toBeTruthy();
  });

  it("says where messages go once a cloud provider is connected", async () => {
    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await renderPage();
    expect(
      screen.getByText(`${PRIVATE_LINE} Outside it, your messages go to the company you picked.`),
    ).toBeTruthy();
  });

  it("says every cloud provider is connected when there is none left to add", async () => {
    native.authStatusWithError.mockResolvedValue(
      status({ anthropic: ["apikey"], xai: ["apikey"], glm: ["apikey"] }),
    );
    await renderPage();
    expect(within(addSection()).getByText("Every cloud provider is connected.")).toBeTruthy();
    expect(within(addSection()).queryByRole("button")).toBeNull();
  });

  it("says it is checking until the list is read, and claims nothing about the cloud meanwhile", async () => {
    native.authStatusWithError.mockReturnValue(new Promise(() => {}));
    await renderPage();
    expect(screen.getByRole("status").textContent).toBe("Checking providers…");
    // Neither layout is drawn until it is known which one it is.
    expect(screen.queryByRole("list", { name: "Private models" })).toBeNull();
    expect(screen.queryByText(/Inside the ring|Private models run on/)).toBeNull();
    expect(screen.queryByText(/connected$/)).toBeNull();
  });

  it("says why the list is empty when the host can't answer, and still offers the private models", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: [],
      error: "Still connecting to your host — try again in a moment.",
    });
    await renderPage();

    expect(screen.getByRole("status").textContent).toBe(
      "Still connecting to your host — try again in a moment.",
    );
    // Marked as a fault, so it doesn't read as ordinary copy.
    expect(screen.getByRole("status").classList.contains("is-fault")).toBe(true);
    expect(names(privateList())).toHaveLength(2);
    // The list couldn't be read, so it doesn't claim nothing goes to the cloud.
    expect(screen.getByText(PRIVATE_LINE)).toBeTruthy();
    expect(screen.queryByText(/Nothing goes to a cloud provider yet/)).toBeNull();
  });

  it("opens each cloud provider's own dialog, connected or not", async () => {
    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await renderPage();
    for (const [name, title] of [
      ["Anthropic: connected with API key. Manage", "Connect Anthropic"],
      ["Add xAI (Grok), with OAuth or API key", "Connect xAI (Grok)"],
    ] as const) {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      expect(await screen.findByRole("dialog", { name: title })).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(button);
    }
  });

  it("loads the local-model and download forms only when chosen, without scanning or downloading", async () => {
    native.authStatusWithError.mockResolvedValue(status({ anthropic: ["apikey"] }));
    await renderPage();
    const local = screen.getByRole("button", { name: /^Ollama/ });
    // The ring shows the last scan (a cheap read); probing waits for the form.
    await waitFor(() => expect(native.getLocalModels).toHaveBeenCalledTimes(1));
    expect(native.scanLocalModels).not.toHaveBeenCalled();
    expect(native.hfPullStatus).not.toHaveBeenCalled();
    local.focus();
    fireEvent.click(local);
    await screen.findByRole("dialog", { name: /Local models/i });
    await waitFor(() => expect(native.scanLocalModels).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(local);
    const hub = screen.getByRole("button", { name: /^Hugging Face/ });
    hub.focus();
    // The download form looks for Ollama when it opens; here it is running.
    native.scanLocalModels.mockResolvedValueOnce({
      endpoints: [endpoint({ id: "ollama", kind: "ollama", custom: false })],
    });
    fireEvent.click(hub);
    await screen.findByRole("combobox", { name: "Search Hugging Face models" });
    expect(native.scanLocalModels).toHaveBeenCalledTimes(2);
    // The dialog's Escape listener attaches in the same effect pass as its status read.
    await waitFor(() => expect(native.hfPullStatus).toHaveBeenCalledTimes(1));
    expect(native.hfPull).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(hub);
  });
});

describe("ProvidersPage on a first run, with nothing connected", () => {
  const withKeyPages = (): AuthProvider[] =>
    providers({}).map((p) =>
      p.value === "glm"
        ? { ...p, apiKeyLabel: "Z.AI", apiKeyUrl: "https://z.ai/manage-apikey/apikey-list" }
        : p,
    );
  const section = (name: string): HTMLElement => screen.getByRole("region", { name });
  const QUICK = "Cloud AI";
  const KEYS = "API keys";

  it("shows every supported OAuth account directly and keeps API keys separate", async () => {
    native.authStatusWithError.mockResolvedValue({ providers: withKeyPages(), error: null });
    await renderPage();
    const local = section("Local AI");
    expect(within(local).getByRole("button", { name: "Set up a local model" })).toBeTruthy();
    expect(within(local).getByText(/mac-mini-1 processes/)).toBeTruthy();
    expect(
      local.compareDocumentPosition(section(QUICK)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(section(QUICK)).getByText(/OAuth/)).toBeTruthy();
    expect(names(section(QUICK))).toEqual(["Sign in to Grok"]);
    expect(screen.getByText(KEYS).closest("details")?.open).toBe(false);
    fireEvent.click(screen.getByText(KEYS));
    expect(names(section(QUICK))).toEqual(["Sign in to Grok"]);
    expect(within(section(QUICK)).getByText(/paid plan/)).toBeTruthy();
    expect(names(section(KEYS))).toEqual([
      "Paste an API key for Anthropic",
      "Paste an API key for xAI (Grok)",
      "Paste an API key for Z.AI",
      "Get a key from Z.AI",
    ]);
    expect(screen.queryByRole("list", { name: "Private models" })).toBeNull();
    expect(screen.queryByText("Tinfoil")).toBeNull();
    expect(within(local).getByText("Ollama")).toBeTruthy();
    // Nothing is badged, and the everyday page's parts aren't here.
    expect(screen.queryByText("Recommended")).toBeNull();
    expect(screen.queryByRole("region", { name: "Add a provider" })).toBeNull();
    expect(screen.queryByText(/^Inside the ring/)).toBeNull();
    expect(screen.getByText("0 connected")).toBeTruthy();
  });

  it("opens a sign-in row on the sign-in and a key row on the key form", async () => {
    native.authStatusWithError.mockResolvedValue({ providers: withKeyPages(), error: null });
    await renderPage();

    // xAI takes both: each row goes straight to its own way in, not the comparison.
    fireEvent.click(screen.getByRole("button", { name: "Sign in to Grok" }));
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    await waitFor(() => expect(native.authOAuthStart).toHaveBeenCalledWith("xai"));
    expect(screen.queryByPlaceholderText("Paste your API key")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(native.authOAuthCancel).toHaveBeenCalledWith("xai");

    fireEvent.click(screen.getByText(KEYS));
    fireEvent.click(screen.getByRole("button", { name: "Paste an API key for xAI (Grok)" }));
    expect(screen.getByPlaceholderText("Paste your API key")).toBeTruthy();
    // Back still reaches the comparison.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByPlaceholderText("Paste your API key")).toBeNull();
  });

  it("opens the provider's key page in the browser from Get a key", async () => {
    native.authStatusWithError.mockResolvedValue({ providers: withKeyPages(), error: null });
    await renderPage();
    fireEvent.click(screen.getByText(KEYS));
    fireEvent.click(screen.getByRole("button", { name: "Get a key from Z.AI" }));
    expect(native.openUrl.mock.calls).toEqual([["https://z.ai/manage-apikey/apikey-list"]]);
    // The link is not the row: no window opened.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leads with other supported accounts if neither preferred one is available", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: providers({}).slice(1),
      error: null,
    });
    await renderPage();
    expect(names(section(QUICK))).toEqual(["Sign in to Grok"]);
    expect(screen.queryByText("Other providers")).toBeNull();
  });

  it("offers no chat on failed reads and retries", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    native.getLocalModels.mockRejectedValueOnce(new Error("offline"));
    await renderPage();
    expect(screen.queryByText(QUICK)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(section(QUICK)).toBeTruthy());
  });

  it("goes back to the ring-first page once anything is connected", async () => {
    native.authStatusWithError.mockResolvedValue({ providers: withKeyPages(), error: null });
    await renderPage();
    expect(section(QUICK)).toBeTruthy();

    native.authStatusWithError.mockResolvedValue(status({ glm: ["apikey"] }));
    await act(async () => {
      for (const fn of [...listeners]) fn({ type: "auth_change", data: {} } as SidecarEvent);
    });
    await waitFor(() => expect(screen.queryByRole("region", { name: QUICK })).toBeNull());
    expect(addSection()).toBeTruthy();
    expect(screen.getByText(/^Inside the ring/)).toBeTruthy();
  });

  it("is not a first run while a private model is running, or a key was refused", async () => {
    native.authStatusWithError.mockResolvedValue(status());
    native.getLocalModels.mockResolvedValue({
      endpoints: [endpoint({ id: "ollama", kind: "ollama", models: [TOOL_MODEL] })],
    });
    await renderPage();
    expect(screen.queryByRole("region", { name: QUICK })).toBeNull();
    cleanup();

    native.getLocalModels.mockResolvedValue({ endpoints: [] });
    native.authStatusWithError.mockResolvedValue({
      providers: providers({}).map((p) =>
        p.value === "glm" ? { ...p, keyState: "refused" as const, keyRefusedAt: 1 } : p,
      ),
      error: null,
    });
    await renderPage();
    expect(screen.queryByRole("region", { name: QUICK })).toBeNull();
    expect(names(connectedList() as HTMLElement)).toEqual(["Z.AI (GLM): key refused. Fix"]);
  });

  it("keeps the fault, not the first-run page, when the host can't be read", async () => {
    native.authStatusWithError.mockResolvedValue({
      providers: [],
      error: "Still connecting to your host — try again in a moment.",
    });
    await renderPage();
    expect(screen.queryByRole("region", { name: QUICK })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "Still connecting to your host — try again in a moment.",
    );
  });
});
