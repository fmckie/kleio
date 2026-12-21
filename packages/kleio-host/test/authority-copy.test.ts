import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { chmodSync, existsSync, writeFileSync, symlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { it, expect } from "vitest";
import { legacy, fakeLock } from "./authority-fixture.js";
import {
  restoredV2,
  capture,
  inventory,
  restore,
  transition,
  select,
  checkpoint,
} from "./authority-copy.js";
import { bytes, digest } from "../src/authority-state.js";
import { assess, type HistoricalEvidence } from "../src/authority-migration.js";
import { openRegistry, publicPart } from "../src/host-authority.js";
import * as macaroon from "../src/macaroon.js";
const key = () => generateKeyPairSync("ed25519").privateKey;
async function source() {
  const { p, init, add, devices } = await legacy();
  for (const dir of [p.home, p.logs, p.rings, p.work]) chmodSync(dir, 0o700);
  init();
  const oldToken = bytes(p.adminToken).toString();
  const real = add({
    admin: true,
    linkKey: "a".repeat(64),
    listVersion: 9,
    push: { token: "ef".repeat(32), env: "sandbox", registeredAt: new Date(0).toISOString() },
  });
  const plain = add({ admin: false });
  add({ revoked: true });
  writeFileSync(p.nodeId, "mini.test", { mode: 0o600 });
  writeFileSync(join(p.home, "chat"), "before", { mode: 0o600 });
  writeFileSync(join(p.home, "config"), "config", { mode: 0o600 });
  const owner = key(),
    historian = key(),
    signer = key();
  const anchor = {
    installation: `host:${randomUUID()}`,
    owner: publicPart(owner),
    historian: publicPart(historian),
  };
  const statement: HistoricalEvidence = {
    installation: anchor.installation,
    sourceDigest: assess(p).sourceDigest!,
    inventoryDigest: digest(inventory(p)),
    records: devices.map((r, i) => ({
      idDigest: digest(r.deviceId),
      kind: i === 0 ? "internal" : "customer",
    })),
  };
  const approvals = (s: HistoricalEvidence) =>
    [
      sign(null, Buffer.from("kleio.history:" + JSON.stringify(s)), historian).toString(
        "base64url",
      ),
      sign(null, Buffer.from("kleio.transition:" + JSON.stringify(s)), owner).toString("base64url"),
    ] as const;
  return { p, devices, real, plain, oldToken, anchor, statement, approvals, signer };
}
it("restores a signed inventory to an empty root before conversion and refuses stale rollback", async () => {
  const { p, devices, real, plain, oldToken, anchor, statement, approvals, signer } =
    await source();
  const before = inventory(p);
  const snap = await capture(p, signer);
  const start = performance.now();
  const restored = restore(snap, publicPart(signer));
  const elapsed = performance.now() - start;
  expect(inventory(restored) === before).toBe(true);
  console.info(
    `Synthetic restore + verification: ${elapsed.toFixed(2)} ms, ${JSON.parse(before).length} entries`,
  );
  const credential = macaroon.mint(
    bytes(p.controlRootKey).toString("base64url"),
    real.row.deviceId,
    [macaroon.nodeCaveat("mini.test")],
  );
  const dest = await transition(restored, anchor, statement, ...approvals(statement));
  expect(inventory(p) === before).toBe(true);
  expect(inventory(restored) === before).toBe(true);
  expect(existsSync(dest.adminToken)).toBe(false);
  const reg = await openRegistry(dest, fakeLock);
  expect(reg.authenticate(oldToken)).toBeNull();
  expect(reg.authenticate(real.token)?.deviceId).toBe(real.row.deviceId);
  expect(reg.authenticate(plain.token)?.admin).toBe(false);
  expect(
    JSON.stringify(JSON.parse(bytes(dest.registry).toString()).devices) ===
      JSON.stringify(devices.slice(1).map((row) => ({ ...row, origin: "customer" }))),
  ).toBe(true);
  expect(
    macaroon.verify(bytes(dest.controlRootKey).toString("base64url"), credential, {
      now: new Date(),
      nodeId: "mini.test",
    }).ok,
  ).toBe(true);
  const prior = checkpoint(dest);
  const fallback = restoredV2(dest, prior);
  expect(fallback.home).not.toBe(dest.home);
  expect(select(dest, fallback, prior)).toBe(fallback);
  const reopened = await openRegistry(fallback, fakeLock);
  expect(reopened.authenticate(real.token)?.admin).toBe(true);
  expect(reopened.authenticate(plain.token)?.admin).toBe(false);
  expect(reopened.authenticate(oldToken)).toBeNull();
  expect(bytes(join(fallback.home, "chat")).toString()).toBe("before");
  expect((await reg.mint("later")).ok).toBe(true);
  await reg.revoke(real.row.deviceId);
  writeFileSync(join(dest.home, "chat"), "after");
  expect(() => select(dest, dest, prior)).toThrow("continuity_unproven");
  expect(() => select(dest, fallback, prior)).toThrow("continuity_unproven");
  expect(() => select(dest, fallback, checkpoint(dest))).toThrow("continuity_unproven");
  expect(() => select(dest, restored, checkpoint(dest))).toThrow();
  expect(bytes(join(dest.home, "chat")).toString()).toBe("after");
  expect(reg.authenticate(real.token)).toBeNull();
  expect(reg.list().at(-1)?.label).toBe("later");
  const latest = checkpoint(dest);
  const forward = restoredV2(dest, latest);
  const { fixtureCli } = await import("./authority-cli.js");
  await fixtureCli(forward)(["preflight"]);
  const checked = await openRegistry(select(dest, forward, latest), fakeLock);
  expect(checked.authenticate(real.token)).toBeNull();
  expect(checked.authenticate(plain.token)?.admin).toBe(false);
  expect(checked.list().at(-1)?.label).toBe("later");
  expect(bytes(join(forward.home, "chat")).toString()).toBe("after");
  expect(inventory(p) === before).toBe(true);
});
it("blocks missing, conflicting or stale provenance and tampering before selection", async () => {
  const { p, anchor, statement, approvals, signer } = await source();
  const snap = await capture(p, signer);
  expect(() => restore(snap, publicPart(key()))).toThrow("bad_inventory");
  const copy = restore(snap, publicPart(signer));
  const [history, approval] = approvals(statement);
  await expect(transition(copy, anchor, statement, history, "")).rejects.toThrow("blocked");
  const mismatched = {
    ...statement,
    records: statement.records.map((r) => ({ ...r, kind: "customer" as const })),
  };
  await expect(transition(copy, anchor, mismatched, ...approvals(mismatched))).rejects.toThrow(
    "blocked",
  );
  const conflict = { ...statement, records: [...statement.records, statement.records[0]!] };
  await expect(transition(copy, anchor, conflict, ...approvals(conflict))).rejects.toThrow(
    "unresolved",
  );
  writeFileSync(copy.masterKey, Buffer.alloc(32));
  await expect(transition(copy, anchor, statement, history, approval)).rejects.toThrow("blocked");
  renameSync(snap.backup.registry, snap.backup.registry + ".partial");
  expect(() => restore(snap, publicPart(signer))).toThrow("inventory_mismatch");
  symlinkSync(p.home, join(p.home, "cycle"), "junction");
  await expect(capture(p, signer)).rejects.toThrow("recovery_required");
});

it("requires independent approval of this exact inventory and complete device history", async () => {
  const { p, anchor, statement, approvals, signer } = await source();
  const copy = restore(await capture(p, signer), publicPart(signer));
  const before = inventory(p);
  const [history, approval] = approvals(statement);
  const shared = { ...anchor, historian: anchor.owner };
  await expect(transition(copy, shared, statement, history, approval)).rejects.toThrow("blocked");
  for (const wrong of [
    { ...statement, installation: `host:${randomUUID()}` },
    { ...statement, inventoryDigest: digest("another inventory") },
    { ...statement, sourceDigest: digest("another source") },
  ]) {
    await expect(transition(copy, anchor, wrong, ...approvals(wrong))).rejects.toThrow("blocked");
  }
  const incomplete = { ...statement, records: statement.records.slice(0, -1) };
  await expect(transition(copy, anchor, incomplete, ...approvals(incomplete))).rejects.toThrow(
    "unresolved",
  );
  const reordered = { ...statement, records: [...statement.records].reverse() };
  const [otherHistory, otherApproval] = approvals(reordered);
  await expect(transition(copy, anchor, statement, otherHistory, approval)).rejects.toThrow(
    "blocked",
  );
  await expect(transition(copy, anchor, statement, history, otherApproval)).rejects.toThrow(
    "blocked",
  );
  expect(inventory(copy) === before).toBe(true);
  expect(inventory(p) === before).toBe(true);
});

it("binds dispositions by ID across a fresh CLI restart and checks each later write separately", async () => {
  const { fixtureCli } = await import("./authority-cli.js");
  const { p, real, plain, oldToken, anchor, statement, approvals, signer } = await source();
  const before = inventory(p);
  const copy = restore(await capture(p, signer), publicPart(signer));
  const reversed = { ...statement, records: [...statement.records].reverse() };
  const dest = await transition(copy, anchor, reversed, ...approvals(reversed));
  const cli = fixtureCli(dest);
  await cli(["preflight"]);
  const reg = await openRegistry(dest, fakeLock);
  expect(reg.authenticate(oldToken)).toBeNull();
  expect(reg.authenticate(real.token)?.admin).toBe(true);
  expect(reg.authenticate(plain.token)?.admin).toBe(false);
  let prior = checkpoint(dest);
  expect((await reg.mint("later")).ok).toBe(true);
  expect(() => select(dest, dest, prior)).toThrow("continuity_unproven");
  prior = checkpoint(dest);
  expect((await reg.revoke(real.row.deviceId)).ok).toBe(true);
  expect(() => select(dest, dest, prior)).toThrow("continuity_unproven");
  prior = checkpoint(dest);
  writeFileSync(join(dest.home, "chat"), "new chat");
  expect(() => select(dest, dest, prior)).toThrow("continuity_unproven");
  await cli(["preflight"]);
  const reopened = await openRegistry(dest, fakeLock);
  expect(reopened.authenticate(real.token)).toBeNull();
  expect(reopened.authenticate(plain.token)?.admin).toBe(false);
  expect(inventory(p) === before).toBe(true);
  expect(inventory(copy) === before).toBe(true);
}, 15000);
