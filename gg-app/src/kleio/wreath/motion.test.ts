import { describe, expect, it } from "vitest";
import type { OrbMood } from "../VoiceOrb";
import { createMotion, GROW, HOLD, PRESENT, WAVE, type Motion } from "./motion";

const STEP = 1 / 60;
function run(motion: Motion, mood: OrbMood, seconds: number, level = 0): void {
  for (let t = 0; t < seconds; t += STEP) motion.move(STEP, mood, level);
}
const loudest = (wave: Float32Array): number => Math.max(...wave);

describe("the wreath's motion", () => {
  it("holds on the logo while connecting, then grows, and folds away at the end", () => {
    const motion = createMotion();
    run(motion, "connecting", HOLD - 0.1);
    expect(motion.pose.open).toBe(0);
    run(motion, "connecting", GROW + 0.3);
    expect(motion.pose.open).toBe(1);
    run(motion, "ended", GROW);
    expect(motion.pose.open).toBe(0);
  });

  it("runs her voice up from the stems and yours down from the tips", () => {
    const hers = createMotion();
    run(hers, "speaking", 2);
    run(hers, "speaking", 0.2, 1);
    expect(hers.pose.wave[0]).toBeGreaterThan(0.5);
    expect(hers.pose.wave[WAVE - 1]).toBeLessThan(0.01);
    const yours = createMotion();
    run(yours, "listening", 2);
    run(yours, "listening", 0.2, 1);
    expect(yours.pose.wave[WAVE - 1]).toBeGreaterThan(0.3);
    expect(yours.pose.wave[0]).toBeLessThan(0.01);
  });

  it("shows no voice in silence, or in a mood where nobody talks", () => {
    const motion = createMotion();
    run(motion, "listening", 3);
    expect(loudest(motion.pose.wave)).toBe(0);
    run(motion, "thinking", 3, 1);
    expect(loudest(motion.pose.wave)).toBeLessThan(0.01);
  });

  it("takes the mark apart for a thought and shuts it after", () => {
    const motion = createMotion();
    run(motion, "thinking", 2);
    expect(motion.pose.apart).toBeGreaterThan(0.8);
    run(motion, "speaking", 2, 0.5);
    expect(Math.abs(motion.pose.apart)).toBeLessThan(0.02);
  });

  it("gives the same still picture of a mood every time", () => {
    const fresh = createMotion();
    fresh.settle("speaking");
    const used = createMotion();
    run(used, "thinking", 5);
    used.settle("speaking");
    expect(used.pose).toEqual(fresh.pose);
    expect(used.pose.open).toBe(1);
    expect(loudest(used.pose.wave)).toBeCloseTo(PRESENT * 0.95, 1);
    expect(used.arrived("speaking")).toBe(true);
  });
});
