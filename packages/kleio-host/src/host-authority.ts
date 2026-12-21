import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  type KeyObject,
} from "node:crypto";
import { mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { authorityPaths, type HostPaths } from "./paths.js";
import { ensureSecure, writePrivate } from "./secure-dir.js";
import type { SecretLock } from "./acl.js";
import { bytes, classify, digest, flush, rootIdentity, withWriter } from "./authority-state.js";
import { createDeviceRegistry, isDeviceRecord, isLinkKey } from "./device-registry.js";
import { createFileKeychain } from "./file-keychain.js";
import { linkPublicKey } from "./link-secrets.js";
import { isNodeId, nodeIdFromLinkKey, nodeIdFromPublicUrl } from "./node-id.js";

export interface Authority {
  version: 2;
  installation: string;
  generation: number;
  verifier: string;
  status: "active" | "retired";
  recovery: string | null;
  operation: string;
  roots: string;
  firstKey: string | null;
}
export type Intent = { operation: string; firstKey: string | null };
export const operationId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function publicPart(key: KeyObject) {
  return createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64url");
}
export function privatePart(key: KeyObject) {
  return key.export({ type: "pkcs8", format: "der" });
}
export function roots(p: HostPaths) {
  const parts = [p.masterKey, p.controlRootKey, p.linkKey, p.linkPairKey].map((path) =>
    bytes(path),
  );
  const token = bytes(p.linkUpstreamToken);
  const name = bytes(p.nodeId);
  if (
    parts.some((x) => x.length !== 32) ||
    !/^[-_A-Za-z0-9]{43}$/.test(token.toString()) ||
    !isNodeId(name.toString().trim())
  )
    throw Error("recovery_required");
  return digest(JSON.stringify([...parts, token, name].map(digest)));
}
function validateCustomers(p: HostPaths, authority: Authority) {
  const { installation, firstKey, operation } = authority;
  const doc = JSON.parse(bytes(p.registry).toString());
  if (doc.version !== 2 || doc.installation !== installation || !Array.isArray(doc.devices))
    throw Error("recovery_required");
  const kc = createFileKeychain({ keyPath: p.masterKey });
  const ids = new Set<string>();
  const tokens = new Set<string>();
  const activeKeys = new Set<string>();
  let claimed = false;
  for (const row of doc.devices) {
    if (
      row.origin !== "customer" ||
      !isDeviceRecord(row) ||
      ids.has(row.deviceId) ||
      !operationId.test(row.deviceId)
    )
      throw Error("recovery_required");
    if (row.setupOperation !== undefined) {
      if (
        claimed ||
        row.setupOperation !== operation ||
        !row.admin ||
        !firstKey ||
        row.linkKey !== firstKey
      )
        throw Error("recovery_required");
      claimed = true;
    }
    if (!row.revoked && row.linkKey) {
      if (activeKeys.has(row.linkKey)) throw Error("recovery_required");
      activeKeys.add(row.linkKey);
    }
    const dec = kc.decrypt(row.encToken);
    if (!dec.ok || !dec.value || tokens.has(dec.value)) throw Error("recovery_required");
    ids.add(row.deviceId);
    tokens.add(dec.value);
  }
  return doc.devices.length;
}
export function verifierKey(value: string) {
  const key = createPublicKey({
    key: Buffer.from(value, "base64url"),
    type: "spki",
    format: "der",
  });
  if (
    key.asymmetricKeyType !== "ed25519" ||
    key.export({ type: "spki", format: "der" }).toString("base64url") !== value
  )
    throw Error("recovery_required");
  return key;
}
export function currentAuthority(p: HostPaths): Authority {
  return readAuthority(p, false);
}
function readAuthority(p: HostPaths, locked: boolean, staged = false): Authority {
  const a = authorityPaths(p);
  const state = classify(p, locked);
  if (state === "busy") throw Error("busy");
  if (state !== (staged ? "interrupted" : "committed"))
    throw Error(
      state === "legacy" || state === "incompatible" ? "incompatible" : "recovery_required",
    );
  const journal = JSON.parse(bytes(a.reservation).toString());
  const raw = bytes(a.manifest + (staged ? ".pending" : ""));
  const v: Authority = JSON.parse(raw.toString());
  if (
    typeof v.operation !== "string" ||
    journal.expected !== 0 ||
    journal.commit !== digest(raw) ||
    v.version !== 2 ||
    v.generation !== 1 ||
    v.installation !== journal.installation ||
    !operationId.test(v.operation) ||
    typeof v.installation !== "string" ||
    !v.installation.startsWith("host:") ||
    !operationId.test(v.installation.slice(5)) ||
    (v.firstKey !== null && !isLinkKey(v.firstKey)) ||
    (v.recovery !== null && !/^[0-9a-f]{64}$/.test(v.recovery)) ||
    v.roots !== roots(p) ||
    v.operation !== journal.operation ||
    v.firstKey !== journal.firstKey ||
    !["active", "retired"].includes(v.status)
  )
    throw Error("recovery_required");
  try {
    verifierKey(v.verifier);
  } catch {
    throw Error("recovery_required");
  }
  return v;
}
export function operatorKey(p: HostPaths, v: Authority) {
  try {
    if (v.status !== "active") throw Error();
    const raw = bytes(authorityPaths(p).key(v.generation));
    const key = createPrivateKey({ key: raw, format: "der", type: "pkcs8" });
    if (
      key.asymmetricKeyType !== "ed25519" ||
      publicPart(key) !== v.verifier ||
      !privatePart(key).equals(raw)
    )
      throw Error();
    return key;
  } catch {
    throw Error("recovery_required");
  }
}
export function preflight(p: HostPaths, operator = true) {
  return validate(p, currentAuthority(p), operator);
}
function validate(p: HostPaths, v: Authority, operator = true) {
  validateCustomers(p, v);
  if (operator) operatorKey(p, v);
  return v;
}
function sameIntent(v: Authority, intent: Intent) {
  if (intent.operation !== v.operation || intent.firstKey !== v.firstKey)
    throw Error("intent_conflict");
}
export async function provision(
  p: HostPaths,
  lock: SecretLock,
  intent: Intent,
  publicUrl?: string,
  boundary?: (step: string) => void,
) {
  if (
    !operationId.test(intent.operation) ||
    (intent.firstKey !== null && !isLinkKey(intent.firstKey))
  )
    throw Error("invalid_intent");
  const state = classify(p);
  if (!["absent", "interrupted", "committed"].includes(state))
    throw Error(state === "legacy" ? "incompatible" : state);
  return withWriter(p, async () => {
    const a = authorityPaths(p);
    const before = classify(p, true);
    if (before === "committed") {
      const v = validate(p, readAuthority(p, true));
      sameIntent(v, intent);
      return v;
    }
    if (before === "absent") {
      mkdirSync(p.home, { mode: 0o700 });
      if (!(await lock.lock(p.home, "dir")).ok) throw Error("recovery_required");
      flush(dirname(p.home), true);
      boundary?.("reserved");
      const result = await ensureSecure(p, lock);
      if (!result.ok) throw Error("recovery_required");
      const link = linkPublicKey(bytes(p.linkKey));
      if (!link.ok) throw Error("recovery_required");
      await writePrivate(
        p.nodeId,
        publicUrl ? nodeIdFromPublicUrl(publicUrl) : nodeIdFromLinkKey(link.value),
        lock,
      );
      for (const file of [
        p.masterKey,
        p.controlRootKey,
        p.linkKey,
        p.linkPairKey,
        p.linkUpstreamToken,
      ])
        flush(file);
      boundary?.("roots");
      const { privateKey } = generateKeyPairSync("ed25519");
      const v: Authority = {
        version: 2,
        installation: `host:${randomUUID()}`,
        generation: 1,
        verifier: publicPart(privateKey),
        status: "active",
        recovery: null,
        operation: intent.operation,
        firstKey: intent.firstKey,
        roots: roots(p),
      };
      await writePrivate(a.key(1), privatePart(privateKey), lock);
      boundary?.("key");
      await writePrivate(
        p.registry,
        JSON.stringify({ version: 2, installation: v.installation, devices: [] }),
        lock,
      );
      boundary?.("registry");
      const raw = JSON.stringify(v);
      await writePrivate(a.manifest + ".pending", raw, lock);
      flush(p.secureDir, true);
      flush(p.home, true);
      boundary?.("stage");
      await writePrivate(
        a.reservation,
        JSON.stringify({
          version: 2,
          root: rootIdentity(p),
          expected: 0,
          ...intent,
          installation: v.installation,
          commit: digest(raw),
        }),
        lock,
      );
      flush(dirname(p.home), true);
      boundary?.("journal");
    } else if (before !== "interrupted") throw Error("recovery_required");
    const pending = readAuthority(p, true, true);
    sameIntent(pending, intent);
    operatorKey(p, pending);
    if (validateCustomers(p, pending) !== 0) throw Error("recovery_required");
    renameSync(a.manifest + ".pending", a.manifest);
    flush(p.secureDir, true);
    boundary?.("commit");
    return validate(p, readAuthority(p, true));
  });
}

export async function openRegistry(p: HostPaths, lock: SecretLock, log?: (line: string) => void) {
  const pin = currentAuthority(p);
  let snapshot = "";
  const registry = createDeviceRegistry({
    setup: pin,
    committed: (data) => {
      snapshot = data;
    },
    installation: pin.installation,
    commit: (expected, write) =>
      withWriter(p, async () => {
        const v = readAuthority(p, true);
        if (
          v.installation !== pin.installation ||
          v.generation !== pin.generation ||
          bytes(p.registry).toString() !== expected
        )
          throw Error("stale_writer");
        await write();
      }),
    keychain: createFileKeychain({ keyPath: p.masterKey }),
    storePath: p.registry,
    linkAllowPath: p.linkAllow,
    secretLock: lock,
    log,
  });
  await withWriter(p, async () => {
    const current = readAuthority(p, true);
    if (current.installation !== pin.installation || current.generation !== pin.generation)
      throw Error("stale_writer");
    try {
      validateCustomers(p, pin);
    } catch {
      throw Error("malformed registry");
    }
    await registry.init();
  });
  return Object.assign(registry, { current: () => bytes(p.registry).toString() === snapshot });
}
