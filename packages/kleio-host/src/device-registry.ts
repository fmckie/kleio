// Per-device bearer token registry. Ported from kleio-desktop
// `src/main/pairing/device-registry.ts` (MIT) with one deliberate change: the
// old design wrote a plaintext "projection" (`~/.gg/device-tokens.json`) for a
// separate bridge process to read. Here the proxy and the registry live in one
// process, so raw tokens exist only in memory and `authenticate()` does the
// constant-time compare directly. Only v2 customer registrations can be served.

import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { flush } from "./authority-state.js";
import type { SecretLock } from "./acl.js";
import type { Keychain } from "./file-keychain.js";
import { err, ok, type Result } from "./result.js";

const STORE_SCHEMA = 2;
const FILE_MODE = 0o600;

/** Non-secret device view. */
export interface PairedDevice {
  readonly deviceId: string;
  readonly label: string;
  readonly created: string;
  readonly lastSeen: string | null;
  readonly revoked: boolean;
  /** Whether this device holds a control credential (admin). */
  readonly admin: boolean;
  /** APNs push registration, if the device (an iPhone) has one. */
  readonly push: PushRegistration | null;
  /** Live Activity push-to-start token (ActivityKit), if the iPhone sent one. */
  readonly liveStart: PushRegistration | null;
  /**
   * The device's key on the link (64 lowercase hex characters), bound when it
   * paired over the link. Null for a device paired over its own network.
   */
  readonly linkKey: string | null;
  /**
   * The link's relay list version this device last got (GET /kleio/link), or
   * null if it hasn't (link-relays.ts).
   */
  readonly listVersion: number | null;
}

export interface PushRegistration {
  /** APNs device token, hex. */
  readonly token: string;
  readonly env: "sandbox" | "production";
  readonly registeredAt: string;
}

export interface DeviceRecord {
  readonly origin?: "customer";
  readonly setupOperation?: string;
  readonly deviceId: string;
  readonly label: string;
  readonly created: string;
  lastSeen: string | null;
  revoked: boolean;
  /** Secret-backend envelope (never the raw token). */
  readonly encToken: string;
  /** Absent in records written by older hosts; treated as false. */
  readonly admin?: boolean;
  /** Absent for laptops and older records. Stored in the encrypted file. */
  push?: PushRegistration | null;
  /** Live Activity push-to-start token. Absent in older records. */
  liveStart?: PushRegistration | null;
  /** The device's link key. Absent for devices paired over their own network. */
  readonly linkKey?: string;
  /** The relay list version it last got. Absent until it has got one. */
  listVersion?: number;
}

interface StoreDocument {
  readonly installation: string;
  readonly version: number;
  readonly devices: DeviceRecord[];
}

export interface MintResult {
  readonly device: PairedDevice;
  /** The raw bearer token — handed to the device exactly once. */
  readonly token: string;
  /**
   * Devices this one replaces: live devices with the same link key, which
   * only the same phone can hold, so they're its older pairings. Revoked in
   * the same write, so one link key never has two live devices and a revoke
   * always takes the key off the allow-list.
   */
  readonly superseded: readonly string[];
}

export interface MintOptions {
  readonly valid?: () => boolean;
  readonly setupOperation?: string;
  readonly admin?: boolean;
  /** The device's key on the link, from the link listener (64 lowercase hex characters). */
  readonly linkKey?: string;
}

export type RegistryError =
  | { readonly kind: "keychain"; readonly message: string }
  | { readonly kind: "io"; readonly message: string }
  | { readonly kind: "not_found"; readonly message: string }
  | { readonly kind: "invalid"; readonly message: string };

