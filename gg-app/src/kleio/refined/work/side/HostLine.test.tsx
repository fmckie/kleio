// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { diagnoseLink, type Diagnosis } from "../../../connectionDiagnosis";
import { rememberThisMacHost } from "../../../host-name";
import { useHostReach, useHostReachWords } from "../../../hostReach";
import type { LinkStatus } from "../../../kleioLink";
import { HostLine } from "./HostLine";

// What the link check says: nothing unless a test says so.
vi.mock("../../../hostReach", () => ({
  useHostReach: vi.fn(() => "connected"),
  useHostReachWords: vi.fn(() => null),
}));

const ACTIVE = {
  base: "https://mac-mini-1.example.ts.net:8443",
  host: "mac-mini-1.example.ts.net",
  deviceId: "dev-self",
  label: "Laptop",
  admin: false,
};

afterEach(cleanup);

describe("HostLine", () => {
  it("says This Mac on its own, and the host's short name when remote", () => {
    const { rerender } = render(<HostLine remote={null} onHost={() => {}} />);
    expect(screen.getByText("This Mac")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
    const onHost = vi.fn();
    rerender(<HostLine remote={ACTIVE} onHost={onHost} />);
    const b = screen.getByRole("button", { name: /connected to kleio host/i });
    expect(b.textContent).toContain("mac-mini-1");
    expect(b.className).not.toContain("is-away");
    fireEvent.click(b);
    expect(onHost).toHaveBeenCalledOnce();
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
      render(<HostLine remote={ACTIVE} onHost={() => {}} />);
      const b = screen.getByRole("button", { name: `Kleio host mac-mini-1: ${headline}` });
      expect(b.className).toContain("is-away");
      expect(b.getAttribute("title")).toMatch(new RegExp(`^${headline}\\. `));
      expect(b.textContent).toContain("mac-mini-1");
      cleanup();
    }

    // Still redialling, or another cause: not the silent state, so no change here.
    vi.mocked(useHostReachWords).mockReturnValue(verdict({ dialling: true }, true));
    render(<HostLine remote={ACTIVE} onHost={() => {}} />);
    const b = screen.getByRole("button", { name: /connected to kleio host/i });
    expect(b.className).not.toContain("is-away");
    vi.mocked(useHostReachWords).mockReturnValue(null);
  });

  it("says a host paired by address stopped answering, where nothing says why", () => {
    vi.mocked(useHostReach).mockReturnValue("disconnected");
    render(<HostLine remote={ACTIVE} onHost={() => {}} />);
    const b = screen.getByRole("button", {
      name: "Kleio host mac-mini-1: Your host isn't answering",
    });
    expect(b.className).toContain("is-away");
    vi.mocked(useHostReach).mockReturnValue("connected");
  });

  it("never shows a host's key name: this Mac on the host's own Mac, your host elsewhere", () => {
    const HERE = "kleio-0742f22131e78015";
    const keyNamed = { ...ACTIVE, host: HERE };
    try {
      rememberThisMacHost(HERE);
      render(<HostLine remote={keyNamed} onHost={() => {}} />);
      let b = screen.getByRole("button", { name: "Connected to this Mac" });
      expect(b.textContent).toContain("this Mac");
      expect(b.getAttribute("title")).toMatch(/^Sessions run on this Mac as /);
      cleanup();
      // The iPhone, or another Mac, paired with that host.
      rememberThisMacHost(null);
      render(<HostLine remote={keyNamed} onHost={() => {}} />);
      b = screen.getByRole("button", { name: "Connected to your host" });
      expect(b.textContent).toContain("your host");
      expect(document.body.innerHTML).not.toContain("kleio-0742");
    } finally {
      rememberThisMacHost(null);
    }
  });
});
