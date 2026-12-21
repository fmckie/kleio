// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { KleioGate } from "./KleioGate";
import type { LinkStatus } from "./kleioLink";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./LazyRemoteHostModal", () => ({
  RemoteHostModal: ({ onClose, recovery }: { onClose: () => void; recovery?: string }) => (
    <div role="dialog" aria-label="Pair" data-recovery={recovery}>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));
vi.mock("./LazyWhereKleioLives", () => import("./WhereKleioLives"));
const invokeMock = vi.mocked(invoke);

const ACTIVE = {
  base: "https://mini.test:8443",
  host: "mini.test",
  deviceId: "d1",
  label: "Laptop",
  admin: true,
};

function answer(status: unknown, health: () => Promise<unknown>): void {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "kleio_remote_status") return status;
    if (cmd === "kleio_api") return health();
    throw new Error(`unexpected ${cmd}`);
  });
}

/** As `answer`, for a launch on Kleio's link: `link` is what the link says. */
function answerOverLink(health: () => Promise<unknown>, link: Partial<LinkStatus>): void {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "kleio_remote_status")
      return { active: { ...ACTIVE, base: "http://link.kleio.invalid" }, paired: null };
    if (cmd === "kleio_api") return health();
    if (cmd === "kleio_link_status") return linkStatus(link);
    throw new Error(`unexpected ${cmd}`);
  });
}

/** The link in use, with no connection open; `over` replaces fields. */
function linkStatus(over: Partial<LinkStatus>): LinkStatus {
  return {
    paired: true,
    active: true,
    running: true,
    error: null,
    host: ACTIVE.host,
    hostKey: "ab".repeat(32),
    relay: "https://euc1-1.relay.n0.iroh.link./",
    relayN0: true,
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
    debugBuild: false,
    ...over,
  };
}

const probes = (): number => invokeMock.mock.calls.filter(([cmd]) => cmd === "kleio_api").length;

afterEach(() => {
  cleanup();
  invokeMock.mockReset();
  localStorage.clear();
  document.documentElement.classList.remove(
    "platform-macos",
    "platform-ios",
    "platform-windows",
    "platform-linux",
  );
});

describe("KleioGate", () => {
  it("never opens the app unpaired: shows the connect screen", async () => {
    answer({ active: null, paired: null }, async () => ({ status: 200 }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("Connect to your host")).toBeDefined();
    // Over Kleio's link or Tailscale: it doesn't say which.
    expect(screen.queryByText(/Tailscale/)).toBeNull();
    expect(screen.queryByText("the app")).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_api", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Pair with your host" }));
    expect(screen.getByRole("dialog", { name: "Pair" })).toBeDefined();
  });

  it("opens the app once paired and the Mac mini answers", async () => {
    answer({ active: ACTIVE, paired: null }, async () => ({ status: 200 }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("the app")).toBeDefined();
    expect(invokeMock).toHaveBeenCalledWith("kleio_api", {
      method: "GET",
      path: "/kleio/health",
    });
  });

  it("keeps the restart step after closing a completed host change instead of retrying the old host", async () => {
    let paired = { ...ACTIVE, deviceId: ACTIVE.deviceId };
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "kleio_remote_status") return { active: ACTIVE, paired };
      throw new Error("offline");
    });
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Connection settings" }));
    paired = { ...ACTIVE, deviceId: "new" };
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("button", { name: "Restart now" })).toBeTruthy();
    expect(screen.queryByText("Can't reach your host")).toBeNull();
    expect(probes()).toBe(1);
  });

  it("says when the Mac mini can't be reached, and retries", async () => {
    let up = false;
    answer({ active: ACTIVE, paired: null }, async () => {
      if (!up) throw new Error("offline");
      return { status: 200 };
    });
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("Can't reach your host")).toBeDefined();
    expect(screen.queryByText("the app")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connection settings" }));
    expect(screen.getByRole("dialog", { name: "Pair" }).dataset.recovery).toBe("offline");
    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("the app")).toBeDefined());
  });
});

