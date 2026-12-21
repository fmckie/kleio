import { existsSync, renameSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { it, expect } from "vitest";
import { legacy, fixture, fingerprint } from "./authority-fixture.js";
import { assess } from "../src/authority-migration.js";
import { classify, withWriter } from "../src/authority-state.js";
import { authorityPaths } from "../src/paths.js";
it.each(["valid", "multiple", "missing", "orphan", "conflicting", "revoked", "corrupt", "unknown"])(
  "assesses %s v1 without writes or identifiers",
  async (kind) => {
    const { p, init, add, save, devices } = await legacy();
    if (kind !== "missing") init();
    const { row, token } = add({ admin: kind === "multiple" });
    if (kind === "orphan") devices.shift();
    if (kind === "conflicting") row.deviceId = devices[0]!.deviceId;
    if (kind === "revoked") devices[0]!.revoked = true;
    save();
    if (kind === "corrupt") writeFileSync(p.registry, "{");
    if (kind === "unknown") writeFileSync(p.registry, '{"version":44}');
    const before = fingerprint(p.home);
    const report = assess(p);
    expect(report.blockers.length).toBeGreaterThan(0);
    expect(fingerprint(p.home)).toBe(before);
    for (const secret of [row.label, row.deviceId, row.encToken, token])
      expect(JSON.stringify(report).includes(secret)).toBe(false);
    if (kind === "valid")
      expect(report).toMatchObject({ layout: "legacy", counts: { total: 2, activeAdmins: 1 } });
  },
);
it("absence is not an empty directory, previous reservation, symlink or unowned writer", () => {
  const p = fixture();
  expect(classify(p)).toBe("absent");
  writeFileSync(authorityPaths(p).reservation, "x");
  expect(classify(p)).toBe("recovery_required");
  const b = fixture();
  mkdirSync(b.home);
  expect(classify(b)).toBe("recovery_required");
  symlinkSync(b.home, p.home, "junction");
  expect(classify(p)).toBe("recovery_required");
  mkdirSync(authorityPaths(b).writer);
  expect(classify(b)).toBe("busy");
});
it("leaves a replaced writer lock alone", async () => {
  const p = fixture();
  const { writer } = authorityPaths(p);
  await expect(
    withWriter(p, async () => {
      renameSync(writer, writer + ".previous");
      mkdirSync(writer);
    }),
  ).rejects.toThrow("busy");
  expect(existsSync(writer)).toBe(true);
  expect(classify(p)).toBe("busy");
});
