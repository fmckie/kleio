import { describe, expect, it } from "vitest";
import type { Memory, MemoryCategory } from "./memory.js";
import { createProfile, PROFILE_MAX } from "./profile.js";

const memory = (id: string, text: string, category: MemoryCategory): Memory => ({
  id,
  text,
  category,
  importance: 3,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

describe("the profile Code, Motion and Goals get", () => {
  it("leaves health, relationships and uncategorised memories in chat", () => {
    const text = createProfile(() => [
      memory("1", "Runs a candle shop.", "identity"),
      memory("2", "Has asthma.", "health"),
      memory("3", "Partner is called Sam.", "relationship"),
      memory("4", "Something unsorted.", "other"),
      memory("5", "Likes short answers.", "preference"),
    ])();
    expect(text).toContain("- Runs a candle shop.\n- Likes short answers.");
    expect(text).not.toMatch(/asthma|Sam|unsorted/);
    expect(createProfile(() => [])()).toBe("");
  });

  it("stays within its limit, passing over one that doesn't fit", () => {
    const text = createProfile(() => [
      memory("1", "a".repeat(400), "project"),
      memory("2", "b".repeat(400), "project"),
      memory("3", "Short one.", "project"),
    ])();
    expect(text).not.toContain("bbb");
    expect(text).toContain("Short one.");
    expect(text.length).toBeLessThan(PROFILE_MAX + 120);
  });

  it("doesn't change mid-session for a new memory, but drops a forgotten or edited one at once", () => {
    const shop = memory("1", "Runs a candle shop.", "identity");
    let all = [shop];
    const profile = createProfile(() => all);
    const first = profile();
    all = [memory("2", "Learning Spanish.", "project"), shop];
    expect(profile()).toBe(first);
    all = [memory("2", "Learning Spanish.", "project"), { ...shop, category: "health" }];
    expect(profile()).not.toContain("candle");
    expect(profile()).toContain("Learning Spanish.");
    all = [];
    expect(profile()).toBe("");
  });
});
