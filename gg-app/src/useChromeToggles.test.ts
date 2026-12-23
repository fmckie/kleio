// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useChromeToggles } from "./useChromeToggles";

afterEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("platform-ios");
});

describe("useChromeToggles, the steps under what it is doing", () => {
  it("starts folded away, on the desktop and on the phone", () => {
    expect(renderHook(() => useChromeToggles()).result.current.toolsHidden).toBe(true);
    document.documentElement.classList.add("platform-ios");
    expect(renderHook(() => useChromeToggles()).result.current.toolsHidden).toBe(true);
  });

  it("keeps a choice already saved, on either", () => {
    for (const [saved, hidden] of [
      ["0", false],
      ["1", true],
    ] as const) {
      document.documentElement.classList.remove("platform-ios");
      localStorage.setItem("gg-tools-hidden", saved);
      expect(renderHook(() => useChromeToggles()).result.current.toolsHidden).toBe(hidden);
      document.documentElement.classList.add("platform-ios");
      expect(renderHook(() => useChromeToggles()).result.current.toolsHidden).toBe(hidden);
    }
  });

  it("saves the choice the toggle makes", () => {
    document.documentElement.classList.add("platform-ios");
    const { result } = renderHook(() => useChromeToggles());
    act(() => result.current.toggleTools());
    expect(result.current.toolsHidden).toBe(false);
    expect(localStorage.getItem("gg-tools-hidden")).toBe("0");
    expect(renderHook(() => useChromeToggles()).result.current.toolsHidden).toBe(false);
    act(() => result.current.toggleTools());
    expect(localStorage.getItem("gg-tools-hidden")).toBe("1");
    expect(renderHook(() => useChromeToggles()).result.current.toolsHidden).toBe(true);
  });
});
