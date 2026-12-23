// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { getSubscriptionUsage, type SubscriptionUsageProviderSnapshot } from "../../../agent";
import { compactResetLabel } from "../../../usage-display";
import { useUsage } from "./useUsage";

vi.mock("../../../agent", () => ({ getSubscriptionUsage: vi.fn() }));
const usageMock = vi.mocked(getSubscriptionUsage);

const snapshot = (
  over: Partial<SubscriptionUsageProviderSnapshot> = {},
): SubscriptionUsageProviderSnapshot => ({
  provider: "openai",
  displayName: "Codex",
  connected: true,
  windows: [{ kind: "current", label: "5-hour", usedPercent: 22 }],
  fetchedAt: 0,
  ...over,
});
const focus = () => act(() => void window.dispatchEvent(new Event("focus")));

afterEach(() => {
  cleanup();
  usageMock.mockReset();
});

describe("useUsage", () => {
  it("reads the plan of the maker in use", async () => {
    usageMock.mockResolvedValue(snapshot());
    const { result } = renderHook(() => useUsage("openai"));
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current?.snapshot.windows[0]?.usedPercent).toBe(22));
    expect(usageMock).toHaveBeenCalledWith("openai");
  });

  it("reads again when the window comes back into focus", async () => {
    usageMock
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValue(
        snapshot({ windows: [{ kind: "current", label: "5-hour", usedPercent: 31, resetsAt: 9 }] }),
      );
    const { result } = renderHook(() => useUsage("openai"));
    await waitFor(() => expect(result.current).not.toBeNull());
    focus();
    await waitFor(() => expect(result.current?.snapshot.windows[0]?.resetsAt).toBe(9));
    expect(usageMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["comes back empty", () => Promise.resolve(snapshot({ windows: [], error: "Try later." }))],
    ["can't be reached", () => Promise.reject(new Error("offline"))],
  ])("keeps the last good reading when a refresh %s", async (_name, refresh) => {
    usageMock.mockResolvedValueOnce(snapshot()).mockImplementation(refresh);
    const { result } = renderHook(() => useUsage("openai"));
    await waitFor(() => expect(result.current).not.toBeNull());
    focus();
    await waitFor(() => expect(usageMock).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(result.current?.snapshot.windows[0]?.usedPercent).toBe(22);
  });

  it("goes away once the maker is no longer connected", async () => {
    usageMock
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValue(snapshot({ connected: false, windows: [] }));
    const { result } = renderHook(() => useUsage("openai"));
    await waitFor(() => expect(result.current).not.toBeNull());
    focus();
    await waitFor(() => expect(result.current).toBeNull());
  });

  it("never shows one maker's numbers under another's name", async () => {
    usageMock.mockResolvedValueOnce(snapshot()).mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderHook(({ maker }) => useUsage(maker), {
      initialProps: { maker: "openai" },
    });
    await waitFor(() => expect(result.current).not.toBeNull());
    rerender({ maker: "anthropic" });
    expect(result.current).toBeNull();
  });

  it("polls only while its window is focused", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    let focused = false;
    const hasFocus = vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    onTestFinished(() => hasFocus.mockRestore());
    usageMock.mockResolvedValue(snapshot());
    renderHook(() => useUsage("openai"));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(usageMock).toHaveBeenCalledTimes(1);
    focused = true;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(usageMock).toHaveBeenCalledTimes(2);
  });

  it("asks nothing for a maker without a plan to read", () => {
    const { result } = renderHook(() => useUsage("gemini"));
    expect(result.current).toBeNull();
    expect(usageMock).not.toHaveBeenCalled();
  });
});

it("counts down to a reset in hours, then days", () => {
  const now = Date.parse("2030-01-01T00:00:00Z");
  expect(compactResetLabel(now + 95 * 60_000, now)).toBe("1h 35m");
  expect(compactResetLabel(now + (2 * 24 + 3) * 60 * 60_000, now)).toBe("2d 3h");
});