describe("KleioGate over Kleio's link", () => {
  it("says why it can't reach the host, and tries again by itself", async () => {
    let up = false;
    answerOverLink(
      async () => {
        if (!up) throw new Error("connection closed before message completed");
        return { status: 200 };
      },
      { unreached: { kind: "host-silent", relays: [] }, lastReachedMs: Date.now() - 3 * 60_000 },
    );
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByRole("heading", { name: "mini is asleep or offline" })).toBeDefined();
    expect(screen.getByText("Last reached 3 min ago.")).toBeDefined();
    expect(screen.queryByText(/Tailscale/)).toBeNull();
    // No tap needed: it checks again after a second.
    up = true;
    await waitFor(() => expect(screen.getByText("the app")).toBeDefined());
  });

  it("says Kleio isn't running when the host's link answers for it", async () => {
    answerOverLink(async () => ({ status: 502, body: { error: "kleio_down" } }), {
      connected: true,
      path: "relay",
      pathN0: true,
    });
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(
      await screen.findByRole("heading", { name: "Kleio on mini isn't running" }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("asks a device the host removed to pair again, and doesn't keep trying", async () => {
    answerOverLink(
      async () => {
        throw new Error("connection closed before message completed");
      },
      {
        refusal: "revoked",
        refused: "This device was removed from your host. Pair it again to use it.",
      },
    );
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByRole("heading", { name: "mini removed this Mac" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    const before = probes();
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(probes()).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Pair again" }));
    expect(screen.getByRole("dialog", { name: "Pair" }).dataset.recovery).toBe("revoked");
  });
});

describe("KleioGate on a Mac", () => {
  /** As `answer`, with the update check answering too. */
  function answerMac(status: unknown, health: () => Promise<unknown>): void {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "kleio_remote_status") return status;
      if (cmd === "kleio_api") return health();
      if (cmd === "kleio_host_update") return "upToDate";
      if (cmd === "kleio_this_mac_kind") return "laptop";
      throw new Error(`unexpected ${cmd}`);
    });
  }
  const updates = (): number =>
    invokeMock.mock.calls.filter(([cmd]) => cmd === "kleio_host_update").length;

  it("never requests host deployment in an isolated session", async () => {
    vi.stubEnv("KLEIO_ISOLATED", "1");
    try {
      document.documentElement.classList.add("platform-macos");
      answerMac({ active: ACTIVE, paired: null }, async () => ({ status: 200 }));
      render(
        <KleioGate>
          <p>isolated app</p>
        </KleioGate>,
      );
      expect(await screen.findByText("isolated app")).toBeDefined();
      expect(updates()).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("asks where Kleio should live when it isn't paired", async () => {
    document.documentElement.classList.add("platform-macos");
    answerMac({ active: null, paired: null }, async () => ({ status: 200 }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByRole("button", { name: "Get started on this Mac" })).toBeDefined();
    expect(screen.getByText(/No other device needed/)).toBeDefined();
    expect(screen.queryByText("Connect to your host")).toBeNull();
    expect(screen.queryByText("the app")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect to another Mac" }));
    expect(screen.getByRole("dialog", { name: "Pair" })).toBeDefined();
    expect(updates()).toBe(0);
  });

  it("never asks on the iPhone, which keeps the connect screen", async () => {
    document.documentElement.classList.add("platform-ios");
    answerMac({ active: null, paired: null }, async () => ({ status: 200 }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("Connect to your host")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Your AI. Your rules. Anywhere." })).toBeNull();
    // Its card as it was, and nothing opens until it's tapped.
    expect(
      screen.getByText(
        "Kleio runs on your host. Pair this iPhone once and Kleio opens straight into your conversations, specialists and apps.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_this_mac_kind");
    fireEvent.click(screen.getByRole("button", { name: "Pair with your host" }));
    expect(screen.getByRole("dialog", { name: "Pair" })).toBeDefined();
  });

  it("never asks a Mac that's paired, whether its host answers or not", async () => {
    document.documentElement.classList.add("platform-macos");
    answerMac({ active: ACTIVE, paired: null }, async () => ({ status: 200 }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("the app")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Your AI. Your rules. Anywhere." })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    answerMac({ active: ACTIVE, paired: null }, async () => {
      throw new Error("offline");
    });
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("Can't reach your host")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Your AI. Your rules. Anywhere." })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith("kleio_this_mac_kind");
  });

  it("keeps Finish connecting for a pairing that isn't switched on yet", async () => {
    document.documentElement.classList.add("platform-macos");
    answerMac({ active: null, paired: { ...ACTIVE, pairedAt: "x" } }, async () => ({
      status: 200,
    }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("Connect to your host")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Your AI. Your rules. Anywhere." })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Finish connecting" }));
    expect(screen.getByRole("dialog", { name: "Pair" })).toBeDefined();
  });

  it.each(["off", "holding", "unavailable", "unknown"])(
    "leaves the host running when the engine reports %s",
    async (keepAwake) => {
      document.documentElement.classList.add("platform-macos");
      answerMac({ active: ACTIVE, paired: null }, async () => ({
        status: 200,
        body: { keepAwake },
      }));
      render(
        <KleioGate>
          <p>the app</p>
        </KleioGate>,
      );
      await screen.findByText("the app");
      await waitFor(() =>
        expect(invokeMock).toHaveBeenCalledWith(
          "kleio_api",
          expect.objectContaining({ path: "/kleio/host" }),
        ),
      );
      expect(updates()).toBe(0);
    },
  );

  it("checks for a host update once, after the host answers", async () => {
    document.documentElement.classList.add("platform-macos");
    let up = false;
    answerMac({ active: ACTIVE, paired: null }, async () => {
      if (!up) throw new Error("offline");
      return { status: 200, body: { keepAwake: "idle" } };
    });
    const { rerender } = render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("Can't reach your host")).toBeDefined();
    expect(updates()).toBe(0);
    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("the app")).toBeDefined());
    await waitFor(() => expect(updates()).toBe(1));
    rerender(
      <KleioGate>
        <p>the app again</p>
      </KleioGate>,
    );
    expect(await screen.findByText("the app again")).toBeDefined();
    expect(updates()).toBe(1);
  });

  it("never checks for one off a Mac", async () => {
    for (const platform of ["platform-ios", null]) {
      if (platform) document.documentElement.classList.add(platform);
      answerMac({ active: ACTIVE, paired: null }, async () => ({ status: 200 }));
      render(
        <KleioGate>
          <p>the app</p>
        </KleioGate>,
      );
      expect(await screen.findByText("the app")).toBeDefined();
      cleanup();
      document.documentElement.classList.remove("platform-ios");
    }
    expect(updates()).toBe(0);
  });
});

describe("KleioGate on Windows and Linux", () => {
  for (const platform of ["platform-windows", "platform-linux"] as const) {
    it(`opens the pairing window at once when never paired, and says "this computer" (${platform})`, async () => {
      document.documentElement.classList.add(platform);
      answer({ active: null, paired: null }, async () => ({ status: 200 }));
      render(
        <KleioGate>
          <p>the app</p>
        </KleioGate>,
      );
      // No click: the pairing window is there with the card behind it.
      expect(await screen.findByRole("dialog", { name: "Pair" })).toBeDefined();
      expect(
        screen.getByText(
          "Kleio runs on your host. Pair this computer once and Kleio opens straight into your conversations, specialists and apps.",
        ),
      ).toBeDefined();
      expect(screen.queryByText(/this Mac/)).toBeNull();
      expect(screen.queryByText("the app")).toBeNull();
      // Nothing to choose, and nothing asked about the kind of computer.
      expect(screen.queryByRole("heading", { name: "Your AI. Your rules. Anywhere." })).toBeNull();
      expect(invokeMock.mock.calls.map(([cmd]) => cmd)).not.toContain("kleio_this_mac_kind");
      expect(invokeMock.mock.calls.map(([cmd]) => cmd)).not.toContain("kleio_host_update");

      // Closed, it stays closed, and the card's button opens it again.
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(await screen.findByText("Connect to your host")).toBeDefined();
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Pair with your host" }));
      expect(screen.getByRole("dialog", { name: "Pair" })).toBeDefined();
    });
  }

  it("doesn't open it for a pairing that isn't switched on yet, or once paired", async () => {
    document.documentElement.classList.add("platform-windows");
    answer({ active: null, paired: { ...ACTIVE, pairedAt: "x" } }, async () => ({ status: 200 }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByRole("button", { name: "Finish connecting" })).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    answer({ active: ACTIVE, paired: null }, async () => ({ status: 200 }));
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("the app")).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says this computer when its host can't be reached", async () => {
    document.documentElement.classList.add("platform-linux");
    answer({ active: ACTIVE, paired: null }, async () => {
      throw new Error("offline");
    });
    render(
      <KleioGate>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("Can't reach your host")).toBeDefined();
    expect(
      screen.getByText(
        "Make sure Tailscale is on, on this computer and on the host, and that it is awake.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Mac setup recovery", () => {
  it("waits for saved connections and never treats a failed read as unpaired", async () => {
    document.documentElement.classList.add("platform-macos");
    let reject!: (error: Error) => void;
    invokeMock.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    render(<KleioGate>ready</KleioGate>);
    expect(screen.getByRole("status").textContent).toBe("Connecting…");
    expect(screen.queryByRole("button")).toBeNull();
    reject(new Error("private detail"));
    expect((await screen.findByRole("alert")).textContent).not.toContain("private detail");
    answer({ active: ACTIVE, paired: ACTIVE }, async () => ({ status: 200 }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("ready")).toBeDefined();
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).not.toContain("kleio_host_install");
  });

  it("offers confirmed re-pairing without clearing an unreadable saved connection", async () => {
    document.documentElement.classList.add("platform-macos");
    answer({ active: null, paired: null, setupRecovery: "unreadable" }, async () => ({
      status: 200,
    }));
    render(<KleioGate>ready</KleioGate>);
    fireEvent.click(await screen.findByRole("button", { name: "Pair again" }));
    expect(screen.getByRole("dialog", { name: "Pair this Mac again?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pair again" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue to pairing" }));
    expect(screen.getByRole("dialog", { name: "Pair" })).toBeTruthy();
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).toEqual(["kleio_remote_status"]);
  });

  it("resumes an interrupted pairing without installing or pairing on launch", async () => {
    document.documentElement.classList.add("platform-macos");
    answer({ active: null, paired: null, setupRecovery: "connect" }, async () => ({ status: 200 }));
    render(<KleioGate>ready</KleioGate>);
    expect(await screen.findByText(/Finish connecting this Mac/)).toBeDefined();
    expect(screen.queryByText("Get started on this Mac")).toBeNull();
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).not.toContain("kleio_this_mac_pair");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).toContain("kleio_this_mac_pair");
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).not.toContain("kleio_host_install");
    await screen.findByRole("alert");
  });
});

describe("local launch acknowledgement", () => {
  it.each([200, 503])("waits for the health check and rendered outcome (%i)", async (status) => {
    let finish!: (result: { status: number }) => void;
    const response = new Promise<{ status: number }>((resolve) => {
      finish = resolve;
    });
    answer({ active: ACTIVE, paired: null }, () => response);
    render(
      <KleioGate ready={<span>ready</span>}>
        <p>the app</p>
      </KleioGate>,
    );
    expect(screen.queryByText("ready")).toBeNull();
    await waitFor(() => expect(probes()).toBe(1));
    expect(screen.queryByText("ready")).toBeNull();
    finish({ status });
    expect(await screen.findByText("ready")).toBeDefined();
    expect(screen.getByText(status === 200 ? "the app" : "Can't reach your host")).toBeDefined();
  });
  it("allows a settled pairing screen without a reachable host", async () => {
    answer({ active: null, paired: null }, async () => ({ status: 503 }));
    render(
      <KleioGate ready={<span>ready</span>}>
        <p>the app</p>
      </KleioGate>,
    );
    expect(await screen.findByText("ready")).toBeDefined();
    expect(screen.getByText("Connect to your host")).toBeDefined();
    expect(screen.queryByText("the app")).toBeNull();
  });
});
