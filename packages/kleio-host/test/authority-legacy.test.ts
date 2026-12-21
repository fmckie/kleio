import { readFileSync, writeFileSync } from "node:fs";
import { it, expect } from "vitest";
import { legacy, isolated } from "./authority-fixture.js";
import { hostPaths } from "../src/paths.js";

it("v1 shares the registry, accepts an unrelated admin and a mismatched file", async () => {
  const { p, devices, add, init, kc } = await legacy();
  init();
  expect(kc.decrypt(devices[0]!.encToken)).toEqual({
    ok: true,
    value: readFileSync(p.adminToken, "utf8"),
  });
  devices[0]!.revoked = true;
  add({ admin: true });
  const ordinary = add();
  writeFileSync(p.adminToken, ordinary.token);
  init();
  expect(devices).toHaveLength(3);
  expect(readFileSync(p.adminToken, "utf8") === ordinary.token).toBe(true);
});
it("v1 retries create a second admin after a failed write and another after revocation", async () => {
  const { devices, init } = await legacy();
  expect(() => init(true)).toThrow("interrupted");
  init();
  expect(devices).toHaveLength(2);
  for (const row of devices) row.revoked = true;
  init();
  expect(devices).toHaveLength(3);
});
it("refuses the configured or default host", () =>
  expect(() => isolated(hostPaths())).toThrow("not isolated"));
