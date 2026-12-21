// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import * as scanner from "@tauri-apps/plugin-barcode-scanner";
// The link's ticket vectors, which kleio-host's and the link's own tests read too.
import vectors from "../../../packages/kleio-link/tests/fixtures/tickets.json";
import { RemoteHostModal } from "./RemoteHostModal";
import { relTime } from "./relTime";
import { KleioBadge } from "./KleioBadge";
import { rememberThisMacHost } from "./host-name";
import { diagnoseLink, type Diagnosis } from "./connectionDiagnosis";
import { useHostReachWords } from "./hostReach";
import type { LinkStatus } from "./kleioLink";
import { NOT_A_TICKET } from "./pairTicket";
import { PAIR_STATE_POLL_MS } from "./PairingOffer";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  // The real one needs the Tauri bridge. This keeps its handler, for a test to call.
  Channel: class {
    onmessage: (message: unknown) => void;
    constructor(onmessage: (message: unknown) => void = () => {}) {
      this.onmessage = onmessage;
    }
  },
}));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn(async () => undefined) }));
// What the link check says (HostReachProvider in the app): nothing unless a test says so.
vi.mock("./hostReach", () => ({ useHostReachWords: vi.fn(() => null) }));
vi.mock("@tauri-apps/plugin-barcode-scanner", () => ({
  Format: { QRCode: "QR_CODE" },
  scan: vi.fn(),
  cancel: vi.fn(async () => undefined),
  checkPermissions: vi.fn(async () => "granted"),
  requestPermissions: vi.fn(async () => "granted"),
}));

const invokeMock = vi.mocked(invoke);

const REC = {
  baseUrl: "https://mac-mini-1.example.ts.net:8443",
  host: "mac-mini-1.example.ts.net",
  deviceId: "dev-self",
  label: "Laptop",
  admin: false,
  pairedAt: "2026-09-22T10:00:00Z",
};
const ACTIVE = {
  base: REC.baseUrl,
  host: REC.host,
  deviceId: REC.deviceId,
  label: REC.label,
  admin: false,
};

/** Route invoke() by command name; tests override individual commands. */
function routes(map: Record<string, (args?: Record<string, unknown>) => unknown>): void {
  invokeMock.mockImplementation(async (cmd, args) => {
    const fn = map[cmd];
    if (!fn) throw new Error(`unexpected invoke ${cmd}`);
    return fn(args as Record<string, unknown> | undefined);
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  vi.mocked(relaunch).mockClear();
});
afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("platform-ios");
  vi.useRealTimers();
});

