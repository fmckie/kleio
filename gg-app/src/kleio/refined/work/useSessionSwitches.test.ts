// @vitest-environment jsdom
import { useState } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setAutopilot, setTldr, type AgentState } from "../../../agent";
import { toast } from "../../../toast";
import { useSessionSwitches } from "./useSessionSwitches";

vi.mock("../../../agent", () => ({ setAutopilot: vi.fn(), setTldr: vi.fn() }));
vi.mock("../../../toast", () => ({ toast: vi.fn() }));
const autopilotMock = vi.mocked(setAutopilot);
const tldrMock = vi.mocked(setTldr);

function hook(start: Partial<AgentState>, busy = false) {
  const onAutopilot = vi.fn();
  const view = renderHook(() => {
    const [state, setState] = useState<AgentState | null>(start as AgentState);
    return useSessionSwitches({ state, setState, busy, onAutopilot });
  });
  const get = (name: string) => view.result.current.find((each) => each.name === name);
  return { get, onAutopilot };
}

beforeEach(() => {
  vi.clearAllMocks();
  autopilotMock.mockImplementation(async (on) => on);
  tldrMock.mockImplementation(async (on) => on);
});

describe("Autopilot", () => {
  it("flips at once and saves", async () => {
    const { get, onAutopilot } = hook({ autopilot: false });
    act(() => get("Autopilot")!.flip());
    expect(get("Autopilot")!.on).toBe(true);
    await act(async () => {});
    expect(autopilotMock).toHaveBeenCalledWith(true);
    expect(onAutopilot.mock.calls).toEqual([[true]]);
    expect(get("Autopilot")!.on).toBe(true);
    expect(toast).not.toHaveBeenCalled();
  });

  it.each([true, false])("goes back to %s and says so when it can't save", async (was) => {
    autopilotMock.mockResolvedValue(was);
    const { get, onAutopilot } = hook({ autopilot: was });
    act(() => get("Autopilot")!.flip());
    expect(get("Autopilot")!.on).toBe(!was);
    await waitFor(() => expect(get("Autopilot")!.on).toBe(was));
    expect(onAutopilot).toHaveBeenLastCalledWith(was);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("Autopilot"), "error");
  });

  it("waits while a run or a review is going", () => {
    expect(hook({ autopilot: true }, true).get("Autopilot")!.disabled).toBe(true);
    expect(hook({ autopilot: true }).get("Autopilot")!.disabled).toBe(false);
  });
});

describe("TLDR", () => {
  it("is only there when the host offers it", () => {
    expect(hook({}).get("TLDR")).toBeUndefined();
    expect(hook({ tldr: false }).get("TLDR")?.on).toBe(false);
  });

  it("holds still while it saves, then shows what the host kept", async () => {
    let answer = (_on: boolean): void => {};
    tldrMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { get } = hook({ tldr: false });
    act(() => get("TLDR")!.flip());
    expect(tldrMock).toHaveBeenCalledWith(true);
    expect(get("TLDR")).toMatchObject({ on: false, disabled: true });
    await act(async () => answer(true));
    expect(get("TLDR")).toMatchObject({ on: true, disabled: false });
  });

  it("stays as it was and says so when it can't save", async () => {
    tldrMock.mockRejectedValue(new Error("offline"));
    const { get } = hook({ tldr: true });
    act(() => get("TLDR")!.flip());
    await waitFor(() => expect(toast).toHaveBeenCalledOnce());
    expect(toast).toHaveBeenCalledWith("Couldn't save TLDR. Try again.", "error");
    await waitFor(() => expect(get("TLDR")).toMatchObject({ on: true, disabled: false }));
  });
});
