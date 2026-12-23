import { describe, expect, it } from "vitest";
import { nextRunLabel } from "./schedule-labels";

describe("nextRunLabel", () => {
  const now = 1_000_000;

  it("shows seconds under a minute so an imminent run visibly ticks", () => {
    expect(nextRunLabel(now + 42_000, now)).toBe("in 42s");
  });

  it("shows minutes under an hour", () => {
    expect(nextRunLabel(now + 12 * 60_000, now)).toBe("in 12m");
  });

  it("spells out hours and minutes past an hour", () => {
    expect(nextRunLabel(now + 90 * 60_000, now)).toBe("in 1 hr 30 min");
  });

  it("reports a due run rather than a negative countdown", () => {
    expect(nextRunLabel(now - 5_000, now)).toBe("due now");
  });
});