/** A link key as iroh writes one: 64 lowercase hex characters. */
export function isLinkKey(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export const LINK_ALLOW_VERSION = 1;

/** One paired device in the link's allow-list. */
export interface LinkAllowEntry {
  readonly key: string;
  readonly deviceId: string;
  readonly label: string;
}

/**
 * `secure/link-allow.json`, which kleio-link-host reads: the keys it lets in
 * on `kleio/http/0`, and the keys only revoked devices had, which it turns
 * away as revoked rather than as unknown. It holds no token.
 */
export interface LinkAllowDocument {
  readonly version: typeof LINK_ALLOW_VERSION;
  /** Live devices with a link key, sorted by key. */
  readonly devices: readonly LinkAllowEntry[];
  /** Keys of revoked devices that no live device has, sorted. */
  readonly revoked: readonly string[];
}

export function linkAllowDocument(devices: readonly PairedDevice[]): LinkAllowDocument {
  const live = devices
    .filter((d): d is PairedDevice & { linkKey: string } => !d.revoked && d.linkKey !== null)
    .map((d) => ({ key: d.linkKey, deviceId: d.deviceId, label: d.label }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.deviceId.localeCompare(b.deviceId));
  const liveKeys = new Set(live.map((d) => d.key));
  const revoked = [
    ...new Set(
      devices.flatMap((d) =>
        d.revoked && d.linkKey !== null && !liveKeys.has(d.linkKey) ? [d.linkKey] : [],
      ),
    ),
  ].sort();
  return { version: LINK_ALLOW_VERSION, devices: live, revoked };
}

export interface DeviceRegistry {
  /** Load the store and recover raw tokens into memory. */
  init(): Promise<void>;
  settled(): Promise<void>;
  list(): PairedDevice[];
  get(deviceId: string): PairedDevice | undefined;
  mint(label: string, options?: MintOptions): Promise<Result<MintResult, RegistryError>>;
  revoke(deviceId: string, valid?: () => boolean): Promise<Result<PairedDevice[], RegistryError>>;
  /** Best-effort lastSeen update; never throws. Rate-limited by the caller. */
  touch(deviceId: string): Promise<void>;
  /**
   * Best-effort: the relay list version a device got. Writes only when it
   * changes; never throws.
   */
  setListVersion(deviceId: string, listVersion: number): Promise<void>;
  /** Set (or clear with null) a device's APNs registration. */
  setPush(
    deviceId: string,
    push: PushRegistration | null,
  ): Promise<Result<PairedDevice, RegistryError>>;
  /** Set (or clear with null) a device's Live Activity push-to-start token. */
  setLiveStart(
    deviceId: string,
    liveStart: PushRegistration | null,
  ): Promise<Result<PairedDevice, RegistryError>>;
  /**
   * Resolve a presented bearer to its device, or null. Constant-time over every
   * non-revoked token so timing never reveals which prefix matched.
   */
  authenticate(token: string): PairedDevice | null;
}

export interface DeviceRegistryDeps {
  readonly setup?: { operation: string; firstKey: string | null };
  readonly committed?: (data: string) => void;
  readonly installation?: string;
  readonly commit?: (expected: string, write: () => Promise<void>) => Promise<void>;
  readonly keychain: Keychain;
  /** Encrypted store path (0600). */
  readonly storePath: string;
  readonly now?: () => Date;
  readonly randomId?: () => string;
  readonly randomToken?: () => string;
  readonly log?: (msg: string) => void;
  /**
   * The link's allow-list (`secure/link-allow.json`): written at init and
   * after each write that changes it. Unset, there's none.
   */
  readonly linkAllowPath?: string;
  /** Locks the allow-list's temporary file before anything is in it (Windows). */
  readonly secretLock?: SecretLock;
}

function registration(value: unknown) {
  if (value === undefined || value === null) return true;
  if (typeof value !== "object") return false;
  const r = value as Partial<PushRegistration>;
  return (
    typeof r.token === "string" &&
    r.token.length > 0 &&
    (r.env === "sandbox" || r.env === "production") &&
    typeof r.registeredAt === "string"
  );
}
export function isDeviceRecord(value: unknown): value is DeviceRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.deviceId === "string" &&
    typeof record.label === "string" &&
    typeof record.created === "string" &&
    (record.lastSeen === null || typeof record.lastSeen === "string") &&
    typeof record.revoked === "boolean" &&
    typeof record.encToken === "string" &&
    registration(record.push) &&
    registration(record.liveStart) &&
    (record.admin === undefined || typeof record.admin === "boolean") &&
    (record.linkKey === undefined || isLinkKey(record.linkKey)) &&
    (record.listVersion === undefined ||
      (Number.isSafeInteger(record.listVersion) && (record.listVersion as number) >= 0))
  );
}

