import { describe, expect, it } from "vitest";
import { CHANGELOG } from "./changelog";
import { KLEIO_RELEASES, releasesSince, type KleioRelease } from "./kleio-changelog";

const release = (version: string): KleioRelease => ({
  version,
  title: `Made-up ${version}`,
  body: "",
  changes: [],
});
const since = (seen: string, version: string, ...all: string[]): string[] =>
  releasesSince(seen, version, all.map(release)).map((one) => one.version);

describe("releasesSince", () => {
  it("is what's new since the version last seen, and nothing older", () => {
    expect(since("2.3.0", "2.4.0", "2.4.0", "2.3.0", "2.2.0")).toEqual(["2.4.0"]);
    expect(since("2.2.0", "2.4.0", "2.4.0", "2.3.0", "2.2.0")).toEqual(["2.4.0", "2.3.0"]);
    expect(since("2.9.0", "2.10.0", "2.10.0", "2.9.0")).toEqual(["2.10.0"]);
  });

  it("leads with the release a patch follows, unless that was seen already", () => {
    expect(since("2.3.0", "2.4.1", "2.4.1", "2.4.0", "2.3.0")).toEqual(["2.4.0", "2.4.1"]);
    expect(since("2.4.0", "2.4.1", "2.4.1", "2.4.0", "2.3.0")).toEqual(["2.4.1"]);
  });

  it("is nothing without notes for the running version, or going back to an older one", () => {
    expect(since("2.3.0", "2.4.2", "2.4.0", "2.3.0")).toEqual([]);
    expect(since("2.4.0", "2.3.0", "2.4.0", "2.3.0")).toEqual([]);
  });
});

describe("Kleio's notes", () => {
  it("are newest first, and never upstream's", () => {
    const versions = KLEIO_RELEASES.map((one) => one.version);
    expect(versions).toEqual(
      [...versions].sort((a, b) => b.localeCompare(a, "en", { numeric: true })),
    );
    expect(versions).not.toContain(CHANGELOG[0]!.version);
  });

  it.each(KLEIO_RELEASES)("say $version in five short changes at most", ({ changes, ...one }) => {
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.length).toBeLessThanOrEqual(5);
    expect(one.title.length).toBeLessThanOrEqual(32);
    expect(one.body.length).toBeLessThanOrEqual(100);
    for (const { name, text } of changes) {
      expect(name.length, name).toBeLessThanOrEqual(36);
      expect(text.length, text).toBeLessThanOrEqual(48);
    }
  });
});
