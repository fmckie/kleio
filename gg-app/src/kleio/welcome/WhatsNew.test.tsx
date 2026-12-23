// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { KleioRelease } from "../../kleio-changelog";
import { getHostInfo, type HostInfo } from "../kleioApi";
import { WhatsNew } from "./WhatsNew";

vi.mock("../kleioApi", () => ({ getHostInfo: vi.fn() }));

const NEW: KleioRelease = {
  version: "9.1.0",
  title: "Made-up title",
  body: "Made-up sentence.",
  changes: [
    { name: "First thing", text: "What it does." },
    { name: "Second thing", text: "What it does too." },
  ],
};
const SKIPPED: KleioRelease = {
  version: "9.0.0",
  title: "Older title",
  body: "",
  changes: [{ name: "Older thing", text: "From before." }],
};
const host = (version?: string): HostInfo => ({
  kind: { os: "darwin", laptop: false },
  keepAwake: "idle",
  ...(version ? { version } : {}),
});

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.mocked(getHostInfo).mockResolvedValue(host("9.1.0"));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("WhatsNew", () => {
  it("says what changed in this version, and closes on Got it", async () => {
    const onClose = vi.fn();
    render(<WhatsNew version="9.1.0" releases={[NEW]} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", {
      name: "What's new Made-up title",
      description: "Made-up sentence.",
    });
    expect(within(dialog).getByRole("heading", { level: 3 }).textContent).toBe("New in 9.1.0");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
    expect(within(dialog).getByText("What it does.")).toBeTruthy();
    await waitFor(() => expect(getHostInfo).toHaveBeenCalled());
    expect(dialog.textContent).not.toContain("your host");
    const done = within(dialog).getByRole("button", { name: "Got it" });
    expect(document.activeElement).toBe(done);
    fireEvent.click(done);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<WhatsNew version="9.1.0" releases={[NEW]} onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("folds away a release that was skipped", () => {
    render(<WhatsNew version="9.1.0" releases={[NEW, SKIPPED]} onClose={vi.fn()} />);
    expect(screen.queryByText("Older thing")).toBeNull();
    const fold = screen.getByRole("button", { name: "Also new, from 9.0.0" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(fold);
    expect(screen.getByText("Older thing")).toBeTruthy();
  });

  it("names the host's version only when it is behind", async () => {
    vi.mocked(getHostInfo).mockResolvedValue(host("9.0.0"));
    render(<WhatsNew version="9.1.0" releases={[NEW]} onClose={vi.fn()} />);
    expect(await screen.findByText(/your host, which still has 9\.0\.0/)).toBeTruthy();
  });

  it.each([
    ["says no version", () => Promise.resolve(host())],
    ["is newer", () => Promise.resolve(host("9.2.0"))],
    ["can't be asked", () => Promise.reject(new Error("offline"))],
  ])("says nothing of a host that %s", async (_, answer) => {
    vi.mocked(getHostInfo).mockImplementation(answer);
    render(<WhatsNew version="9.1.0" releases={[NEW]} onClose={vi.fn()} />);
    await waitFor(() => expect(getHostInfo).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.getByRole("dialog").textContent).not.toContain("your host");
  });
});
