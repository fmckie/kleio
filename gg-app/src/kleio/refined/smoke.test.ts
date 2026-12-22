import { describe, expect, it } from "vitest";
import type { Stage } from "../welcome/art";
import { smokeAt, smokeOn } from "./smoke";

/** A stage that keeps what each pixel was given. */
function paper(w: number, h: number): { stage: Stage; at: (x: number, y: number) => number } {
  let read: (x: number, y: number) => number | null = () => null;
  const stage = {
    w,
    h,
    dither: (...args: unknown[]) => {
      read = args[5] as typeof read;
    },
  };
  return { stage: stage as unknown as Stage, at: (x, y) => read(x, y) ?? Number.NaN };
}

describe("Home's smoke", () => {
  it("stays quiet behind the name and the plates, and thicker away from them", () => {
    const { stage, at } = paper(400, 270);
    smokeOn(stage, { x: 150, y: 80, width: 100, height: 110 })(14, { x: 0, y: 0, heat: 0 });
    let near = 0;
    let far = 0;
    for (let i = 0; i < 60; i++) {
      near = Math.max(near, at(170 + i, 135));
      far = Math.max(far, at(i, 10), at(399 - i, 260));
    }
    expect(near).toBeLessThan(0.12);
    expect(far).toBeGreaterThan(near * 2);
  });

  it("fills in between the points it works out, close to the real thing", () => {
    const { stage, at } = paper(400, 270);
    // Nothing to stay quiet behind, far off the page.
    smokeOn(stage, { x: 5000, y: 0, width: 1, height: 270 })(20, { x: 0, y: 0, heat: 0 });
    let worst = 0;
    for (let y = 0; y < 270; y += 7)
      for (let x = 0; x < 400; x += 5)
        worst = Math.max(worst, Math.abs(at(x, y) - (0.02 + 1.08 * smokeAt(x - 200, y - 135, 20))));
    expect(worst).toBeLessThan(0.12);
  });

  it("warms up around the plate being pointed at, and only there", () => {
    const { stage, at } = paper(400, 270);
    const paint = smokeOn(stage, { x: 150, y: 80, width: 100, height: 110 });
    paint(14, { x: 200, y: 135, heat: 0 });
    const before = [at(200, 135), at(20, 20)];
    paint(14, { x: 200, y: 135, heat: 1 });
    expect(at(200, 135)).toBeGreaterThan((before[0] ?? 0) + 0.3);
    expect(at(20, 20)).toBe(before[1]);
  });
});
