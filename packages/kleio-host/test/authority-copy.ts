import { generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { mkdirSync, readdirSync, lstatSync, writeFileSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { bytes, checked, digest, flush, rootIdentity, withWriter } from "../src/authority-state.js";
import {
  legacyRecords,
  reviewEvidence,
  type HistoricalEvidence,
} from "../src/authority-migration.js";
import {
  preflight,
  privatePart,
  publicPart,
  roots,
  type Authority,
} from "../src/host-authority.js";
import { verified } from "../src/authority-recovery.js";
import { createFileKeychain } from "../src/file-keychain.js";
import { type HostPaths, authorityPaths } from "../src/paths.js";
import { writePrivate } from "../src/secure-dir.js";
import { fixture, isolated, fakeLock } from "./authority-fixture.js";

export function inventory(p: HostPaths) {
  isolated(p);
  const files: { name: string; mode: number; hash: string | null }[] = [];
  function visit(name: string) {
    const path = join(p.home, name);
    const dir = lstatSync(path).isDirectory();
    const info = checked(path, dir);
    files.push({ name, mode: info.mode & 0o777, hash: dir ? null : digest(bytes(path)) });
    if (dir) for (const n of readdirSync(path).sort()) visit(join(name, n));
  }
  visit("");
  return JSON.stringify(files);
}
function transfer(source: HostPaths, expected: string, exclude: string[] = []) {
  if (inventory(source) !== expected) throw Error("inventory_mismatch");
  const dest = fixture();
  isolated(dest);
  for (const { name, mode, hash } of JSON.parse(expected)) {
    const input = join(source.home, name);
    if (exclude.includes(input)) continue;
    const path = join(dest.home, name);
    if (hash === null) mkdirSync(path, { mode });
    else {
      const data = bytes(input);
      if (digest(data) !== hash) throw Error("changed");
      writeFileSync(path, data, { mode, flag: "wx" });
      flush(path);
    }
  }
  if (inventory(source) !== expected) throw Error("changed");
  return dest;
}
export async function capture(p: HostPaths, signer: KeyObject) {
  isolated(p);
  return withWriter(p, async () => {
    const expected = inventory(p);
    const backup = transfer(p, expected);
    if (inventory(backup) !== expected) throw Error("incomplete");
    return {
      backup,
      expected,
      signature: sign(null, Buffer.from("kleio.backup:" + expected), signer).toString("base64url"),
    };
  });
}
export function restore(snapshot: Awaited<ReturnType<typeof capture>>, pin: string) {
  const { backup, expected, signature } = snapshot;
  if (!verified(pin, "kleio.backup:" + expected, signature)) throw Error("bad_inventory");
  const copy = transfer(backup, expected);
  if (inventory(copy) !== expected) throw Error("incomplete");
  roots(copy);
  const kc = createFileKeychain({ keyPath: copy.masterKey });
  for (const r of legacyRecords(bytes(copy.registry)))
    if (!kc.decrypt(r.encToken).ok) throw Error("bad_credential");
  return copy;
}
export async function transition(
  copy: HostPaths,
  anchor: Parameters<typeof reviewEvidence>[1],
  evidence: HistoricalEvidence,
  history: string,
  approval: string,
) {
  isolated(copy);
  const expected = inventory(copy);
  const plan = reviewEvidence(copy, anchor, digest(expected), evidence, history, approval);
  const raw = bytes(copy.registry);
  if (inventory(copy) !== expected) throw Error("changed");
  const rows = legacyRecords(raw);
  const disposition = new Map(plan.records.map((r) => [r.idDigest, r.disposition]));
  const devices = rows
    .filter((r) => disposition.get(digest(r.deviceId)) === "preserve_customer")
    .map((r) => ({ ...r, origin: "customer" }));
  const retired = rows
    .filter((r) => disposition.get(digest(r.deviceId)) === "retire_internal")
    .map(({ deviceId, revoked }) => ({ deviceId, revoked }));
  if (rows.length !== plan.records.length || devices.length + retired.length !== rows.length)
    throw Error("unresolved_records");
  const dest = transfer(copy, expected, [copy.registry, copy.adminToken, copy.linkAllow]);
  const a = authorityPaths(dest);
  const key = generateKeyPairSync("ed25519").privateKey;
  const v: Authority = {
    version: 2,
    generation: 1,
    operation: randomUUID(),
    installation: anchor.installation,
    firstKey: null,
    verifier: publicPart(key),
    roots: roots(dest),
    recovery: digest(anchor.owner),
    status: "active",
  };
  const manifest = JSON.stringify(v);
  await writePrivate(
    dest.registry,
    JSON.stringify({ version: 2, installation: v.installation, devices }),
    fakeLock,
  );
  await writePrivate(
    join(dest.secureDir, "retired-internal.json"),
    JSON.stringify(retired),
    fakeLock,
  );
  await writePrivate(a.key(1), privatePart(key), fakeLock);
  await writePrivate(
    a.reservation,
    JSON.stringify({
      version: 2,
      operation: v.operation,
      expected: 0,
      installation: v.installation,
      firstKey: null,
      root: rootIdentity(dest),
      commit: digest(manifest),
    }),
    fakeLock,
  );
  await writePrivate(a.manifest + ".pending", manifest, fakeLock);
  flush(dest.secureDir, true);
  flush(dirname(dest.home), true);
  if (inventory(copy) !== expected) throw Error("changed");
  renameSync(a.manifest + ".pending", a.manifest);
  flush(dest.secureDir, true);
  preflight(dest);
  return dest;
}
export function checkpoint(p: HostPaths) {
  const v = preflight(p, false);
  return digest(JSON.stringify([v.installation, v.generation, inventory(p), v.operation]));
}
export function restoredV2(p: HostPaths, trusted: string) {
  if (checkpoint(p) !== trusted) throw Error("continuity_unproven");
  const copy = transfer(p, inventory(p));
  const journal = JSON.parse(bytes(authorityPaths(p).reservation).toString());
  const path = authorityPaths(copy).reservation;
  writeFileSync(path, JSON.stringify({ ...journal, root: rootIdentity(copy) }), {
    mode: 0o600,
    flag: "wx",
  });
  flush(path);
  flush(dirname(path), true);
  preflight(copy);
  if (checkpoint(p) !== trusted || checkpoint(copy) !== trusted) throw Error("continuity_unproven");
  return copy;
}
export function select(active: HostPaths, candidate: HostPaths, trusted: string) {
  if (checkpoint(active) !== trusted || checkpoint(candidate) !== trusted)
    throw Error("continuity_unproven");
  return candidate;
}