describe("KleioBadge", () => {
  it("renders nothing in local mode and a short host name when remote", () => {
    const { container, rerender } = render(<KleioBadge active={null} onClick={() => {}} />);
    expect(container.firstChild).toBeNull();
    const onClick = vi.fn();
    rerender(<KleioBadge active={ACTIVE} onClick={onClick} />);
    const b = screen.getByRole("button", { name: /connected to kleio host/i });
    expect(b.textContent).toContain("on mac-mini-1");
    expect(b.className).not.toContain("is-away");
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("isn't green while the link check says the host is silent: the chat headline's state", () => {
    const NOW = Date.parse("2026-11-12T12:00:00Z");
    const verdict = (over: Partial<LinkStatus>, laptop: boolean): Diagnosis =>
      diagnoseLink(
        {
          link: {
            paired: true,
            active: true,
            running: true,
            error: null,
            host: ACTIVE.host,
            hostKey: "ab".repeat(32),
            relay: null,
            relayN0: true,
            refused: null,
            refusal: null,
            connected: false,
            dialling: false,
            unreached: null,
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
            ...over,
          },
          health: { state: "error", kleioDown: false },
          host: { os: "darwin", laptop },
          hostLabel: "mac-mini-1",
          device: "Mac",
          online: true,
        },
        NOW,
      );
    const silent = { unreached: { kind: "host-silent" as const, relays: [] } };

    // A laptop that's asleep, then a desktop host that's silent.
    for (const [laptop, headline] of [
      [true, "Kleio lives on mac-mini-1, which is asleep"],
      [false, "mac-mini-1 is asleep or offline"],
    ] as const) {
      vi.mocked(useHostReachWords).mockReturnValue(verdict(silent, laptop));
      render(<KleioBadge active={ACTIVE} onClick={() => {}} />);
      const b = screen.getByRole("button", { name: `Kleio host mac-mini-1: ${headline}` });
      expect(b.className).toContain("is-away");
      expect(b.getAttribute("title")).toMatch(new RegExp(`^${headline}\\. `));
      expect(b.textContent).toContain("on mac-mini-1");
      cleanup();
    }

    // Still redialling, or another cause: not the silent state, so no change here.
    vi.mocked(useHostReachWords).mockReturnValue(verdict({ dialling: true }, true));
    render(<KleioBadge active={ACTIVE} onClick={() => {}} />);
    const b = screen.getByRole("button", { name: /connected to kleio host/i });
    expect(b.className).not.toContain("is-away");
    vi.mocked(useHostReachWords).mockReturnValue(null);
  });

  it("never shows a host's key name: this Mac on the host's own Mac, your host elsewhere", () => {
    const HERE = "kleio-0742f22131e78015";
    const keyNamed = { ...ACTIVE, host: HERE };
    try {
      rememberThisMacHost(HERE);
      render(<KleioBadge active={keyNamed} onClick={() => {}} />);
      let b = screen.getByRole("button", { name: "Connected to this Mac" });
      expect(b.textContent).toContain("on this Mac");
      expect(b.getAttribute("title")).toMatch(/^Sessions run on this Mac as /);
      cleanup();
      // The iPhone, or another Mac, paired with that host.
      rememberThisMacHost(null);
      render(<KleioBadge active={keyNamed} onClick={() => {}} />);
      b = screen.getByRole("button", { name: "Connected to your host" });
      expect(b.textContent).toContain("on your host");
      expect(document.body.innerHTML).not.toContain("kleio-0742");
    } finally {
      rememberThisMacHost(null);
    }
  });
});

describe("RemoteHostModal — not paired", () => {
  it("pairs, then offers a restart; the token never touches React", async () => {
    let paired = false;
    routes({
      kleio_remote_status: () => ({ active: null, paired: paired ? REC : null }),
      kleio_pair: (args) => {
        expect(args).toEqual({
          baseUrl: "https://mac-mini-1.example.ts.net:8443",
          code: "ABC-DEF",
          label: "Laptop",
        });
        paired = true;
        return REC;
      },
      // A computer applies a pairing by relaunching.
      kleio_activate_pairing: () => "restart",
    });
    render(<RemoteHostModal onClose={() => {}} />);
    await screen.findByLabelText("Host URL");
    fireEvent.change(screen.getByLabelText("Host URL"), {
      target: { value: "https://mac-mini-1.example.ts.net:8443" },
    });
    fireEvent.change(screen.getByLabelText("Pair code"), { target: { value: "abc-def" } });
    fireEvent.change(screen.getByLabelText("This device's name"), { target: { value: "Laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    await screen.findByRole("status");
    expect(screen.getByRole("status").textContent).toMatch(/Restart Kleio to apply/);
    fireEvent.click(screen.getByRole("button", { name: "Restart now" }));
    expect(relaunch).toHaveBeenCalledOnce();
    // The pairing ticket (with token) is consumed in Rust; React only ever saw the record.
    expect(JSON.stringify(invokeMock.mock.results)).not.toMatch(/token/i);
  });

  it("on the iPhone, a pairing that switches on in place closes into the app", async () => {
    let paired = false;
    routes({
      kleio_remote_status: () => ({ active: null, paired: paired ? REC : null }),
      kleio_pair: () => {
        paired = true;
        return REC;
      },
      kleio_activate_pairing: () => "active",
    });
    const onClose = vi.fn();
    render(<RemoteHostModal onClose={onClose} />);
    await screen.findByLabelText("Host URL");
    fireEvent.change(screen.getByLabelText("Host URL"), {
      target: { value: "https://mac-mini-1.example.ts.net:8443" },
    });
    fireEvent.change(screen.getByLabelText("Pair code"), { target: { value: "abc-def" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("surfaces the host's error verbatim and stays on the form", async () => {
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_pair: () => {
        throw new Error("Code not recognised, or it expired. Mint a fresh one on the host.");
      },
    });
    render(<RemoteHostModal onClose={() => {}} />);
    await screen.findByLabelText("Host URL");
    fireEvent.change(screen.getByLabelText("Host URL"), { target: { value: "https://x:1" } });
    fireEvent.change(screen.getByLabelText("Pair code"), { target: { value: "ZZZZZZ" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Code not recognised/);
    expect((screen.getByRole("button", { name: "Pair" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});

describe("RemoteHostModal — pairing over the Kleio link (connection prototype)", () => {
  // `routes` turns away a command it doesn't list, as a Windows or Linux
  // build, which has no link, turns away the link's commands.
  const NO_LINK: LinkStatus = {
    paired: false,
    active: false,
    running: false,
    error: null,
    host: null,
    hostKey: null,
    relay: null,
    relayN0: false,
    refused: null,
    refusal: null,
    connected: false,
    dialling: false,
    unreached: null,
    lastReachedMs: null,
    path: null,
    pathAddr: null,
    pathN0: false,
    rateLimited: false,
    rttMs: null,
    connectedSinceMs: null,
    redials: 0,
    lastResumeMs: null,
    events: [],
    debugBuild: true,
  };
  const LINK_REC = { ...REC, baseUrl: "http://link.kleio.invalid" };
  const TICKET = JSON.stringify({
    v: 5,
    type: "kleio-pair",
    name: "mac-mini-1",
    key: "ab12cd34ef".padEnd(64, "0"),
    pair: "cd34ef56ab".padEnd(64, "0"),
    relays: ["https://euc1-1.relay.n0.iroh.link./", "n0"],
    code: "ABC-DEF",
  });
  const CHECKED = {
    name: "mac-mini-1",
    keyPrefix: "ab12cd34ef",
    relayHost: "euc1-1.relay.n0.iroh.link.",
    code: "ABC-DEF",
  };

  /** Opens the not-paired pane and waits for its question about the link. */
  async function openPane(onClose: () => void = () => {}): Promise<void> {
    render(<RemoteHostModal onClose={onClose} />);
    await screen.findAllByLabelText(/Host URL|Paste pairing text/);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("kleio_link_status"));
    await act(async () => {});
  }

  function paste(text: string): void {
    fireEvent.change(screen.getByLabelText(/Paste pairing text/), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Use pairing text" }));
  }

  it("after revocation can replace the pairing without first forgetting it or activating the old link", async () => {
    let paired = LINK_REC;
    const close = vi.fn();
    routes({
      kleio_remote_status: () => ({ active: ACTIVE, paired }),
      kleio_link_status: () => ({ ...NO_LINK, paired: true, active: true, refusal: "revoked" }),
      kleio_link_check_ticket: () => CHECKED,
      kleio_link_pair: () => {
        paired = { ...LINK_REC, deviceId: "replacement" };
        return paired;
      },
    });
    render(<RemoteHostModal recovery="revoked" onClose={close} />);
    await screen.findByLabelText(/Paste pairing text/);
    expect(screen.queryByText(/^Connected/)).toBeNull();
    paste(TICKET);
    await screen.findByText("ab12cd34ef…");
    expect(screen.queryByRole("button", { name: "Review previous pairing" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    expect(await screen.findByRole("button", { name: "Restart now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Forget host/ })).toBeNull();
    expect(screen.getByText("Not active until restart")).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === "kleio_forget")).toBe(false);
  });

  it("offers QR scanning on a revoked phone, with access to the old pairing on request", async () => {
    document.documentElement.classList.add("platform-ios");
    routes({
      kleio_remote_status: () => ({ active: ACTIVE, paired: REC }),
      kleio_link_status: () => ({ ...NO_LINK, debugBuild: false }),
    });
    render(<RemoteHostModal recovery="revoked" onClose={() => {}} />);
    expect(await screen.findByRole("button", { name: "Scan QR code" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review previous pairing" }));
    expect(screen.getByText("Pairing no longer accepted")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Forget host…" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pair again" }));
    expect(await screen.findByRole("button", { name: "Scan QR code" })).toBeTruthy();
  });

  it("without the link, the form is today's: no pairing text field", async () => {
    routes({ kleio_remote_status: () => ({ active: null, paired: null }) });
    await openPane();
    expect(screen.queryByLabelText(/Paste pairing text/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use pairing text" })).toBeNull();
  });

  it("on the Mac, a release build takes pasted pairing text, as no debug feature", async () => {
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_link_status: () => ({ ...NO_LINK, debugBuild: false }),
    });
    await openPane();
    expect(screen.getByLabelText("Paste pairing text")).toBeTruthy();
    expect(screen.queryByText("debug build")).toBeNull();
    expect(screen.getByText(/Show pairing code, then Copy pairing text/)).toBeTruthy();
    expect(screen.queryByLabelText("Host URL")).toBeNull();
    fireEvent.click(screen.getByText("Use a host address and code instead"));
    expect(screen.getByLabelText("Host URL")).toBeTruthy();
  });

  it("a pasted v2 ticket fills today's form, and pairs nothing by itself", async () => {
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_link_status: () => NO_LINK,
    });
    await openPane();
    paste(
      JSON.stringify({
        v: 2,
        type: "kleio-pair",
        baseUrl: "https://mac-mini-1.example.ts.net:8443",
        code: "ABC-DEF",
      }),
    );
    expect((screen.getByLabelText("Host URL") as HTMLInputElement).value).toBe(
      "https://mac-mini-1.example.ts.net:8443",
    );
    expect((screen.getByLabelText("Pair code") as HTMLInputElement).value).toBe("ABC-DEF");
    expect(screen.getByLabelText("Host URL")).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_link_check_ticket", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_pair", expect.anything());
  });

  it("text that isn't a ticket says so and fills nothing", async () => {
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_link_status: () => NO_LINK,
    });
    await openPane();
    paste("https://mac-mini-1.example.ts.net:8443 ABC-DEF");
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_A_TICKET);
    fireEvent.click(screen.getByText("Use a host address and code instead"));
    expect((screen.getByLabelText("Host URL") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Pair code") as HTMLInputElement).value).toBe("");
  });

  it.each([
    ["This QR code has expired", "expired"],
    ["Your host didn't allow this device", "declined"],
    ["Invalid code", "recognised"],
  ])("first-run pairing discards stale tickets: %s", async (reason, detail) => {
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_link_status: () => NO_LINK,
      kleio_link_check_ticket: () => CHECKED,
      kleio_link_pair: () => {
        throw new Error(`${reason}: ${TICKET}`);
      },
    });
    render(<RemoteHostModal firstRun onClose={vi.fn()} />);
    await screen.findByLabelText(/Paste pairing text/);
    paste(TICKET);
    fireEvent.click(await screen.findByRole("button", { name: "Request connection" }));
    expect((await screen.findByRole("alert")).textContent).toContain(detail);
    expect(document.body.textContent).not.toContain(TICKET);
    expect(screen.queryByText(CHECKED.code)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      ((await screen.findByLabelText(/Paste pairing text/)) as HTMLTextAreaElement).value,
    ).toBe("");
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === "kleio_link_pair")).toHaveLength(1);
  });

  it("first-run Escape cancels device approval without submitting the ticket twice", async () => {
    let rejectPair!: (reason: string) => void;
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_link_status: () => NO_LINK,
      kleio_link_check_ticket: () => CHECKED,
      kleio_link_pair: (args) => {
        (args?.onStage as Channel<unknown>).onmessage({ waiting: { deviceCode: "582 319" } });
        return new Promise((_, reject) => {
          rejectPair = reject;
        });
      },
      kleio_link_pair_cancel: () => rejectPair("Pairing was cancelled."),
    });
    const close = vi.fn();
    render(<RemoteHostModal firstRun onClose={close} />);
    await screen.findByLabelText(/Paste pairing text/);
    paste(TICKET);
    await screen.findByText(CHECKED.code);
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_link_pair", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Request connection" }));
    await screen.findByText("582 319");
    expect(screen.queryByText(CHECKED.code)).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await screen.findByLabelText(/Paste pairing text/);
    expect(invokeMock).toHaveBeenCalledWith("kleio_link_pair_cancel");
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === "kleio_link_pair")).toHaveLength(1);
    expect(close).not.toHaveBeenCalled();
  });

  it("a pasted link ticket shows the host to confirm, then pairs over the link", async () => {
    let paired = false;
    routes({
      kleio_remote_status: () => ({ active: null, paired: paired ? LINK_REC : null }),
      kleio_link_status: () => ({ ...NO_LINK, paired }),
      kleio_link_check_ticket: (args) => {
        expect(args).toEqual({ ticket: TICKET });
        return CHECKED;
      },
      kleio_link_pair: (args) => {
        expect(args).toEqual({ ticket: TICKET, label: "Laptop", onStage: expect.any(Channel) });
        paired = true;
        return LINK_REC;
      },
    });
    await openPane();
    paste(TICKET);
    await screen.findByText("ab12cd34ef…");
    expect(screen.getByText("mac-mini-1")).toBeTruthy();
    expect(screen.getByText("euc1-1.relay.n0.iroh.link.")).toBeTruthy();
    expect(screen.getByText("ABC-DEF")).toBeTruthy();
    // Nothing pairs until Pair is pressed, and the safe choice has focus. The
    // confirm step focuses it in an effect, which a busy machine can run a
    // beat after the step shows, so wait for it rather than assume it ran.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Back" })),
    );
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_link_pair", expect.anything());
    fireEvent.change(screen.getByLabelText("This device's name"), { target: { value: "Laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair" }));
    // On a computer it applies at the next launch, as a Tailscale pairing does.
    // (The confirm step has a status of its own, for its steps, until then.)
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/Restart Kleio to apply/),
    );
    // kleio_link_pair switches the pairing on itself.
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_activate_pairing");
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_pair", expect.anything());
  });

  it("on the iPhone, a link pairing that switches on in place closes into the app", async () => {
    let paired = false;
    routes({
      kleio_remote_status: () => ({ active: null, paired: paired ? LINK_REC : null }),
      kleio_link_status: () => ({ ...NO_LINK, paired, active: paired }),
      kleio_link_check_ticket: () => CHECKED,
      kleio_link_pair: () => {
        paired = true;
        return LINK_REC;
      },
    });
    const onClose = vi.fn();
    await openPane(onClose);
    paste(TICKET);
    fireEvent.click(await screen.findByRole("button", { name: "Pair" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("a link ticket the link refuses shows why and stays on the form", async () => {
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_link_status: () => NO_LINK,
      kleio_link_check_ticket: () => {
        throw new Error("This QR code's relay address isn't valid.");
      },
    });
    await openPane();
    paste(TICKET);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This QR code's relay address isn't valid.",
    );
    expect(screen.getByLabelText("Paste pairing text")).toBeTruthy();
  });

  describe("on the iPhone, Scan QR code", () => {
    beforeEach(() => {
      document.documentElement.classList.add("platform-ios");
      vi.mocked(scanner.checkPermissions).mockResolvedValue("granted");
      vi.mocked(scanner.requestPermissions).mockResolvedValue("granted");
    });
    afterEach(() => {
      document.documentElement.classList.remove("platform-ios", "kleio-scanning");
      vi.mocked(scanner.scan).mockReset();
    });

    it("isn't there without the link", async () => {
      routes({ kleio_remote_status: () => ({ active: null, paired: null }) });
      await openPane();
      expect(screen.queryByRole("button", { name: "Scan QR code" })).toBeNull();
    });

    it("isn't there on a computer", async () => {
      document.documentElement.classList.remove("platform-ios");
      routes({
        kleio_remote_status: () => ({ active: null, paired: null }),
        kleio_link_status: () => NO_LINK,
      });
      await openPane();
      expect(screen.queryByRole("button", { name: "Scan QR code" })).toBeNull();
    });

    it("takes pasted pairing text only in a debug build, which says so", async () => {
      let debugBuild = false;
      routes({
        kleio_remote_status: () => ({ active: null, paired: null }),
        kleio_link_status: () => ({ ...NO_LINK, debugBuild }),
      });
      await openPane();
      expect(screen.queryByLabelText(/Paste pairing text/)).toBeNull();
      cleanup();
      debugBuild = true;
      await openPane();
      expect(screen.getByLabelText(/Paste pairing text/)).toBeTruthy();
      expect(screen.getByText("debug build")).toBeTruthy();
      expect(screen.getByText(/in place of scanning its QR code/)).toBeTruthy();
    });

    it("scans QR codes only, then a link ticket goes to the confirm step", async () => {
      vi.mocked(scanner.scan).mockResolvedValue({
        content: TICKET,
        format: "QR_CODE" as scanner.Format,
        bounds: null,
      });
      routes({
        kleio_remote_status: () => ({ active: null, paired: null }),
        kleio_link_status: () => ({ ...NO_LINK, debugBuild: false }),
        kleio_link_check_ticket: (args) => {
          expect(args).toEqual({ ticket: TICKET });
          return CHECKED;
        },
      });
      await openPane();
      expect(
        screen.getByText(/Settings → Connection → Pair a device → Show pairing code/),
      ).toBeTruthy();
      expect(screen.getByLabelText(/Host URL/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
      await screen.findByText("ab12cd34ef…");
      expect(scanner.scan).toHaveBeenCalledWith({ formats: ["QR_CODE"], windowed: true });
      // A scan only reads the code: nothing pairs until Pair is pressed.
      expect(invokeMock).not.toHaveBeenCalledWith("kleio_link_pair", expect.anything());
      // The overlay clears the page's class in an effect, which a busy machine can
      // run a beat after the step this waited for shows, so wait for it too.
      await waitFor(() =>
        expect(document.documentElement.classList.contains("kleio-scanning")).toBe(false),
      );
    });

    it("a scanned v2 ticket fills the form", async () => {
      vi.mocked(scanner.scan).mockResolvedValue({
        content: JSON.stringify({
          v: 2,
          type: "kleio-pair",
          baseUrl: "https://mac-mini-1.example.ts.net:8443",
          code: "ABC-DEF",
        }),
        format: "QR_CODE" as scanner.Format,
        bounds: null,
      });
      routes({
        kleio_remote_status: () => ({ active: null, paired: null }),
        kleio_link_status: () => NO_LINK,
      });
      await openPane();
      fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
      await waitFor(() =>
        expect((screen.getByLabelText("Pair code") as HTMLInputElement).value).toBe("ABC-DEF"),
      );
      expect((screen.getByLabelText("Host URL") as HTMLInputElement).value).toBe(
        "https://mac-mini-1.example.ts.net:8443",
      );
    });

    it("a QR code that isn't a ticket says so and fills nothing", async () => {
      vi.mocked(scanner.scan).mockResolvedValue({
        content: "WIFI:S:home;T:WPA;P:secret;;",
        format: "QR_CODE" as scanner.Format,
        bounds: null,
      });
      routes({
        kleio_remote_status: () => ({ active: null, paired: null }),
        kleio_link_status: () => NO_LINK,
      });
      await openPane();
      fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
      expect((await screen.findByRole("alert")).textContent).toBe(NOT_A_TICKET);
      expect((screen.getByLabelText("Host URL") as HTMLInputElement).value).toBe("");
    });

    it("camera denied: says how to turn it on, scans nothing, keeps the form", async () => {
      vi.mocked(scanner.checkPermissions).mockResolvedValue("prompt");
      vi.mocked(scanner.requestPermissions).mockResolvedValue("denied");
      routes({
        kleio_remote_status: () => ({ active: null, paired: null }),
        kleio_link_status: () => NO_LINK,
      });
      await openPane();
      fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
      expect((await screen.findByRole("alert")).textContent).toMatch(
        /turn on Camera for Kleio in Settings, or type the details instead/,
      );
      expect(scanner.requestPermissions).toHaveBeenCalledOnce();
      expect(scanner.scan).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Host URL")).toBeTruthy();
    });

    it("Cancel closes the camera and leaves the form as it was", async () => {
      let reject: (e: unknown) => void = () => {};
      vi.mocked(scanner.scan).mockImplementation(
        () =>
          new Promise((_, no) => {
            reject = no;
          }),
      );
      vi.mocked(scanner.cancel).mockImplementation(async () => reject("cancelled"));
      routes({
        kleio_remote_status: () => ({ active: null, paired: null }),
        kleio_link_status: () => NO_LINK,
      });
      await openPane();
      fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
      const overlay = await screen.findByRole("dialog", { name: "Scan QR code" });
      // The overlay sets and clears the page's class in an effect, which can run a
      // beat after the overlay shows or goes, so wait for each.
      await waitFor(() =>
        expect(document.documentElement.classList.contains("kleio-scanning")).toBe(true),
      );
      fireEvent.click(within(overlay).getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Scan QR code" })).toBeNull(),
      );
      await waitFor(() =>
        expect(document.documentElement.classList.contains("kleio-scanning")).toBe(false),
      );
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Scan QR code" })).toBeTruthy();
    });
  });

  it("the host turning the code away shows on the confirm step, and Back returns", async () => {
    routes({
      kleio_remote_status: () => ({ active: null, paired: null }),
      kleio_link_status: () => NO_LINK,
      kleio_link_check_ticket: () => CHECKED,
      kleio_link_pair: () => {
        throw new Error(
          "This QR code was already used to pair a device. Show a new one on your host and scan that.",
        );
      },
    });
    await openPane();
    paste(TICKET);
    fireEvent.click(await screen.findByRole("button", { name: "Pair" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This QR code was already used to pair a device. Show a new one on your host and scan that.",
    );
    expect((screen.getByRole("button", { name: "Pair" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Paste pairing text")).toBeTruthy();
  });
});

describe("RemoteHostModal — paired", () => {
  it("reports the offline host accurately and still allows forgetting it", async () => {
    routes({ kleio_remote_status: () => ({ active: ACTIVE, paired: REC }) });
    render(<RemoteHostModal recovery="offline" onClose={() => {}} />);
    expect(await screen.findByText("Host unreachable")).toBeTruthy();
    expect(screen.queryByText(/^Connected/)).toBeNull();
    expect(screen.getByRole("button", { name: "Forget host…" })).toBeTruthy();
  });
  it("shows the host, no Devices tab for a non-admin, and forget needs a confirm", async () => {
    let paired: typeof REC | null = REC;
    routes({
      kleio_remote_status: () => ({ active: ACTIVE, paired }),
      kleio_forget: () => {
        paired = null;
        return { onHost: "removed" };
      },
    });
    render(<RemoteHostModal onClose={() => {}} />);
    await screen.findByText("Connected — sessions run on the host");
    expect(screen.queryByRole("tab", { name: "Devices" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Forget host…" }));
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === "kleio_forget")).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));
    fireEvent.click(screen.getByRole("button", { name: "Forget host" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("kleio_forget", {
        host: REC.host,
        deviceId: REC.deviceId,
      }),
    );
    await screen.findByRole("status");
    expect(screen.getByRole("status").textContent).toMatch(/You just forgot the host/);
  });
});

const [VECTOR] = vectors.good;
if (VECTOR === undefined) throw new Error("no ticket vectors");
/** A v4 ticket as kleio-host builds it, for pair code ABC-DEF. */
const TICKET = VECTOR.ticket;

describe("RemoteHostModal — admin", () => {
  const ADMIN_REC = { ...REC, admin: true };
  const ADMIN_ACTIVE = { ...ACTIVE, admin: true };
  const DEVICES = [
    {
      deviceId: "dev-self",
      label: "Laptop",
      created: "2026-09-22T10:00:00Z",
      lastSeen: null,
      revoked: false,
      admin: true,
    },
    {
      deviceId: "dev-phone",
      label: "Phone",
      created: "2026-09-22T10:00:00Z",
      lastSeen: "2026-09-22T10:05:00Z",
      revoked: false,
      admin: false,
    },
    {
      deviceId: "dev-old",
      label: "Old laptop",
      created: "2026-09-20T10:00:00Z",
      lastSeen: "2026-09-20T11:00:00Z",
      revoked: true,
      admin: false,
    },
  ];

  it("lists live devices, cannot revoke itself, revokes another after confirm, mints a code", async () => {
    let devices = DEVICES;
    let mintedAt = 0;
    routes({
      kleio_remote_status: () => ({ active: ADMIN_ACTIVE, paired: ADMIN_REC }),
      kleio_admin_state: () => ({
        unlocked: true,
        expiresAt: Date.now() + 60_000,
        available: true,
      }),
      kleio_devices: () => devices,
      kleio_revoke: (args) => {
        expect(args).toEqual({ deviceId: "dev-phone" });
        devices = devices.map((d) => (d.deviceId === "dev-phone" ? { ...d, revoked: true } : d));
        return devices;
      },
      kleio_offer: (args) => {
        expect(args).toEqual({ admin: true });
        // Epoch ms, as the host sends it (Rust passes it through as a u64).
        mintedAt = Date.now() + 5 * 60_000;
        return {
          offerId: "admin-1",
          display: "ABC-DEF",
          expiresAt: mintedAt,
          admin: true,
          ticket: TICKET,
          ticketError: null,
        };
      },
      kleio_pair_state: () => ({
        active: true,
        expiresAt: mintedAt,
        redeemed: false,
        admin: true,
        claim: null,
      }),
      kleio_pair_cancel: () => null,
    });
    render(<RemoteHostModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Devices" }));
    await screen.findByText("Phone");
    // Removed devices and raw device ids stay out of the list.
    expect(screen.queryByText("Old laptop")).toBeNull();
    expect(screen.queryByText("dev-phone")).toBeNull();
    // Plain-words activity: last seen, or when it paired if never seen.
    expect(screen.getByText(/^Active \d/)).toBeDefined();
    expect(screen.getByText(/^Paired \d/)).toBeDefined();
    // This Mac can't revoke itself: its row has no buttons at all.
    const selfRow = screen.getByText("Laptop").closest("li");
    expect(selfRow).not.toBeNull();
    expect(selfRow?.querySelector("button")).toBeNull();
    // Another device: confirm first, with focus on the safe choice.
    fireEvent.click(screen.getByRole("button", { name: "Revoke this device: Phone" }));
    expect(screen.getByText(/Revoke Phone.*won’t erase copies.*pair again/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    const ask = screen.getByRole("button", { name: "Revoke this device: Phone" });
    expect(document.activeElement).toBe(ask);
    fireEvent.click(ask);
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_revoke", expect.anything());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await screen.findByText("Phone revoked.");
    expect(invokeMock).toHaveBeenCalledWith("kleio_revoke", { deviceId: "dev-phone" });
    expect(screen.queryByText("Phone")).toBeNull();
    // Its button went with the row; focus comes back to the dialog. The modal
    // restores it in an effect, which a busy CI machine can run a beat after
    // the message shows, so wait for it rather than assume it already ran.
    await waitFor(() =>
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true),
    );
    // Mint an admin code: the link's QR code and pairing text, as in Settings.
    const toggle = screen.getByRole("button", { name: "Pair another device" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Show pairing code" })).toBeNull();
    fireEvent.click(toggle);
    const next = () => within(screen.getByRole("group", { name: "Next device" }));
    expect(next().getByText("Standard access, not admin")).toBeTruthy();
    expect(next().queryByText(/grant admin access when pairing/)).toBeNull();
    fireEvent.click(next().getByLabelText("Grant admin access to the next device I pair"));
    expect(next().queryByText("Standard access, not admin")).toBeNull();
    expect(next().getByText(/grant admin access when pairing.*service keys/)).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByRole("group", { name: "Next device" })).toBeNull();
    fireEvent.click(toggle);
    expect((next().getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(next().getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Show pairing code" }));
    await screen.findByRole("img", { name: "Pairing QR code for pair code ABC-DEF" });
    expect(screen.queryByLabelText("Pairing text, for a Mac")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show pairing text" }));
    expect(screen.getByLabelText("Pairing text, for a Mac")).toHaveProperty("value", TICKET);
    expect(screen.getByText(/^Works once · pairs an admin · expires in [45]:\d\d$/)).toBeDefined();
    // A screen reader hears the new code once, and not the countdown.
    expect(screen.getByText("Pair code ABC-DEF is ready.").getAttribute("role")).toBe("status");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("img", { name: /^Pairing QR code/ })).toBeNull();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    // Done takes the code away on the host, so no device waits on it.
    await waitFor(() =>
      expect(invokeMock.mock.calls.map(([cmd]) => cmd)).toContain("kleio_pair_cancel"),
    );
  });

  describe("a code on show is taken away", () => {
    /** Routes for an unlocked admin whose live code is the one minted, and
     *  the order the code was taken away and the admin locked in. */
    function minted(): { said: string[] } {
      const said: string[] = [];
      let expiresAt = 0;
      routes({
        kleio_remote_status: () => ({ active: ADMIN_ACTIVE, paired: ADMIN_REC }),
        kleio_admin_state: () => ({
          unlocked: true,
          expiresAt: Date.now() + 60_000,
          available: true,
        }),
        kleio_devices: () => DEVICES,
        kleio_offer: () => {
          expiresAt = Date.now() + 5 * 60_000;
          return {
            offerId: "offer-1",
            display: "ABC-DEF",
            expiresAt,
            admin: false,
            ticket: TICKET,
            ticketError: null,
          };
        },
        kleio_pair_state: () => ({
          active: true,
          expiresAt,
          redeemed: false,
          admin: false,
          claim: null,
        }),
        kleio_pair_cancel: () => {
          said.push("cancel");
          return null;
        },
        kleio_admin_lock: () => {
          said.push("lock");
          return null;
        },
      });
      return { said };
    }

    async function showCode(): Promise<void> {
      fireEvent.click(await screen.findByRole("tab", { name: "Devices" }));
      await screen.findByText("Phone");
      fireEvent.click(screen.getByRole("button", { name: "Pair another device" }));
      fireEvent.click(screen.getByRole("button", { name: "Show pairing code" }));
      await screen.findByRole("img", { name: "Pairing QR code for pair code ABC-DEF" });
    }

    it("by Lock, before the admin locks", async () => {
      const { said } = minted();
      render(<RemoteHostModal onClose={() => {}} />);
      await showCode();
      fireEvent.click(screen.getByRole("button", { name: "Lock" }));
      await waitFor(() => expect(said).toEqual(["cancel", "lock"]));
      expect(screen.queryByRole("img", { name: /^Pairing QR code/ })).toBeNull();
    });

    it("by leaving the Devices tab", async () => {
      const { said } = minted();
      render(<RemoteHostModal onClose={() => {}} />);
      await showCode();
      fireEvent.click(screen.getByRole("tab", { name: "Host" }));
      await waitFor(() => expect(said).toEqual(["cancel"]));
    });

    it("by closing the pane", async () => {
      const { said } = minted();
      const view = render(<RemoteHostModal onClose={() => {}} />);
      await showCode();
      view.unmount();
      await waitFor(() => expect(said).toEqual(["cancel"]));
    });
  });

  it("lists a device that pairs from Show pairing code at once, with no reopening the pane", async () => {
    // The code's checks run on a clock the test moves.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const SAM = {
      deviceId: "dev-sam",
      label: "Sam's iPhone",
      created: new Date().toISOString(),
      lastSeen: null,
      revoked: false,
      admin: false,
    };
    let paired = false;
    let expiresAt = 0;
    routes({
      kleio_remote_status: () => ({ active: ADMIN_ACTIVE, paired: ADMIN_REC }),
      kleio_admin_state: () => ({
        unlocked: true,
        expiresAt: Date.now() + 60_000,
        available: true,
      }),
      kleio_devices: () => (paired ? [...DEVICES, SAM] : DEVICES),
      kleio_offer: () => {
        expiresAt = Date.now() + 5 * 60_000;
        return { display: "ABC-DEF", expiresAt, admin: false, ticket: TICKET, ticketError: null };
      },
      kleio_pair_state: () => ({
        active: true,
        expiresAt,
        redeemed: paired,
        admin: false,
        claim: paired
          ? {
              label: "Sam's iPhone",
              deviceCode: "3F9 AC2",
              at: Date.now(),
              contested: false,
              allowed: true,
            }
          : null,
      }),
    });
    render(<RemoteHostModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Devices" }));
    await screen.findByText("Phone");
    fireEvent.click(screen.getByRole("button", { name: "Pair another device" }));
    fireEvent.click(screen.getByRole("button", { name: "Show pairing code" }));
    await screen.findByRole("img", { name: "Pairing QR code for pair code ABC-DEF" });
    expect(screen.queryByText("Sam's iPhone")).toBeNull();
    // Sam's iPhone pairs with the code, and the code's next check sees it.
    paired = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PAIR_STATE_POLL_MS);
    });
    expect(await screen.findByText("Sam's iPhone")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Pair another device" }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(document.activeElement).toBe(screen.getByRole("list", { name: "Paired devices" }));
    expect(invokeMock).toHaveBeenCalledWith("kleio_devices", { quiet: true });
    expect(screen.queryByRole("img", { name: /^Pairing QR code/ })).toBeNull();
    // The list was asked for twice: when the tab opened, and after the pairing.
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === "kleio_devices")).toHaveLength(2);
  });

  it("marks a device paired this week New, but never itself", async () => {
    const DAY = 24 * 60 * 60_000;
    const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
    routes({
      kleio_remote_status: () => ({ active: ADMIN_ACTIVE, paired: ADMIN_REC }),
      kleio_admin_state: () => ({
        unlocked: true,
        expiresAt: Date.now() + 60_000,
        available: true,
      }),
      kleio_devices: () => [
        {
          deviceId: "dev-self",
          label: "Laptop",
          created: ago(60_000),
          lastSeen: null,
          revoked: false,
          admin: true,
        },
        {
          deviceId: "dev-new",
          label: "Sam's iPad",
          created: ago(6 * DAY),
          lastSeen: ago(60_000),
          revoked: false,
          admin: false,
        },
        {
          deviceId: "dev-phone",
          label: "Phone",
          created: ago(8 * DAY),
          lastSeen: ago(60_000),
          revoked: false,
          admin: false,
        },
      ],
    });
    render(<RemoteHostModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Devices" }));
    const row = (label: string): HTMLElement => {
      const li = screen.getByText(label).closest("li");
      if (!li) throw new Error(`no row for ${label}`);
      return li;
    };
    await screen.findByText("Sam's iPad");
    expect(within(row("Sam's iPad")).getByText("New")).toBeDefined();
    expect(within(row("Phone")).queryByText("New")).toBeNull();
    expect(within(row("Laptop")).queryByText("New")).toBeNull();
    expect(within(row("Laptop")).getByText("This Mac")).toBeDefined();
  });

  it("opens on Devices when asked, as New device paired's Review devices does", async () => {
    routes({
      kleio_remote_status: () => ({ active: ADMIN_ACTIVE, paired: ADMIN_REC }),
      kleio_admin_state: () => ({
        unlocked: true,
        expiresAt: Date.now() + 60_000,
        available: true,
      }),
      kleio_devices: () => DEVICES,
    });
    render(<RemoteHostModal initialTab="devices" onClose={() => {}} />);
    await screen.findByText("Phone");
    expect(screen.getByRole("tab", { name: "Devices" }).getAttribute("aria-selected")).toBe("true");
  });

  it("explains a legacy authentication refusal without assuming Touch ID", async () => {
    routes({
      kleio_remote_status: () => ({ active: ADMIN_ACTIVE, paired: ADMIN_REC }),
      kleio_admin_state: () => ({ unlocked: false, expiresAt: null, available: true }),
      kleio_devices: () => {
        throw new Error("denied:denied");
      },
    });
    render(<RemoteHostModal onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Devices" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Authentication was cancelled or failed. Try again.");
  });
});

describe("relTime", () => {
  it("formats past and future", () => {
    const now = Date.parse("2026-09-22T12:00:00Z");
    expect(relTime("2026-09-22T11:57:00Z", now)).toBe("3 min ago");
    expect(relTime("2026-09-22T12:04:10Z", now)).toBe("in 4 min");
    expect(relTime("2026-09-20T12:00:00Z", now)).toBe("2 d ago");
    expect(relTime("garbage", now)).toBe("garbage");
  });
});
