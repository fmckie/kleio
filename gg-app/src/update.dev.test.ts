// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { it, vi, expect } from "vitest";
import { check } from "@tauri-apps/plugin-updater";
import { useAppUpdate } from "./update";
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
it("never polls the updater from a dev webview", () => {
  vi.stubEnv("KLEIO_ISOLATED", "1");
  vi.useFakeTimers();
  try {
    const hook = renderHook(useAppUpdate);
    vi.advanceTimersByTime(86400000);
    expect(check).not.toHaveBeenCalled();
    hook.unmount();
  } finally {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});
