// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AuthProvider, AuthStatusResult, SidecarEvent } from "./agent";
import { ProviderLoginModal } from "./ProviderLoginModal";
import { announceSessionRenewed } from "./session-renewal";

const listeners = vi.hoisted(() => new Set<(e: SidecarEvent) => void>());
const native = vi.hoisted(() => ({
  openUrl: vi.fn(async () => {}),
  authApiKey: vi.fn(async () => {}),
  authOAuthStart: vi.fn(async () => {}),
  authOAuthCode: vi.fn(async () => {}),
  authOAuthCancel: vi.fn(async () => {}),
  authLogout: vi.fn(async () => {}),
  authRecheckRefusedKey: vi.fn(async (): Promise<string> => "accepted"),
  authRemoveRefusedKey: vi.fn(async () => {}),
  authStatusWithError: vi.fn(),
  listModels: vi.fn(),
}));

vi.mock("./agent", () => ({
  ...native,
  subscribe: (fn: (e: SidecarEvent) => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
}));

function provider(over: Partial<AuthProvider> = {}): AuthProvider {
  return {
    value: "xai",
    label: "xAI (Grok)",
    description: "Grok",
    methods: ["oauth"],
    connected: false,
    connectedMethods: [],
    ...over,
  };
}

const BILLING =
  "Anthropic bills this key per token on your Claude Console account, separately from any Claude plan.";
const CLAUDE = provider({
  value: "anthropic",
  label: "Anthropic",
  description: "Claude",
  methods: ["apikey"],
  apiKeyLabel: "Anthropic",
  apiKeyVariants: [{ key: "anthropic-api", label: "Claude Console" }],
  methodGuidance: [{ method: "apikey", label: "Anthropic API key", billing: BILLING, when: "" }],
});
const OPENAI = provider({ value: "openai", label: "OpenAI" });

function emit(type: string, data: Record<string, unknown>): void {
  act(() => {
    for (const fn of [...listeners]) fn({ type, data } as SidecarEvent);
  });
}

/** What the host answers to "do you still have my sign-in?". */
function hostSays(over: Partial<AuthStatusResult>): void {
  native.authStatusWithError.mockResolvedValue({
    providers: [provider()],
    error: null,
    ...over,
  });
}

function open(
  p: AuthProvider = provider(),
  hostLabel = "this Mac",
): { onClose: ReturnType<typeof vi.fn>; onChanged: ReturnType<typeof vi.fn>; unmount: () => void } {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const { unmount } = render(
    <ProviderLoginModal
      provider={p}
      onClose={onClose}
      onChanged={onChanged}
      hostLabel={hostLabel}
    />,
  );
  return { onClose, onChanged, unmount };
}

/** Press Continue and let the start request land. */
async function startSignIn(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const fn of Object.values(native)) fn.mockClear();
  native.authOAuthStart.mockResolvedValue(undefined);
  native.authOAuthCode.mockResolvedValue(undefined);
  hostSays({ signIn: "xai" });
});

afterEach(() => {
  cleanup();
  listeners.clear();
  vi.useRealTimers();
});

