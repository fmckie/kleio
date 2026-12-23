// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Connection } from "../../kleioApi";
import { useConnectedApps, type ConnectedApps } from "../../useConnectedApps";
import { AppSignIn } from "./AppSignIn";

vi.mock("../../useConnectedApps", () => ({ useConnectedApps: vi.fn() }));

const gmail = (status: string): Connection => ({
  id: "c1",
  toolkit: "GMAIL",
  name: "Gmail",
  logo: null,
  status,
  createdAt: "",
});
const failed = (text: string): Partial<ConnectedApps> => ({
  connectError: { target: "gmail", text, needsKeys: false },
});

function show(more: Partial<ConnectedApps> = {}, admin = false) {
  const connect = vi.fn(async () => undefined);
  const refresh = vi.fn(async () => undefined);
  vi.mocked(useConnectedApps).mockReturnValue({
    configured: true,
    connections: [],
    listFailed: false,
    pending: null,
    connectError: null,
    noSignIn: new Set(),
    keys: null,
    refresh,
    connect,
    disconnect: vi.fn(),
    keySaved: vi.fn(),
    removeKey: vi.fn(),
    ...more,
  });
  render(<AppSignIn slug="gmail" name="Gmail" admin={admin} />);
  return { connect, refresh };
}
const button = (): HTMLButtonElement | null => screen.queryByRole("button");

afterEach(cleanup);

describe("signing in to an app", () => {
  it("is one button when it is ready", () => {
    const { connect } = show({ connections: [gmail("EXPIRED")] });
    expect(screen.getByRole("status").textContent).toBe("Waiting for Gmail");
    fireEvent.click(screen.getByRole("button", { name: "Sign in to Gmail" }));
    expect(connect).toHaveBeenCalledWith("gmail");
  });

  it("offers nothing until the host has said", () => {
    show({ configured: null });
    expect(button()).toBeNull();
  });

  it("says the browser is opening, then waits for you there", () => {
    show({ pending: "gmail" });
    expect(screen.getByRole("status").textContent).toBe("Opening your browser");
    expect(button()?.disabled).toBe(true);
    cleanup();
    const { connect } = show({ connections: [gmail("INITIATED")] });
    expect(screen.getByRole("status").textContent).toBe(
      "Finish signing in to Gmail in your browser",
    );
    fireEvent.click(screen.getByRole("button", { name: "Open it again" }));
    expect(connect).toHaveBeenCalledOnce();
  });

  it("says when it is connected, or needs no sign-in", () => {
    show({ connections: [gmail("EXPIRED"), gmail("ACTIVE")] });
    expect(screen.getByRole("status").textContent).toBe("Gmail is connected");
    expect(button()).toBeNull();
    cleanup();
    show({ noSignIn: new Set(["gmail"]) });
    expect(screen.getByRole("status").textContent).toMatch(/needs no sign-in/);
  });

  it("says what went wrong and tries again", () => {
    const { connect } = show(failed("Composio couldn't do that."));
    expect(screen.getByRole("alert").textContent).toBe("Composio couldn't do that.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(connect).toHaveBeenCalledOnce();
    cleanup();
    const { refresh } = show({ configured: null, listFailed: true });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says when this device isn't allowed", () => {
    show(failed("forbidden"));
    expect(screen.getByRole("alert").textContent).toMatch(/This device isn’t allowed/);
    expect(button()).toBeNull();
  });

  it("says who can add the missing Composio key", () => {
    show({ configured: false }, true);
    expect(screen.getByRole("status").textContent).toMatch(/Add one on the Apps page/);
    cleanup();
    show({ configured: false });
    expect(screen.getByRole("status").textContent).toMatch(/Only an admin device/);
    expect(button()).toBeNull();
  });
});
