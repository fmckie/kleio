import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { kleioCapabilities } from "../app-sidecar/kleio-capabilities.js";
import {
  KLEIO_FEATURE_LINES,
  KLEIO_FEATURES,
  KLEIO_GUIDE,
  KLEIO_PLACES,
  kleioGuideTool,
} from "./kleio-guide.js";

/** Separate tools with their own commands, not parts of the Kleio app. */
const NOT_IN_THE_APP = ["coder", "editor", "pixel", "eyes"];

describe("what Kleio knows about itself", () => {
  it("speaks for every feature in the feature map, so a new one can't be forgotten", () => {
    const map = JSON.parse(
      fs.readFileSync(new URL("../../../../.gg-feature-map.json", import.meta.url), "utf8"),
    ) as { features: { id: string }[] };
    const covered = [...KLEIO_FEATURES.flatMap(({ covers }) => covers), ...NOT_IN_THE_APP];
    expect(covered.sort()).toEqual(map.features.map(({ id }) => id).sort());
  });

  it("stays small: about 550 tokens in General, and under 300 anywhere else", () => {
    const none = { active: ["read"], deferred: [], mcp: [] };
    expect(KLEIO_FEATURE_LINES.length).toBeLessThan(1300);
    expect(KLEIO_GUIDE.length).toBeLessThan(2400);
    expect(kleioCapabilities(none).length).toBeLessThan(1300);
    expect(kleioCapabilities(none, true).length).toBeLessThan(kleioCapabilities(none).length);
  });

  it("offers one specialist per button, as the form it opens makes only one", () => {
    expect(KLEIO_GUIDE).toContain("A specialists button makes one specialist");
  });

  it("names every place a button can lead, and keeps the details for the tool", async () => {
    for (const place of KLEIO_PLACES) {
      expect(KLEIO_FEATURES.some(({ id }) => id === place)).toBe(true);
      expect(KLEIO_GUIDE).toContain(place);
    }
    const signal = AbortSignal.timeout(1000);
    for (const { id, more } of KLEIO_FEATURES) {
      expect(KLEIO_GUIDE).not.toContain(more);
      expect(await kleioGuideTool.execute({ feature: id }, { signal, toolCallId: "t" })).toBe(more);
    }
  });
});
