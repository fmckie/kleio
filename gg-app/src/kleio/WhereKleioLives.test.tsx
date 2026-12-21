// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { REOPEN_WAIT_MS, WhereKleioLives } from "./WhereKleioLives";
import { OFFLINE, type InstallStep, type MacKind, type SetupError } from "./thisMac";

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
const invokeMock = vi.mocked(invoke);
const relaunchMock = vi.mocked(relaunch);

const LAPTOP_LINE = "Keep the lid open while Kleio works.";
const DESKTOP_LINE =
  "Kleio installs a background service. It starts at login and runs after you quit. Work pauses when this Mac sleeps.";
const MAYBE_LAPTOP_LINE = "On a laptop, keep the lid open.";
const MINUTE_LINE = "This can take a minute.";
const PORT_BUSY = "Another app on this Mac is using port 8443, which Kleio normally uses.";
// host_install.rs's own words for Cancel.
const CANCELLED: SetupError = { kind: "cancelled", message: "Setting up this Mac was cancelled." };

type Tell = (step: InstallStep) => void;

interface Host {
  install: (tell: Tell) => Promise<unknown>;
  pair: () => Promise<unknown>;
  /** Cancel reached the host. */
  cancel: () => void;
  abandon: () => Promise<boolean>;
}

const installs: Host["install"] = async (tell) => {
  tell("copying");
  tell("starting");
  tell("checking");
  return { version: "2.3.0+abc" };
};

/**
 * Answers as the app does: the kind of Mac, then the install (which tells
 * each step through its channel), the pairing, Cancel and backing out, as
 * the test says.
 */
function answer(kind: MacKind, host: Partial<Host> = {}): void {
  const all: Host = {
    install: installs,
    pair: async () => ({ host: "this-mac", admin: true }),
    cancel: () => {},
    abandon: async () => false,
    ...host,
  };
  invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === "kleio_this_mac_kind") return kind;
    if (cmd === "kleio_host_install") {
      const channel = (args as { onStep: { onmessage: Tell } }).onStep;
      return all.install((step) => channel.onmessage(step));
    }
    if (cmd === "kleio_this_mac_pair") return all.pair();
    if (cmd === "kleio_host_install_cancel") return all.cancel();
    if (cmd === "kleio_this_mac_abandon") return all.abandon();
    throw new Error(`unexpected ${cmd}`);
  });
}

const calls = (cmd: string): number => invokeMock.mock.calls.filter(([c]) => c === cmd).length;

/** The run each call of `cmd` named. */
const runs = (cmd: string): unknown[] =>
  invokeMock.mock.calls.filter(([c]) => c === cmd).map(([, args]) => (args as { run: number }).run);

function online(on: boolean): void {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => on });
}

/** Each step's words and its mark, in order. */
function steps(): string[] {
  return within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((li) => li.textContent ?? "");
}

const buttons = (): string[] =>
  screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");

function setUp(): void {
  fireEvent.click(screen.getByRole("button", { name: "Get started on this Mac" }));
}

const choosing = (): Promise<HTMLElement> =>
  screen.findByRole("heading", { name: "Your AI. Your rules. Anywhere." });
const finished = (): Promise<HTMLElement> =>
  screen.findByRole("heading", { name: "Kleio is set up on this Mac" });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  invokeMock.mockReset();
  relaunchMock.mockReset();
  relaunchMock.mockImplementation(async () => undefined);
  online(true);
});

