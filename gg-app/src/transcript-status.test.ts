import { describe, expect, it } from "vitest";
import { hostWasSilent, startTroubleOf } from "./transcript-status";

describe("startTroubleOf", () => {
  it("speaks only of a start that failed, never of a run's own state", () => {
    // Regression: a goal's first reply ran with nothing in the chat yet, and
    // "✻ thinking…" sat in its top-left corner.
    expect(startTroubleOf("thinking\u2026")).toBeNull();
    expect(startTroubleOf("cancelling...")).toBeNull();
    expect(startTroubleOf("cancelled")).toBeNull();
    expect(startTroubleOf("connecting to agent\u2026")).toBeNull();
    expect(startTroubleOf("ready")).toBeNull();
    expect(startTroubleOf("agent failed to start: boom")).toBe("boom");
  });
});

describe("hostWasSilent", () => {
  it("knows a host that didn't answer from one that said no", () => {
    expect(hostWasSilent("error sending request for url (http://127.0.0.1:1/session)")).toBe(true);
    expect(hostWasSilent("sidecar unavailable")).toBe(true);
    expect(hostWasSilent("The folder is gone.")).toBe(false);
  });
});
