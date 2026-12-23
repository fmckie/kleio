// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main", setTitle: vi.fn() }),
}));

import { setAutopilot } from "./agent";

afterEach(() => clearMocks());

it.each([true, false])("gives back what the host kept when asked for %s", async (on) => {
  mockIPC((command) => {
    if (command === "sidecar_port") return 45678;
    if (command === "agent_autopilot_set") return { autopilot: on };
    return null;
  });
  expect(await setAutopilot(on)).toBe(on);
});

it.each([true, false])("gives back the old value when %s can't be saved", async (on) => {
  mockIPC((command) => {
    if (command === "sidecar_port") return 45678;
    if (command === "agent_autopilot_set") throw new Error("offline");
    return null;
  });
  expect(await setAutopilot(on)).toBe(!on);
});
