import { generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { renameSync, writeFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { it, expect } from "vitest";
import { fixture, isolated, fingerprint, fakeLock } from "./authority-fixture.js";
import {
  enroll,
  enrollment,
  prepareRecovery,
  recover,
  type RecoveryStore,
} from "../src/authority-recovery.js";
import {
  operatorKey,
  privatePart,
  provision,
  roots,
  publicPart,
  currentAuthority,
  openRegistry,
  type Authority,
} from "../src/host-authority.js";
import { bytes, withWriter, digest, flush, present } from "../src/authority-state.js";
import { authorityPaths } from "../src/paths.js";
import { writePrivate } from "../src/secure-dir.js";
import { operatorProofs, proof, signProof } from "../src/operator-proof.js";

import { createDeviceRegistry } from "../src/device-registry.js";
import { createFileKeychain } from "../src/file-keychain.js";
import type { HostPaths } from "../src/paths.js";

// No retained store, signing key or pending challenges. The independent pin is fixture-only.
async function reopen(p: HostPaths, checkpoint: string, owner: string) {
  isolated(p);
  const a = authorityPaths(p);
  const read = () => {
    const trusted = JSON.parse(bytes(checkpoint).toString());
    const v: Authority = trusted.current;
    const manifest = bytes(a.manifest);
    const intent = bytes(a.manifest + ".journal." + v.generation);
    const journal = JSON.parse(intent.toString());
    if (
      v.generation < 2 ||
      v.recovery !== digest(owner) ||
      roots(p) !== v.roots ||
      digest(manifest) !== trusted.manifest ||
      JSON.stringify(v) !== manifest.toString() ||
      JSON.stringify(journal.next) !== manifest.toString() ||
      trusted.receipt !== journal.receipt ||
      digest(intent) !== bytes(checkpoint + ".approved." + v.generation).toString()
    )
      throw Error("recovery_required");
    operatorKey(p, v);
    return v;
  };
  const v = read();
  const reg = createDeviceRegistry({
    installation: v.installation,
    keychain: createFileKeychain({ keyPath: p.masterKey }),
    storePath: p.registry,
    secretLock: fakeLock,
  });
  await reg.init();
  return { read, gate: operatorProofs(read), authenticate: reg.authenticate };
}
const key = () => generateKeyPairSync("ed25519").privateKey;
const signed = (k: KeyObject, text: string) =>
  sign(null, Buffer.from(text), k).toString("base64url");
async function drill() {
  const p = fixture();
  isolated(p);
  const a = authorityPaths(p);
  const v = await provision(p, fakeLock, { operation: randomUUID(), firstKey: null });
  const owner = key();
  let replacement = key();
  const pin = publicPart(owner);
  const signature = signed(owner, enrollment(v, pin));
  expect(() => enroll(v, pin, signature, false)).toThrow();
  expect(() => enroll(v, pin, "no", true)).toThrow();
  const enrolled = enroll(v, pin, signature, true);
  const checkpoint = fixture().home;
  await writePrivate(
    checkpoint,
    JSON.stringify({ current: enrolled, manifest: digest(bytes(a.manifest)), used: [v.verifier] }),
    fakeLock,
  );
  flush(dirname(checkpoint), true);
  let stop = "";
  let retired = false;
  const reviewed = (authority: Authority) =>
    digest(JSON.stringify([authority, digest(bytes(p.registry)), roots(p)]));
  const trusted = () =>
    JSON.parse(bytes(checkpoint).toString()) as {
      current: Authority;
      manifest: string;
      used: string[];
      receipt?: string;
    };
  const journal = (generation: number) => a.manifest + ".journal." + generation;
  const pending = (generation: number) => checkpoint + ".approved." + generation;
  function crash(at: string) {
    if (stop === at) throw Error("stop");
  }
  async function stageFile(path: string, data: string | Buffer) {
    if (!present(path)) await writePrivate(path, data, fakeLock);
    if (!bytes(path).equals(Buffer.from(data))) throw Error("intent_conflict");
    flush(path);
    flush(dirname(path), true);
  }
  const store: RecoveryStore = {
    read() {
      const { current, manifest } = trusted();
      if (roots(p) !== current.roots) throw Error("recovery_required");
      const disk = bytes(a.manifest);
      if (digest(disk) !== manifest) {
        if (
          JSON.parse(disk.toString()).generation === current.generation + 1 &&
          present(pending(current.generation + 1))
        )
          throw Error("checkpoint_pending");
        throw Error("recovery_required");
      }
      if (retired) current.status = "retired";
      return { authority: current, owner: pin, reviewed: reviewed(current) };
    },
    exclusive: (fn) => withWriter(p, fn),
    async commit(previous, next, receipt) {
      const n = next.generation;
      if (trusted().used.includes(next.verifier)) throw Error("recovery_required");
      const intent = JSON.stringify({ from: previous.reviewed, next, receipt });
      await stageFile(pending(n), digest(intent));
      crash("approval");
      await stageFile(journal(n), intent);
      crash("journal");
      await stageFile(a.key(n), privatePart(replacement));
      operatorKey(p, next);
      crash("stage");
      await stageFile(a.manifest + ".next", JSON.stringify(next));
      crash("manifest");
      if (store.read().reviewed !== previous.reviewed) throw Error("changed");
      renameSync(a.manifest + ".next", a.manifest);
      flush(p.secureDir, true);
      crash("commit");
      await finish();
    },
  };
  async function finish() {
    const old = trusted();
    const n = old.current.generation + 1;
    const raw = bytes(journal(n));
    if (retired || digest(raw) !== bytes(pending(n)).toString()) throw Error("recovery_required");
    const { next, receipt, from } = JSON.parse(raw.toString());
    if (
      from !== reviewed(old.current) ||
      next.generation !== n ||
      next.installation !== old.current.installation ||
      bytes(a.manifest).toString() !== JSON.stringify(next)
    )
      throw Error("recovery_required");
    operatorKey(p, next);
    await stageFile(
      checkpoint + ".next",
      JSON.stringify({
        current: next,
        receipt,
        manifest: digest(bytes(a.manifest)),
        used: [...old.used, next.verifier],
      }),
    );
    crash("checkpoint");
    renameSync(checkpoint + ".next", checkpoint);
    flush(dirname(checkpoint), true);
    crash("complete");
  }
  let time = 1;
  const now = () => time;
  const request = () => {
    const c = prepareRecovery(store, publicPart(replacement), now);
    const text = JSON.stringify(c);
    return [c, signed(owner, "approve:" + text), signed(replacement, "possess:" + text)] as const;
  };
  return {
    p,
    a,
    checkpoint,
    pin,
    store,
    request,
    now,
    finish: () => withWriter(p, finish),
    replace: () => {
      replacement = key();
    },
    fail: (s: string) => (stop = s),
    expire: () => (time += 120000),
    retire: () => (retired = true),
  };
}
it("fails closed with no anchor, wrong signatures, changed state, expiry or retirement", async () => {
  expect(() => prepareRecovery(undefined, "none")).toThrow("recovery_required");
  const d = await drill();
  const [c, sig, pop] = d.request();
  const before = fingerprint(d.p.home);
  for (const pair of [
    ["wrong", pop],
    [sig, "wrong"],
  ])
    await expect(recover(d.store, c, pair[0]!, pair[1]!, d.now)).rejects.toThrow();
  d.expire();
  await expect(recover(d.store, c, sig, pop, d.now)).rejects.toThrow();
  expect(fingerprint(d.p.home)).toBe(before);
  const valid = d.request();
  const reg = await openRegistry(d.p, fakeLock);
  await reg.mint("late");
  await expect(recover(d.store, ...valid, d.now)).rejects.toThrow();
  const newRequest = d.request();
  d.retire();
  await expect(recover(d.store, ...newRequest, d.now)).rejects.toThrow();
});
it.each(["approval", "journal", "stage", "manifest", "commit", "checkpoint", "complete", "none"])(
  "offline approval with no admins at %s preserves customers and fences generation one",
  async (stop) => {
    const d = await drill();
    const reg = await openRegistry(d.p, fakeLock);
    const ordinary = await reg.mint("phone");
    if (!ordinary.ok) throw Error();
    const unchanged = [
      d.p.masterKey,
      d.p.controlRootKey,
      d.p.registry,
      d.p.linkKey,
      d.p.linkPairKey,
      d.p.linkUpstreamToken,
    ].map(fingerprint);
    const gate = operatorProofs(() => d.store.read().authority);
    const challenge = gate.issue()!;
    const body = Buffer.alloc(0);
    const target = "/kleio/devices";
    const header = proof(d.p, challenge, "GET", target, body);
    renameSync(d.a.key(1), d.a.key(1) + ".lost");
    const request = d.request();
    const run = () => recover(d.store, ...request, d.now);
    d.fail(stop);
    if (stop !== "none") {
      await expect(run()).rejects.toThrow("stop");
      d.fail("");
    }
    if (stop === "commit" || stop === "checkpoint") {
      expect(() => d.store.read()).toThrow("checkpoint_pending");
      await d.finish();
    } else if (stop !== "complete") {
      expect(currentAuthority(d.p).generation).toBe(1);
      await run();
    }
    expect(d.store.read().authority.generation).toBe(2);
    expect(gate.accept(header, "GET", target, body)).toBeNull();
    const restarted = await reopen(d.p, d.checkpoint, d.pin);
    expect(restarted.authenticate(ordinary.value.token)?.admin).toBe(false);
    expect(restarted.gate.accept(header, "GET", target, body)).toBeNull();
    const fresh = restarted.gate.issue()!;
    expect(fresh.generation).toBe(2);
    const next = signProof(d.p, restarted.read(), fresh, "GET", target, body);
    expect(restarted.gate.accept(next, "GET", target, body)?.valid()).toBe(true);
    expect(restarted.gate.accept(next, "GET", target, body)).toBeNull();
    await expect(reopen(d.p, d.checkpoint, publicPart(key()))).rejects.toThrow("recovery_required");
    expect(() => currentAuthority(d.p)).toThrow("recovery_required");
    await expect(run()).rejects.toThrow();
    expect((await reg.mint("stale")).ok).toBe(false);
    expect(reg.authenticate(ordinary.value.token)?.admin).toBe(false);
    expect(
      [
        d.p.masterKey,
        d.p.controlRootKey,
        d.p.registry,
        d.p.linkKey,
        d.p.linkPairKey,
        d.p.linkUpstreamToken,
      ].map(fingerprint),
    ).toEqual(unchanged);
    expect(JSON.parse(readFileSync(d.p.registry, "utf8")).devices).toHaveLength(1);
  },
);
it("cannot finish from a locally rewritten recovery journal", async () => {
  const d = await drill();
  d.fail("commit");
  await expect(recover(d.store, ...d.request(), d.now)).rejects.toThrow("stop");
  const file = d.a.manifest + ".journal.2";
  writeFileSync(file, JSON.stringify({ ...JSON.parse(bytes(file).toString()), receipt: "forged" }));
  await expect(d.finish()).rejects.toThrow("recovery_required");
});
it("requires a fresh owner approval at each generation and rejects a restored manifest", async () => {
  const d = await drill();
  const first = d.request();
  const original = bytes(d.a.manifest);
  await recover(d.store, ...first, d.now);
  d.replace();
  const second = d.request();
  expect(await recover(d.store, ...second, d.now)).toBe(3);
  await expect(recover(d.store, ...first, d.now)).rejects.toThrow();
  writeFileSync(d.a.manifest, original);
  expect(() => d.store.read()).toThrow("recovery_required");
});
it("refuses to finish after device history changes under a pending checkpoint", async () => {
  const d = await drill();
  d.fail("commit");
  await expect(recover(d.store, ...d.request(), d.now)).rejects.toThrow("stop");
  writeFileSync(d.p.registry, "{}");
  await expect(d.finish()).rejects.toThrow("recovery_required");
});

it.each(["expiry", "retirement", "revocation"])(
  "rechecks %s inside the writer fence before accepting an approved recovery",
  async (event) => {
    const d = await drill();
    const reg = await openRegistry(d.p, fakeLock);
    const device = await reg.mint("Mac", { admin: true });
    if (!device.ok) throw Error("fixture");
    const request = d.request();
    const manifest = fingerprint(d.a.manifest);
    const fenced: RecoveryStore = {
      ...d.store,
      async exclusive(fn) {
        if (event === "expiry") d.expire();
        if (event === "retirement") d.retire();
        if (event === "revocation")
          expect((await reg.revoke(device.value.device.deviceId)).ok).toBe(true);
        return d.store.exclusive(fn);
      },
    };
    await expect(recover(fenced, ...request, d.now)).rejects.toThrow("recovery_required");
    expect(fingerprint(d.a.manifest)).toBe(manifest);
    expect(present(d.a.key(2))).toBe(false);
    expect(d.store.read().authority.generation).toBe(1);
    expect((await openRegistry(d.p, fakeLock)).list()[0]?.revoked).toBe(event === "revocation");
  },
);

it("refuses a different operation after interrupted approval and resumes only the authorized request", async () => {
  const d = await drill();
  const approved = d.request();
  d.fail("stage");
  await expect(recover(d.store, ...approved, d.now)).rejects.toThrow("stop");
  const before = fingerprint(d.p.home);
  d.fail("");
  await expect(recover(d.store, ...d.request(), d.now)).rejects.toThrow("intent_conflict");
  expect(fingerprint(d.p.home)).toBe(before);
  expect(await recover(d.store, ...approved, d.now)).toBe(2);
  expect(d.store.read().authority.verifier).toBe(approved[0].replacement);
});