describe("ProviderLoginModal: leaving a sign-in that is waiting", () => {
  it("opens ChatGPT once, reopens the same page and checks models before finishing", async () => {
    const close = vi.fn();
    render(
      <ProviderLoginModal
        provider={OPENAI}
        initialMethod="oauth"
        onClose={close}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog", { name: "Sign in to ChatGPT" })).toBeTruthy();
    expect(screen.queryByText("Continue")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    emit("auth_url", { provider: "openai", url: "https://auth.openai.com/" });
    fireEvent.click(screen.getByText("Reopen browser"));
    expect(native.openUrl.mock.calls).toEqual([
      ["https://auth.openai.com/"],
      ["https://auth.openai.com/"],
    ]);
    expect(native.authOAuthStart.mock.calls).toEqual([["openai"]]);
    hostSays({ providers: [{ ...OPENAI, connected: true, connectedMethods: ["oauth"] }] });
    native.listModels.mockResolvedValue([{ provider: "openai", id: "chat" }]);
    await act(async () => emit("auth_done", { provider: "openai" }));
    expect(native.listModels).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
  it("cancels it on the host when Cancel is pressed", async () => {
    const { onClose } = open();
    await startSignIn();
    expect(native.authOAuthStart).toHaveBeenCalledWith("xai");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(native.authOAuthCancel).toHaveBeenCalledTimes(1);
    expect(native.authOAuthCancel).toHaveBeenCalledWith("xai");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("cancels it when the × is pressed, and when Escape is", async () => {
    open();
    await startSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(native.authOAuthCancel).toHaveBeenCalledTimes(1);
    cleanup();
    native.authOAuthCancel.mockClear();

    open();
    await startSignIn();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(native.authOAuthCancel).toHaveBeenCalledTimes(1);
    expect(native.authOAuthCancel).toHaveBeenCalledWith("xai");
  });

  it("cancels it when the page holding the window goes away", async () => {
    const { unmount } = open();
    await startSignIn();
    unmount();
    expect(native.authOAuthCancel).toHaveBeenCalledTimes(1);
    expect(native.authOAuthCancel).toHaveBeenCalledWith("xai");
  });

  it("has nothing to cancel before a sign-in starts, or once it has ended", async () => {
    // With nothing waiting the footer button reads Close, like the ×.
    const first = open();
    for (const button of screen.getAllByRole("button", { name: "Close" })) fireEvent.click(button);
    first.unmount();
    expect(native.authOAuthCancel).not.toHaveBeenCalled();

    // Connected: the window closes itself, and must not then cancel anything.
    const done = open();
    await startSignIn();
    emit("auth_done", { provider: "xai" });
    expect(done.onClose).toHaveBeenCalledTimes(1);
    expect(done.onChanged).toHaveBeenCalledTimes(1);
    done.unmount();
    expect(native.authOAuthCancel).not.toHaveBeenCalled();

    // Failed on the host: it is already over there.
    const failed = open();
    await startSignIn();
    emit("auth_error", { provider: "xai", reason: "failed", message: "Nope." });
    failed.unmount();
    expect(native.authOAuthCancel).not.toHaveBeenCalled();
  });
});

describe("ProviderLoginModal: a sign-in the host stops", () => {
  it("says the sign-in ran out of time, and offers Try again", async () => {
    open();
    await startSignIn();
    emit("auth_error", {
      provider: "xai",
      reason: "timeout",
      message: "The sign-in ran out of time. Try again.",
    });
    expect(screen.getByText("The sign-in ran out of time. Try again.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(native.authOAuthStart).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("The sign-in ran out of time. Try again.")).toBeNull();
  });

  it("says another window started it again", async () => {
    open();
    await startSignIn();
    emit("auth_error", { provider: "xai", reason: "replaced", message: "x" });
    expect(screen.getByText("Sign-in was started again in another window.")).toBeTruthy();
  });

  it("ignores another provider's events", async () => {
    open();
    await startSignIn();
    emit("auth_error", { provider: "openai", reason: "timeout", message: "x" });
    emit("auth_need_code", { provider: "openai", message: "Paste the callback URL" });
    expect(screen.queryByText("The sign-in ran out of time. Try again.")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Waiting…" })).toBeTruthy();
  });
});

describe("ProviderLoginModal: the host restarting mid sign-in", () => {
  const RESTARTED = "The sign-in stopped because Kleio restarted on this Mac. Try again.";

  it("stops waiting once the host no longer has the sign-in, and names the host", async () => {
    open();
    await startSignIn();
    expect(native.authStatusWithError).not.toHaveBeenCalled();

    // Still there at the first look.
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(native.authStatusWithError).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(RESTARTED)).toBeNull();

    // The host restarted: it lists no sign-in, and the provider isn't connected.
    hostSays({ signIn: null });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.queryByText(RESTARTED)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(screen.getByText(RESTARTED)).toBeTruthy();

    // Over on the host already, so nothing to cancel; Try again starts a new one.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(native.authOAuthStart).toHaveBeenCalledTimes(2);
    expect(native.authOAuthCancel).not.toHaveBeenCalled();
  });

  it("asks at once when the window is looked at again", async () => {
    open(provider(), "mac-mini-1");
    await startSignIn();
    hostSays({ signIn: null });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(native.authStatusWithError).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(
      screen.getByText("The sign-in stopped because Kleio restarted on mac-mini-1. Try again."),
    ).toBeTruthy();
  });

  it("says it is reconnecting when the host forgot this window, then offers Try again once it is back", async () => {
    open(provider(), "mac-mini-1");
    await startSignIn();
    hostSays({ providers: [], error: "unknown session" });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(
      screen.getByText("The sign-in stopped because Kleio restarted on mac-mini-1. Reconnecting…"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Waiting…" })).toBeNull();

    // The app started the window's session again: no need to reopen Kleio.
    act(() => announceSessionRenewed());
    expect(
      screen.getByText("The sign-in stopped because Kleio restarted on mac-mini-1. Try again."),
    ).toBeTruthy();
    expect(screen.queryByText(/Quit Kleio/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(native.authOAuthStart).toHaveBeenCalledTimes(2);
  });

  it("keeps waiting while the host can't be reached, and on a host too old to say", async () => {
    open();
    await startSignIn();
    hostSays({ providers: [], error: "Your host isn't answering." });
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    // No `signIn` at all: an older host, which can't tell us either way.
    hostSays({});
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    expect(screen.queryByText(RESTARTED)).toBeNull();
    expect(screen.getByRole("button", { name: "Waiting…" })).toBeTruthy();
  });

  it("lets the sign-in's own ending win over the restart words", async () => {
    open();
    await startSignIn();
    hostSays({ signIn: null });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    // The host's own reason arrives inside the grace period.
    emit("auth_error", { provider: "xai", reason: "timeout", message: "x" });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByText("The sign-in ran out of time. Try again.")).toBeTruthy();
    expect(screen.queryByText(RESTARTED)).toBeNull();
  });

  it("closes as connected when the sign-in finished and the news was lost", async () => {
    const { onClose, onChanged } = open();
    await startSignIn();
    hostSays({
      signIn: null,
      providers: [provider({ connected: true, connectedMethods: ["oauth"] })],
    });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(RESTARTED)).toBeNull();
  });

  it("stops asking once the sign-in is over", async () => {
    open();
    await startSignIn();
    emit("auth_error", { provider: "xai", reason: "failed", message: "Nope." });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(native.authStatusWithError).not.toHaveBeenCalled();
  });
});

describe("ProviderLoginModal: the window's own words", () => {
  it("never shows the host's terminal words", async () => {
    open();
    await startSignIn();
    expect(screen.getByText("Opening Grok's sign-in page in your browser…")).toBeTruthy();
    expect(screen.queryByText("Starting login…")).toBeNull();

    emit("auth_url", { provider: "xai", url: "https://accounts.x.ai/device" });
    expect(native.openUrl).toHaveBeenCalledWith("https://accounts.x.ai/device");
    emit("auth_status", {
      provider: "xai",
      message: "Waiting for you to authorize in the browser...",
    });
    expect(
      screen.getByText("Waiting for you to finish signing in to Grok in your browser…"),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/authorize/);
  });

  it("tells an OpenAI sign-in on this Mac that Kleio finishes by itself", async () => {
    open(OPENAI, "this Mac");
    await startSignIn();
    emit("auth_status", { provider: "openai", message: "Waiting for browser callback..." });
    expect(
      screen.getByText("Waiting for you to finish signing in to ChatGPT in your browser…"),
    ).toBeTruthy();
    emit("auth_need_code", {
      provider: "openai",
      message:
        "If the browser is on another machine (SSH/headless), paste the callback URL or code here:",
    });
    expect(document.body.textContent).toContain("Kleio finishes by itself");
    expect(document.body.textContent).not.toMatch(/SSH|headless|callback/);
  });

  it("asks for the page's address when the host is another computer", async () => {
    open(OPENAI, "mac-mini-1");
    await startSignIn();
    emit("auth_need_code", {
      provider: "openai",
      message:
        "If the browser is on another machine (SSH/headless), paste the callback URL or code here:",
    });
    expect(document.body.textContent).toContain("copy that page's address");
    expect(document.body.textContent).not.toContain("Kleio finishes by itself");
  });

  it("shows a device code the provider may ask for", async () => {
    open(provider({ value: "xai", label: "xAI (Grok)" }));
    await startSignIn();
    emit("auth_status", {
      provider: "xai",
      message: "Visit https://accounts.x.ai/device and enter code: ABCD-1234",
    });
    expect(screen.getByText("If Grok asks for a code, enter ABCD-1234.")).toBeTruthy();
  });

  it("words a start the host refused, and a code that arrived too late", async () => {
    native.authOAuthStart.mockRejectedValueOnce(new Error("session not ready"));
    open(provider(), "mac-mini-1");
    await startSignIn();
    expect(
      screen.getByText("Kleio is still connecting to mac-mini-1. Try again in a moment."),
    ).toBeTruthy();
    // It never started on the host, so closing has nothing to cancel.
    for (const button of screen.getAllByRole("button", { name: "Close" })) fireEvent.click(button);
    expect(native.authOAuthCancel).not.toHaveBeenCalled();
    cleanup();

    open();
    await startSignIn();
    emit("auth_need_code", { provider: "xai", message: "Paste the code" });
    native.authOAuthCode.mockRejectedValueOnce(new Error("no login is awaiting a code"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "abc#def" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("This sign-in has ended. Try again.")).toBeTruthy();
  });
});

describe("ProviderLoginModal: saving an API key", () => {
  const GLM = provider({
    value: "glm",
    label: "Z.AI (GLM)",
    methods: ["apikey"],
    apiKeyLabel: "Z.AI",
  });

  it("says it is checking, then keeps the key and says who refused it", async () => {
    let refuse: (reason: unknown) => void = () => {};
    native.authApiKey.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          refuse = reject;
        }),
    );
    const { onClose, onChanged } = open(GLM);
    const field = screen.getByPlaceholderText("Paste your API key") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "made-up-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(native.authApiKey).toHaveBeenCalledWith("glm", "made-up-key", undefined);
    expect(screen.getByRole("button", { name: "Checking the key…" })).toBeTruthy();

    // The host's refusal reaches the app as the rejected command's text.
    await act(async () => {
      refuse("Z.AI refused this key. Check you copied all of it.");
      await Promise.resolve();
    });
    expect(screen.getByText("Z.AI refused this key. Check you copied all of it.")).toBeTruthy();
    // Still in the field, to be fixed rather than typed again.
    expect(field.value).toBe("made-up-key");
    expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("closes once the key is saved", async () => {
    const { onClose, onChanged } = open(GLM);
    fireEvent.change(screen.getByPlaceholderText("Paste your API key"), {
      target: { value: "good-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says what an Anthropic key costs on the key form itself, before saving", async () => {
    open(CLAUDE);
    expect(screen.getByText(BILLING)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Paste your API key"), {
      target: { value: "console-key" },
    });
    expect(native.authApiKey).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(native.authApiKey).toHaveBeenCalledWith("anthropic", "console-key", "anthropic-api");
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("offers no way to sign in to Claude", () => {
    open(CLAUDE);
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Old Claude sign-in" })).toBeNull();
    expect(native.authOAuthStart).not.toHaveBeenCalled();
  });

  it("adds no billing note to another provider's key form", () => {
    const billing = "Billed to your console account.";
    open({
      ...GLM,
      methodGuidance: [{ method: "apikey", label: "API key", billing, when: "" }],
    });
    expect(screen.queryByText(billing)).toBeNull();
  });

  it("says a key on file was never confirmed", () => {
    open({ ...GLM, connected: true, connectedMethods: ["apikey"], keyState: "unchecked" });
    expect(
      screen.getByText(
        "Z.AI couldn't be asked about the key on file, so it was saved as it is. The first chat that gets a reply confirms it.",
      ),
    ).toBeTruthy();
    cleanup();
    open({ ...GLM, connected: true, connectedMethods: ["apikey"] });
    expect(screen.queryByText(/couldn't be asked about the key/)).toBeNull();
  });
});

describe("ProviderLoginModal: an old Claude sign-in still on file", () => {
  const GROUP = { name: "Old Claude sign-in" };

  it("says it is unused and what Claude needs now, with the key field ready", () => {
    open({ ...CLAUDE, signInRetired: true }, "mac-mini");
    const words = screen.getByRole("group", GROUP).textContent;
    expect(words).toContain(
      "Kleio no longer uses Claude sign-ins. Your old one is still on mac-mini, unused.",
    );
    expect(words).toContain(
      "To keep using Claude, add an Anthropic API key, or choose another provider.",
    );
    expect(screen.getByText(BILLING)).toBeTruthy();
    expect(screen.getByPlaceholderText("Paste your API key")).toBeTruthy();
    expect(native.authLogout).not.toHaveBeenCalled();
  });

  it("asks for nothing more once a key is connected", () => {
    open({ ...CLAUDE, signInRetired: true, connected: true, connectedMethods: ["apikey"] });
    expect(screen.getByRole("group", GROUP).textContent).not.toContain("add an Anthropic API key");
  });

  it("removes only the old sign-in, and only when asked", async () => {
    open({ ...CLAUDE, signInRetired: true, connected: true, connectedMethods: ["apikey"] });
    fireEvent.click(screen.getByRole("button", { name: "Remove old sign-in" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(native.authLogout.mock.calls).toEqual([["anthropic", "oauth"]]);
  });
});

describe("ProviderLoginModal: a key the provider refused in a chat", () => {
  const AT = Date.UTC(2026, 11, 3, 12);
  const DAY = new Date(AT).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  const REFUSED = provider({
    value: "glm",
    label: "Z.AI (GLM)",
    methods: ["apikey"],
    apiKeyLabel: "Z.AI",
    keyState: "refused",
    keyRefusedAt: AT,
  });
  const settle = async (): Promise<void> => {
    await act(async () => {
      await Promise.resolve();
    });
  };
  const press = async (name: string): Promise<void> => {
    fireEvent.click(screen.getByRole("button", { name }));
    await settle();
  };

  it("says who refused it and when, that it was kept, and offers the three ways on", () => {
    open(REFUSED);
    const block = screen.getByRole("group", { name: "Refused API key" });
    expect(block.textContent).toContain(`Z.AI refused this key on ${DAY}.`);
    expect(block.textContent).toContain(
      "Kleio stopped using it and kept it, so you can check it again.",
    );
    for (const name of ["Check again", "Replace key", "Remove key"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    cleanup();
    // An older host that gives no time still says who.
    open({ ...REFUSED, keyRefusedAt: undefined });
    expect(screen.getByRole("group", { name: "Refused API key" }).textContent).toContain(
      "Z.AI refused this key.",
    );
    cleanup();
    open({ ...REFUSED, keyState: undefined });
    expect(screen.queryByRole("group", { name: "Refused API key" })).toBeNull();
  });

  it.each([
    ["Sakana", "sakana", "Sakana"],
    ["MiniMax", "minimax", "MiniMax"],
  ])(
    "offers only Replace key and Remove key where nothing can check %s's key, and says why",
    async (_, value, name) => {
      const { onClose } = open({
        ...REFUSED,
        value,
        label: name,
        apiKeyLabel: name,
        keyCheckable: false,
      });
      const block = screen.getByRole("group", { name: "Refused API key" });
      expect(block.textContent).toContain(`${name} refused this key on ${DAY}.`);
      expect(block.textContent).toContain(
        `Kleio stopped using it. ${name} has no way to check a key without using it, so Kleio can't check this one again. Replace it, or remove it.`,
      );
      expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
      expect(block.textContent).not.toMatch(/check it again/);
      expect(screen.getByRole("button", { name: "Replace key" }).className).toContain("primary");
      await press("Remove key");
      expect(native.authRemoveRefusedKey).toHaveBeenCalledWith(value, undefined);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(native.authRecheckRefusedKey).not.toHaveBeenCalled();
    },
  );

  it("keeps Check again for a key the host says can be checked, or an older host", () => {
    open({ ...REFUSED, keyCheckable: true });
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    cleanup();
    open(REFUSED);
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
  });

  it("closes when the provider accepts the key on Check again", async () => {
    const { onClose, onChanged } = open(REFUSED);
    await press("Check again");
    expect(native.authRecheckRefusedKey).toHaveBeenCalledWith("glm", undefined);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["refused", "Z.AI still refuses this key. Replace it, or remove it."],
    ["unknown", "Couldn't reach Z.AI to check the key. Try again in a moment."],
    ["no_check", "Z.AI has no way to check a key without using it. Replace it, or remove it."],
  ])("stays open and says so in plain words when the answer is %s", async (result, words) => {
    native.authRecheckRefusedKey.mockResolvedValueOnce(result);
    const { onClose, onChanged } = open(REFUSED);
    await press("Check again");
    expect(screen.getByText(words)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    // Ready to be pressed again.
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Check again" }).disabled).toBe(
      false,
    );
  });

  it("says when the host couldn't be asked at all", async () => {
    native.authRecheckRefusedKey.mockRejectedValueOnce(new Error("session not ready"));
    open(REFUSED, "mac-mini");
    await press("Check again");
    expect(
      screen.getByText("Kleio is still connecting to mac-mini. Try again in a moment."),
    ).toBeTruthy();
  });

  it("removes the key on Remove key", async () => {
    const { onClose, onChanged } = open({ ...REFUSED, keyRefusedVariant: "xiaomi-credits" });
    await press("Remove key");
    expect(native.authRemoveRefusedKey).toHaveBeenCalledWith("glm", "xiaomi-credits");
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes to the key field on Replace key, where a new key is saved as usual", async () => {
    vi.useFakeTimers();
    try {
      // A provider with two ways in starts at the comparison, with no field yet.
      const { onClose } = open({ ...REFUSED, value: "xai", methods: ["oauth", "apikey"] });
      expect(screen.queryByPlaceholderText("Paste your API key")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Replace key" }));
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      const field = screen.getByPlaceholderText("Paste your API key");
      expect(document.activeElement).toBe(field);
      fireEvent.change(field, { target: { value: "new-key" } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(native.authApiKey).toHaveBeenCalledWith("xai", "new-key", undefined);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ProviderLoginModal: where a key comes from", () => {
  it("offers the provider's own key page under the field, opened in the browser", () => {
    open(
      provider({
        value: "glm",
        label: "Z.AI (GLM)",
        methods: ["apikey"],
        apiKeyLabel: "Z.AI",
        apiKeyUrl: "https://z.ai/manage-apikey/apikey-list",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Get a key from Z.AI" }));
    expect(native.openUrl.mock.calls).toEqual([["https://z.ai/manage-apikey/apikey-list"]]);
  });

  it("follows the kind of key chosen, for a provider with more than one", () => {
    open(
      provider({
        value: "xiaomi",
        label: "Xiaomi (MiMo)",
        methods: ["apikey"],
        apiKeyLabel: "Xiaomi MiMo",
        apiKeyUrl: "https://platform.xiaomimimo.com/console/plan-manage",
        apiKeyVariants: [
          {
            key: "xiaomi",
            label: "Token Plan",
            apiKeyUrl: "https://platform.xiaomimimo.com/console/plan-manage",
          },
          {
            key: "xiaomi-credits",
            label: "API Credits",
            apiKeyUrl: "https://platform.xiaomimimo.com/console/api-keys",
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "API Credits" }));
    fireEvent.click(screen.getByRole("button", { name: "Get a key from Xiaomi MiMo" }));
    expect(native.openUrl.mock.calls).toEqual([
      ["https://platform.xiaomimimo.com/console/api-keys"],
    ]);
  });

  it("offers no link when the host names no page, or one that isn't https", () => {
    const GLM = provider({ value: "glm", label: "Z.AI (GLM)", methods: ["apikey"] });
    open(GLM);
    expect(screen.queryByRole("button", { name: /Get a key/ })).toBeNull();
    cleanup();
    open({ ...GLM, apiKeyUrl: "http://z.ai/keys" });
    expect(screen.queryByRole("button", { name: /Get a key/ })).toBeNull();
    cleanup();
    open({ ...GLM, apiKeyUrl: "file:///etc/passwd" });
    expect(screen.queryByRole("button", { name: /Get a key/ })).toBeNull();
  });
});

it("keeps a first-run key masked and does not echo provider failures", async () => {
  native.authApiKey.mockRejectedValueOnce(new Error("Invalid key: private detail"));
  render(<ProviderLoginModal firstRun provider={CLAUDE} onChanged={vi.fn()} onClose={vi.fn()} />);
  const field = screen.getByLabelText("Anthropic API key");
  expect(field.getAttribute("type")).toBe("password");
  fireEvent.change(field, { target: { value: "synthetic" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  });
  expect(screen.getByRole("alert").textContent).toContain("didn’t accept");
  expect(document.body.textContent).not.toContain("private detail");
});

it("shows Kleio's own words about the kind of key Claude needs, on a first run too", async () => {
  const words =
    "That's an Anthropic admin key, which can't run Claude. Create a regular API key in the Claude Console.";
  native.authApiKey.mockRejectedValueOnce(new Error(words));
  render(<ProviderLoginModal firstRun provider={CLAUDE} onChanged={vi.fn()} onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Anthropic API key"), { target: { value: "synthetic" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  });
  expect(screen.getByRole("alert").textContent).toContain(words);
});
