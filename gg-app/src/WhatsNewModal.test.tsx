// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {} from "vitest/jsdom";
import { getVersion } from "@tauri-apps/api/app";
import { WhatsNewModal } from "./WhatsNewModal";
import { KLEIO_RELEASES } from "./kleio-changelog";

const windowState = vi.hoisted(() => ({ label: "main" }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({ error: vi.fn() }));
vi.mock("./agent", () => ({
  get windowLabel() {
    return windowState.label;
  },
}));
vi.mock("./kleio/kleioApi", () => ({
  getHostInfo: vi.fn().mockRejectedValue(new Error("no host")),
}));

const key = "gg-app:whatsNewVersion";

beforeEach(() => {
  // Node 25's global storage can shadow jsdom's browser implementation.
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
  localStorage.clear();
  vi.clearAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  windowState.label = "main";
  vi.mocked(getVersion).mockResolvedValue("0.62.0");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("release-notes trigger", () => {
  it("remembers a fresh install without opening notes", async () => {
    render(<WhatsNewModal />);
    await waitFor(() => expect(localStorage.getItem(key)).toBe("0.62.0"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does nothing for an unchanged version", async () => {
    localStorage.setItem(key, "0.62.0");
    await act(async () => {
      render(<WhatsNewModal />);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens Kleio's notes in the app once after an upgrade to their version", async () => {
    // From the release before: from further back, a patch's notes follow its ".0" release's.
    const [latest, previous] = [KLEIO_RELEASES[0]!, KLEIO_RELEASES[1]!];
    localStorage.setItem(key, previous.version);
    vi.mocked(getVersion).mockResolvedValue(latest.version);
    const view = render(<WhatsNewModal />);
    expect(await screen.findByRole("dialog", { name: `What's new ${latest.title}` })).toBeTruthy();
    expect(localStorage.getItem(key)).toBe(latest.version);
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    view.unmount();
    await act(async () => {
      render(<WhatsNewModal />);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens no notes for a version Kleio wrote none for", async () => {
    localStorage.setItem(key, "2.0.0");
    vi.mocked(getVersion).mockResolvedValue("2.1.0");
    render(<WhatsNewModal />);
    await waitFor(() => expect(localStorage.getItem(key)).toBe("2.1.0"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens no notes for a version only upstream's changelog has", async () => {
    localStorage.setItem(key, "0.73.1");
    vi.mocked(getVersion).mockResolvedValue("0.73.2");
    render(<WhatsNewModal />);
    await waitFor(() => expect(localStorage.getItem(key)).toBe("0.73.2"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ignores a late version result after unmount", async () => {
    let resolveVersion!: (version: string) => void;
    vi.mocked(getVersion).mockReturnValue(
      new Promise((resolve) => {
        resolveVersion = resolve;
      }),
    );
    localStorage.setItem(key, "0.61.0");
    const view = render(<WhatsNewModal />);
    view.unmount();
    await act(async () => resolveVersion("0.62.0"));
    expect(localStorage.getItem(key)).toBe("0.61.0");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not run the version check in secondary windows", () => {
    windowState.label = "project-2";
    render(<WhatsNewModal />);
    expect(getVersion).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