export function toPaired(record: DeviceRecord): PairedDevice {
  return {
    deviceId: record.deviceId,
    label: record.label,
    created: record.created,
    lastSeen: record.lastSeen,
    revoked: record.revoked,
    admin: record.admin === true,
    push: record.push ?? null,
    liveStart: record.liveStart ?? null,
    linkKey: record.linkKey ?? null,
    listVersion: record.listVersion ?? null,
  };
}

/**
 * Write-then-rename. On Windows a rename over a file that was itself just
 * renamed into place (or is briefly held by an indexer/AV scan) fails with
 * EPERM/EBUSY for a few milliseconds; POSIX never does. Retry briefly on those
 * two codes only, and clean the temp file up on any failure.
 *
 * With a `lock` (a secret), the temp file is created empty and locked before
 * the data goes in, so the secret is never on disk unlocked; a rename on the
 * same volume keeps the file's ACL. A failed lock throws, and nothing is
 * written.
 */
export async function atomicWrite(
  path: string,
  data: string,
  mode: number,
  lock?: SecretLock,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    if (lock) {
      await writeFile(tmp, "", { encoding: "utf8", mode, flag: "wx" });
      const locked = await lock.lock(tmp, "file");
      if (!locked.ok) {
        throw new Error(`could not lock ${tmp} (${locked.error.kind}): ${locked.error.message}`);
      }
      // "r+" opens the locked file as it is; it never makes a new one.
      await writeFile(tmp, data, { encoding: "utf8", flag: "r+" });
    } else {
      await writeFile(tmp, data, { encoding: "utf8", mode });
    }
    await chmod(tmp, mode);
    flush(tmp);
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(tmp, path);
        flush(dirname(path), true);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if ((code !== "EPERM" && code !== "EBUSY") || attempt >= 20) throw e;
        await new Promise((r) => setTimeout(r, 10 * (attempt + 1)));
      }
    }
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