describe("WhereKleioLives", () => {
  for (const kind of ["laptop", "desktop", "unknown"] as const) {
    it(`offers this Mac first, then a host you already have, and nothing else (${kind})`, async () => {
      answer(kind);
      render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
      expect(await choosing()).toBeDefined();
      expect(buttons()).toEqual([
        "Get started on this Mac",
        "Connect to another Mac",
        "Setup help",
      ]);
      expect(
        screen
          .getByRole("button", { name: "Get started on this Mac" })
          .classList.contains("btn-primary"),
      ).toBe(true);
      expect(screen.getByText(DESKTOP_LINE)).toBeDefined();
      expect(document.querySelectorAll(".btn-primary")).toHaveLength(1);
      expect(calls("kleio_host_install")).toBe(0);
      expect(screen.queryByText(/buy|server|cloud/i)).toBeNull();
      await screen.findByText(kind === "laptop" ? LAPTOP_LINE : DESKTOP_LINE);
    });
  }

  it("explains where chats live and how to reconnect without starting setup", async () => {
    answer("desktop");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    await choosing();
    expect(screen.getByText(/This Mac saves your chats/).textContent).toContain("admin");
    expect(screen.getByText(/n0 helps/).textContent).toContain("IP addresses");
    fireEvent.click(screen.getByRole("button", { name: "Setup help" }));
    expect(screen.getByText(/Your host is the Mac/)).toBeTruthy();
    expect(screen.getByText(/Kleio will retry automatically/)).toBeTruthy();
    expect(screen.getByText(/online provider receives/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(calls("kleio_host_install")).toBe(0);
  });

  it("explains sleep and the benefit of a separate host", async () => {
    answer("laptop");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    expect(await screen.findByText(LAPTOP_LINE)).toBeDefined();
    expect(screen.getByText("Connect to another Mac")).toBeDefined();
    expect(screen.getByText(DESKTOP_LINE)).toBeDefined();
    expect(screen.queryByText(MAYBE_LAPTOP_LINE)).toBeNull();
    cleanup();
    answer("desktop");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    expect(await screen.findByText(DESKTOP_LINE)).toBeDefined();
    expect(screen.queryByText(/laptop/)).toBeNull();
  });

  it("on a Mac it can't tell, gives the desktop line and what a laptop would mean", async () => {
    answer("unknown");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    expect(await screen.findByText(DESKTOP_LINE)).toBeDefined();
    expect(screen.getByText(MAYBE_LAPTOP_LINE)).toBeDefined();
    expect(screen.queryByText(LAPTOP_LINE)).toBeNull();
    cleanup();
    // The same when the Mac can't be asked at all.
    invokeMock.mockRejectedValue("no pmset");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    expect(await screen.findByText(MAYBE_LAPTOP_LINE)).toBeDefined();
  });

  it("asks the Mac what kind it is, never the person", async () => {
    answer("laptop");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    await screen.findByText(LAPTOP_LINE);
    expect(calls("kleio_this_mac_kind")).toBe(1);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/\?$/, { selector: "label, legend, p" })).toBeNull();
  });

  it("opens the pairing window for a host you already have, and sets nothing up", async () => {
    answer("desktop");
    const already = vi.fn();
    render(<WhereKleioLives onAlreadyHaveHost={already} />);
    await screen.findByText(DESKTOP_LINE);
    fireEvent.click(screen.getByRole("button", { name: "Connect to another Mac" }));
    expect(already).toHaveBeenCalledOnce();
    expect(calls("kleio_host_install")).toBe(0);
    expect(calls("kleio_this_mac_pair")).toBe(0);
  });

  it("shows four rows in order, one for each step, and the minute line from checking on", async () => {
    let tell: Tell = () => {};
    let installed: (value: unknown) => void = () => {};
    let paired: (value: unknown) => void = () => {};
    answer("laptop", {
      install: (t) => {
        tell = t;
        return new Promise((resolve) => (installed = resolve));
      },
      pair: () => new Promise((resolve) => (paired = resolve)),
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    await screen.findByText(LAPTOP_LINE);
    setUp();
    expect(screen.getByRole("heading", { name: "Setting up Kleio on this Mac" })).toBeDefined();
    expect(steps()).toEqual([
      "Copying Kleio onto this MacIn progress",
      "Starting it",
      "Checking it answers",
      "Connecting this Mac",
    ]);
    expect(screen.queryByText(MINUTE_LINE)).toBeNull();
    expect(buttons()).toEqual(["Cancel"]);
    await waitFor(() => expect(calls("kleio_host_install")).toBe(1));

    act(() => tell("copying"));
    act(() => tell("starting"));
    expect(steps()).toEqual([
      "Copying Kleio onto this MacDone",
      "Starting itIn progress",
      "Checking it answers",
      "Connecting this Mac",
    ]);
    expect(screen.queryByText(MINUTE_LINE)).toBeNull();

    act(() => tell("checking"));
    expect(steps()).toEqual([
      "Copying Kleio onto this MacDone",
      "Starting itDone",
      "Checking it answersIn progress",
      "Connecting this Mac",
    ]);
    expect(screen.getByText(MINUTE_LINE)).toBeDefined();
    expect(buttons()).toEqual(["Cancel"]);

    installed({ version: "2.3.0+abc" });
    await waitFor(() => expect(calls("kleio_this_mac_pair")).toBe(1));
    expect(steps()).toEqual([
      "Copying Kleio onto this MacDone",
      "Starting itDone",
      "Checking it answersDone",
      "Connecting this MacIn progress",
    ]);
    expect(screen.getByText(MINUTE_LINE)).toBeDefined();
    expect(buttons()).toEqual(["Cancel"]);
    // The install came first, then the pairing, as the same run.
    expect(invokeMock.mock.calls.map(([cmd]) => cmd)).toEqual([
      "kleio_this_mac_kind",
      "kleio_host_install",
      "kleio_this_mac_pair",
    ]);
    expect(runs("kleio_this_mac_pair")).toEqual(runs("kleio_host_install"));
    expect(runs("kleio_host_install")[0]).toBeGreaterThan(0);

    expect(relaunch).not.toHaveBeenCalled();
    paired({ host: "this-mac", admin: true });
    expect(await finished()).toBeDefined();
    await waitFor(() => expect(relaunch).toHaveBeenCalledOnce());
  });

  it("reopens by itself once this Mac is paired, with no button to press", async () => {
    // A real relaunch never comes back: the app is gone.
    relaunchMock.mockImplementation(() => new Promise(() => {}));
    answer("laptop");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect(await finished()).toBeDefined();
    expect(screen.getByRole("status").textContent).toBe("Opening Kleio…");
    await waitFor(() => expect(relaunch).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button")).toBeNull();
    expect(calls("kleio_this_mac_abandon")).toBe(0);
  });

  it("offers Open Kleio only when the app couldn't reopen by itself", async () => {
    relaunchMock.mockRejectedValueOnce(new Error("no"));
    answer("desktop");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    const open = await screen.findByRole("button", { name: "Open Kleio" });
    expect(screen.getByText("Kleio couldn't reopen by itself.")).toBeDefined();
    expect(relaunch).toHaveBeenCalledOnce();
    fireEvent.click(open);
    expect(relaunch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status").textContent).toBe("Opening Kleio…");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers Open Kleio when the relaunch says nothing and the app is still here", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answer("desktop");
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect(await finished()).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
    // The wait starts in an effect that may not have run when the heading shows.
    await waitFor(() => expect(relaunch).toHaveBeenCalledOnce());
    act(() => void vi.advanceTimersByTime(REOPEN_WAIT_MS));
    expect(screen.getByRole("button", { name: "Open Kleio" })).toBeDefined();
    expect(relaunch).toHaveBeenCalledOnce();
  });

  for (const stage of ["copying", "starting", "checking", "connecting"] as const) {
    it(`Cancel while ${stage} stops it, backs out and returns to the choice with no error`, async () => {
      const reached: InstallStep[] = ["copying", "starting", "checking"];
      let stop: (e: SetupError) => void = () => {};
      const stopped = new Promise<never>((_, reject) => (stop = reject));
      answer("laptop", {
        install: async (tell) => {
          for (const step of reached) {
            tell(step);
            if (step === stage) return stopped;
          }
          return { version: "2.3.0+abc" };
        },
        pair: () => stopped,
        // As host_install.rs does: what's under way ends as `cancelled`.
        cancel: () => stop(CANCELLED),
        abandon: async () => true,
      });
      render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
      await screen.findByText(LAPTOP_LINE);
      setUp();
      const row = ["copying", "starting", "checking", "connecting"].indexOf(stage);
      await waitFor(() => expect(steps()[row]).toMatch(/In progress$/));

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(await choosing()).toBeDefined();

      expect(runs("kleio_host_install_cancel")).toEqual(runs("kleio_host_install"));
      expect(calls("kleio_this_mac_abandon")).toBe(1);
      expect(calls("kleio_this_mac_pair")).toBe(stage === "connecting" ? 1 : 0);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText(CANCELLED.message)).toBeNull();
      expect(relaunch).not.toHaveBeenCalled();
      expect(buttons()).toEqual([
        "Get started on this Mac",
        "Connect to another Mac",
        "Setup help",
      ]);
    });
  }

  it("says Cancelling until the host has stopped, and Cancel is asked once", async () => {
    let stop: (e: SetupError) => void = () => {};
    answer("desktop", {
      install: (tell) => {
        tell("copying");
        return new Promise((_, reject) => (stop = reject));
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    await waitFor(() => expect(calls("kleio_host_install")).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const cancelling = screen.getByRole("button", { name: "Cancelling…" });
    expect(cancelling).toHaveProperty("disabled", true);
    fireEvent.click(cancelling);
    expect(calls("kleio_host_install_cancel")).toBe(1);
    expect(screen.getByRole("heading", { name: "Cancelling setup" })).toBeDefined();
    stop(CANCELLED);
    expect(await choosing()).toBeDefined();
  });

  it("a Cancel the install didn't hear still stops before connecting", async () => {
    let installed: (value: unknown) => void = () => {};
    answer("desktop", {
      install: (tell) => {
        tell("checking");
        return new Promise((resolve) => (installed = resolve));
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    await waitFor(() => expect(steps()[2]).toMatch(/In progress$/));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    installed({ version: "2.3.0+abc" });
    expect(await choosing()).toBeDefined();
    expect(calls("kleio_this_mac_pair")).toBe(0);
    expect(calls("kleio_this_mac_abandon")).toBe(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks the row that failed, in plain words, with Try again and Back", async () => {
    let fail = true;
    answer("laptop", {
      install: async (tell) => {
        tell("copying");
        tell("starting");
        tell("checking");
        if (fail) throw { kind: "portBusy", message: PORT_BUSY } satisfies SetupError;
        return { version: "2.3.0+abc" };
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect((await screen.findByRole("alert")).textContent).toBe(PORT_BUSY);
    expect(steps()).toEqual([
      "Copying Kleio onto this MacDone",
      "Starting itDone",
      "Checking it answersFailed",
      "Connecting this Mac",
    ]);
    expect(buttons()).toEqual(["Back", "Try again"]);
    expect(screen.queryByText(MINUTE_LINE)).toBeNull();
    expect(calls("kleio_this_mac_pair")).toBe(0);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await finished()).toBeDefined();
    expect(calls("kleio_host_install")).toBe(2);
    // Each try is its own run.
    expect(new Set(runs("kleio_host_install")).size).toBe(2);
  });

  it("offers a different connection only after a conflict and retries on request", async () => {
    let first = true;
    answer("desktop", {
      install: async () => {
        if (first) {
          first = false;
          throw { kind: "portBusy", message: PORT_BUSY } satisfies SetupError;
        }
        return { version: "2.3.0" };
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect((await screen.findByRole("alert")).textContent).toContain("leave that app open");
    expect(buttons()).toEqual(["Back", "Use another connection"]);
    const details = screen.getByText("Connection details");
    expect(details.closest("details")?.open).toBe(false);
    fireEvent.click(details);
    expect(screen.getByText(PORT_BUSY)).toBeDefined();
    expect(calls("kleio_host_install")).toBe(1);
    const initial = invokeMock.mock.calls.find(([cmd]) => cmd === "kleio_host_install");
    expect(initial?.[1]).not.toHaveProperty("alternate");
    fireEvent.click(screen.getByRole("button", { name: "Use another connection" }));
    expect(await finished()).toBeDefined();
    expect(
      invokeMock.mock.calls.filter(([cmd]) => cmd === "kleio_host_install")[1]?.[1],
    ).toMatchObject({ alternate: true });
  });

  it("for a host this app didn't install, offers Pair with it and no Try again", async () => {
    const HAND_HOST =
      "This Mac already runs a Kleio host that was set up by hand. Pair with it instead, or uninstall it first.";
    answer("desktop", {
      install: async () => {
        throw { kind: "otherHost", message: HAND_HOST } satisfies SetupError;
      },
    });
    const already = vi.fn();
    render(<WhereKleioLives onAlreadyHaveHost={already} />);
    setUp();
    expect((await screen.findByRole("alert")).textContent).toBe(HAND_HOST);
    expect(buttons()).toEqual(["Back", "Pair with it"]);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pair with it" }));
    expect(already).toHaveBeenCalledOnce();
    expect(calls("kleio_host_install")).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await choosing()).toBeDefined();
  });

  it("Back from a failure backs out before returning to the choice", async () => {
    let backedOut: (value: boolean) => void = () => {};
    answer("desktop", {
      pair: async () => {
        throw { kind: "failed", message: "This Mac's host didn't answer in time. Try again." };
      },
      abandon: () => new Promise((resolve) => (backedOut = resolve)),
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    await screen.findByRole("alert");
    expect(steps()[3]).toBe("Connecting this MacFailed");
    // The failure alone removes nothing: Try again still has the host.
    expect(calls("kleio_this_mac_abandon")).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(calls("kleio_this_mac_abandon")).toBe(1));
    expect(screen.getByRole("button", { name: "Back" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Try again" })).toHaveProperty("disabled", true);
    backedOut(true);
    expect(await choosing()).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("returns to the choice even when backing out fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    answer("desktop", {
      install: async () => {
        throw { kind: "failed", message: "No." };
      },
      abandon: async () => {
        throw { kind: "failed", message: "Kleio is already setting up this Mac's host." };
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await choosing()).toBeDefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("Try again after only the pairing failed ends paired", async () => {
    let fail = true;
    answer("laptop", {
      pair: async () => {
        if (fail) throw { kind: "offline", message: OFFLINE } satisfies SetupError;
        return { host: "this-mac", admin: true };
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(OFFLINE);
    expect(alert.textContent).toContain("Kleio needs the internet once to finish setting up.");
    expect(steps()).toEqual([
      "Copying Kleio onto this MacDone",
      "Starting itDone",
      "Checking it answersDone",
      "Connecting this MacFailed",
    ]);
    expect(buttons()).toEqual(["Back", "Try again"]);
    expect(relaunch).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await finished()).toBeDefined();
    expect(calls("kleio_host_install")).toBe(1);
    expect(calls("kleio_this_mac_pair")).toBe(2);
    expect(calls("kleio_this_mac_abandon")).toBe(0);
    await waitFor(() => expect(relaunch).toHaveBeenCalledOnce());
  });

  it("with navigator.onLine stuck false, still sets up and connects this Mac", async () => {
    answer("laptop");
    online(false);
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect(await finished()).toBeDefined();
    expect(calls("kleio_this_mac_pair")).toBe(1);
  });

  const RELAY_UNREACHABLE =
    "Kleio can't reach the relay in this QR code (example.com). Check this device is online, or try another network.";

  it("gives the next step when the installer reports a generic host failure", async () => {
    answer("desktop", {
      install: async () => {
        throw new Error(
          "Kleio couldn't set up this Mac's host. What happened is in /Users/test/setup.log.",
        );
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    await choosing();
    setUp();
    expect((await screen.findByRole("alert")).textContent).toContain("connected to the internet");
    expect(document.body.textContent).not.toContain("/Users/");
  });

  it("keeps the setup cause but leaves private diagnostic paths off screen", async () => {
    answer("desktop", {
      install: async () => {
        throw new Error("The host didn't start. What happened is in /Users/test/setup.log.");
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    await choosing();
    setUp();
    expect((await screen.findByRole("alert")).textContent).toBe("The host didn't start.");
    expect(document.body.textContent).not.toContain("/Users/");
  });

  it("offline, says Kleio needs the internet when connecting can't get through; online again, Try again works", async () => {
    let fail = true;
    answer("laptop", {
      pair: async () => {
        if (fail) throw { kind: "failed", message: RELAY_UNREACHABLE } satisfies SetupError;
        return { host: "this-mac", admin: true };
      },
    });
    online(false);
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect((await screen.findByRole("alert")).textContent).toBe(OFFLINE);
    expect(steps()[3]).toBe("Connecting this MacFailed");
    expect(buttons()).toEqual(["Back", "Try again"]);
    fail = false;
    online(true);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await finished()).toBeDefined();
  });

  it("online, a connection that can't get through keeps the link's own words", async () => {
    answer("desktop", {
      pair: async () => {
        throw { kind: "failed", message: RELAY_UNREACHABLE } satisfies SetupError;
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect((await screen.findByRole("alert")).textContent).toBe(RELAY_UNREACHABLE);
  });

  it("an error that isn't the host's own still says something, with Try again", async () => {
    answer("desktop", {
      install: async () => {
        throw new Error("  ");
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Kleio couldn't set up this Mac. Try again.",
    );
    expect(buttons()).toEqual(["Back", "Try again"]);
    cleanup();
    // A bare string, as an older command would fail.
    answer("desktop", {
      install: async () => {
        throw "Kleio is already setting up this Mac's host.";
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Kleio is already setting up this Mac's host.",
    );
  });

  it("a step told after its run ended changes nothing", async () => {
    let late: Tell = () => {};
    answer("desktop", {
      install: async (tell) => {
        late = tell;
        tell("copying");
        throw { kind: "failed", message: "No." };
      },
    });
    render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
    setUp();
    await screen.findByRole("alert");
    act(() => late("checking"));
    expect(steps()[0]).toBe("Copying Kleio onto this MacFailed");
    expect(screen.getByRole("alert").textContent).toBe("No.");
  });
});

it.each([
  ["recoveryRequired", "independent recovery"],
  ["incompatible", "reviewed upgrade"],
  ["reconciliationRequired", "check Devices"],
])("explains %s without inviting another automatic grant", async (kind, words) => {
  answer("desktop", {
    install: async () => {
      throw { kind, message: "private diagnostic" };
    },
  });
  render(<WhereKleioLives onAlreadyHaveHost={() => {}} />);
  setUp();
  expect((await screen.findByRole("alert")).textContent).toContain(words);
  expect(buttons()).toEqual(["Back"]);
  expect(calls("kleio_this_mac_pair")).toBe(0);
});