export function createDeviceRegistry(deps: DeviceRegistryDeps): DeviceRegistry {
  const now = deps.now ?? ((): Date => new Date());
  const randomId = deps.randomId ?? randomUUID;
  const randomToken = deps.randomToken ?? ((): string => randomBytes(32).toString("base64url"));
  const log = deps.log ?? ((): void => {});
  const { keychain, storePath } = deps;
  const installation = deps.installation ?? "standalone";
  let snapshot = "";

  let records: DeviceRecord[] = [];
  /** deviceId → raw token bytes, only for records whose envelope decrypted. */
  const rawByDevice = new Map<string, Buffer>();

  function sorted(): DeviceRecord[] {
    return [...records].sort(
      (a, b) => a.created.localeCompare(b.created) || a.deviceId.localeCompare(b.deviceId),
    );
  }

  // Queue the mutation and rollback together, not just the file rename.
  let pending: Promise<void> = Promise.resolve();
  function serial<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
    return (...args: A) => {
      const next = pending.then(() => fn(...args));
      pending = next.then(
        () => {},
        () => {},
      );
      return next;
    };
  }
  async function persistStore() {
    const doc: StoreDocument = { version: STORE_SCHEMA, installation, devices: records };
    const data = `${JSON.stringify(doc, null, 2)}\n`;
    const write = async () => {
      await atomicWrite(
        storePath,
        data,
        FILE_MODE,
        deps.installation ? deps.secretLock : undefined,
      );
      await writeLinkAllow();
    };
    if (deps.commit) await deps.commit(snapshot, write);
    else await write();
    // A lost writer fence after rename must leave the reader stale, not trusted.
    snapshot = data;
    deps.committed?.(data);
  }

  /** The allow-list as last written, so an unchanged one isn't written again. */
  let writtenAllow: string | null = null;

  /**
   * Bring the allow-list up to date with `records`, in the write chain. A
   * failure is logged, and the next write tries again; it never undoes the
   * change, because the device store is the record, and kleio-host refuses a
   * revoked device's token over the link whatever the allow-list says.
   */
  async function writeLinkAllow(): Promise<void> {
    const path = deps.linkAllowPath;
    if (path === undefined) return;
    const text = `${JSON.stringify(linkAllowDocument(list()), null, 2)}\n`;
    if (text === writtenAllow) return;
    try {
      await atomicWrite(path, text, FILE_MODE, deps.secretLock);
      writtenAllow = text;
    } catch (e) {
      log(`[registry] couldn't write the link's allow-list ${path}: ${messageOf(e)}`);
    }
  }

  async function init(): Promise<void> {
    records = [];
    rawByDevice.clear();
    try {
      const raw = await readFile(storePath, "utf8");
      const parsed = JSON.parse(raw) as StoreDocument;
      if (!Array.isArray(parsed.devices) || !parsed.devices.every(isDeviceRecord))
        throw Error("device registry contains a malformed record");
      if (parsed.version !== STORE_SCHEMA || parsed.installation !== installation)
        throw Error("device registry schema is invalid");
      const ids = new Set<string>();
      for (const row of parsed.devices) {
        if (
          row.origin !== "customer" ||
          !/^[-a-zA-Z0-9]+$/.test(row.deviceId) ||
          row.deviceId === installation ||
          ids.has(row.deviceId)
        )
          throw Error("device registry contains a malformed record");
        ids.add(row.deviceId);
      }
      records = parsed.devices;
      snapshot = raw;
    } catch (e) {
      if (deps.installation || (e as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(`device registry initialization failed: ${messageOf(e)}`, { cause: e });
      }
    }
    if (!keychain.isAvailable()) {
      throw new Error("device registry: keychain unavailable at init");
    }
    for (const record of records) {
      const dec = keychain.decrypt(record.encToken);
      if (!dec.ok) {
        rawByDevice.clear();
        throw new Error(`device registry token decryption failed for ${record.deviceId}`);
      }
      rawByDevice.set(record.deviceId, Buffer.from(dec.value, "utf8"));
    }
    log(`[registry] loaded ${records.length} device(s) from ${storePath}`);
    // The allow-list may be missing or behind (a failed write, a restore).
    writtenAllow = null;
    deps.committed?.(snapshot);
    await writeLinkAllow();
  }

  function list(): PairedDevice[] {
    return sorted().map(toPaired);
  }

  function get(deviceId: string): PairedDevice | undefined {
    const record = records.find((r) => r.deviceId === deviceId);
    return record ? toPaired(record) : undefined;
  }

  async function mint(
    label: string,
    options: MintOptions = {},
  ): Promise<Result<MintResult, RegistryError>> {
    if (options.valid?.() === false) return err({ kind: "invalid", message: "issuer revoked" });
    if (
      options.setupOperation !== undefined &&
      (deps.setup?.operation !== options.setupOperation || deps.setup.firstKey !== options.linkKey)
    )
      return err({ kind: "invalid", message: "reconciliation_required" });
    const trimmed = label.trim();
    if (trimmed.length === 0) {
      return err({ kind: "io", message: "a non-empty label is required" });
    }
    const linkKey = options.linkKey;
    if (linkKey !== undefined && !isLinkKey(linkKey)) {
      return err({ kind: "invalid", message: "a link key is 64 lowercase hex characters" });
    }
    if (!keychain.isAvailable()) {
      return err({ kind: "keychain", message: "keychain unavailable; cannot mint a secure token" });
    }
    const token = randomToken();
    const enc = keychain.encrypt(token);
    if (!enc.ok) return err({ kind: "keychain", message: enc.error.message });

    const id = randomId();
    if (
      id === installation ||
      !/^[-a-zA-Z0-9]+$/.test(id) ||
      get(id) ||
      (options.setupOperation !== undefined && (!linkKey || !options.admin || records.length > 0))
    )
      return err({ kind: "invalid", message: "reconciliation_required" });
    const record: DeviceRecord = {
      origin: "customer",
      ...(options.setupOperation ? { setupOperation: options.setupOperation } : {}),
      deviceId: id,
      label: trimmed,
      created: now().toISOString(),
      lastSeen: null,
      revoked: false,
      encToken: enc.value,
      ...(options.admin ? { admin: true } : {}),
      ...(linkKey !== undefined ? { linkKey } : {}),
    };
    const older =
      linkKey === undefined ? [] : records.filter((r) => r.linkKey === linkKey && !r.revoked);
    const before = older.map((r) => ({ r, liveStart: r.liveStart }));
    for (const r of older) {
      r.revoked = true;
      r.liveStart = null;
    }
    records.push(record);
    try {
      await persistStore();
    } catch (e) {
      records = records.filter((r) => r.deviceId !== record.deviceId);
      rawByDevice.delete(record.deviceId);
      for (const { r, liveStart } of before) {
        r.revoked = false;
        r.liveStart = liveStart;
      }
      return err({ kind: "io", message: messageOf(e) });
    }
    rawByDevice.set(record.deviceId, Buffer.from(token, "utf8"));
    const superseded = older.map((r) => r.deviceId);
    if (superseded.length > 0) {
      log(
        `[registry] ${record.deviceId} paired with the link key of ${superseded.join(", ")}, which it replaces (revoked)`,
      );
    }
    return ok({ device: toPaired(record), token, superseded });
  }

  async function revoke(
    deviceId: string,
    valid?: () => boolean,
  ): Promise<Result<PairedDevice[], RegistryError>> {
    if (valid?.() === false) return err({ kind: "invalid", message: "issuer revoked" });
    const record = records.find((r) => r.deviceId === deviceId);
    if (!record) return err({ kind: "not_found", message: `no device with id ${deviceId}` });
    const was = record.revoked;
    const wasLiveStart = record.liveStart;
    record.revoked = true;
    // A revoked phone can no longer have activities started on it.
    record.liveStart = null;
    try {
      await persistStore();
    } catch (e) {
      record.revoked = was;
      record.liveStart = wasLiveStart;
      return err({ kind: "io", message: messageOf(e) });
    }
    return ok(list());
  }

  async function setPush(
    deviceId: string,
    push: PushRegistration | null,
  ): Promise<Result<PairedDevice, RegistryError>> {
    const record = records.find((r) => r.deviceId === deviceId);
    if (!record || record.revoked)
      return err({ kind: "not_found", message: `no live device ${deviceId}` });
    const previous = record.push;
    record.push = push;
    try {
      await persistStore();
    } catch (e) {
      record.push = previous;
      return err({ kind: "io", message: messageOf(e) });
    }
    return ok(toPaired(record));
  }

  async function setLiveStart(
    deviceId: string,
    liveStart: PushRegistration | null,
  ): Promise<Result<PairedDevice, RegistryError>> {
    const record = records.find((r) => r.deviceId === deviceId);
    if (!record || record.revoked)
      return err({ kind: "not_found", message: `no live device ${deviceId}` });
    const was = record.liveStart;
    record.liveStart = liveStart;
    try {
      await persistStore();
    } catch (e) {
      record.liveStart = was;
      return err({ kind: "io", message: messageOf(e) });
    }
    return ok(toPaired(record));
  }

  async function touch(deviceId: string): Promise<void> {
    const record = records.find((r) => r.deviceId === deviceId);
    if (!record) return;
    const before = record.lastSeen;
    record.lastSeen = now().toISOString();
    try {
      await persistStore();
    } catch (e) {
      record.lastSeen = before;
      log(`[registry] failed to persist lastSeen for ${deviceId}: ${messageOf(e)}`);
    }
  }

  async function setListVersion(deviceId: string, listVersion: number): Promise<void> {
    const record = records.find((r) => r.deviceId === deviceId);
    if (!record || record.listVersion === listVersion) return;
    const was = record.listVersion;
    record.listVersion = listVersion;
    try {
      await persistStore();
    } catch (e) {
      record.listVersion = was;
      log(`[registry] failed to persist the relay list version for ${deviceId}: ${messageOf(e)}`);
    }
  }

  function authenticate(token: string): PairedDevice | null {
    if (typeof token !== "string" || token.length === 0 || token.length > 512) return null;
    const presented = Buffer.from(token, "utf8");
    let match: DeviceRecord | null = null;
    // Compare against every live token, never short-circuiting, so the time
    // taken does not depend on where (or whether) the match is.
    for (const record of records) {
      const raw = rawByDevice.get(record.deviceId);
      if (!raw || raw.length !== presented.length) continue;
      const equal = timingSafeEqual(raw, presented);
      if (equal && !record.revoked && match === null) match = record;
    }
    return match ? toPaired(match) : null;
  }

  return {
    init: serial(init),
    settled: () => pending,
    list,
    setPush: serial(setPush),
    setLiveStart: serial(setLiveStart),
    get,
    mint: serial(mint),
    revoke: serial(revoke),
    touch: serial(touch),
    setListVersion: serial(setListVersion),
    authenticate,
  };
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
