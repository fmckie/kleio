import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  lstatSync,
  realpathSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { hostPaths, type HostPaths } from "../src/paths.js";
import { createFileKeychain } from "../src/file-keychain.js";
import { ensureSecure } from "../src/secure-dir.js";
import { ok } from "../src/result.js";

export const fakeLock = { lock: async () => ok(undefined) };
const reserved = new Set<string>();
export function fixture() {
  const parent = realpathSync(tmpdir());
  if (parent === homedir()) throw Error("temp required");
  const base = mkdtempSync(join(parent, "kleio-authority-"));
  reserved.add(base);
  return hostPaths(join(base, "host"));
}
export function isolated(p: HostPaths) {
  if (
    !reserved.has(dirname(p.home)) ||
    p.home === hostPaths().home ||
    p.home === homedir() ||
    p.home !== join(dirname(p.home), "host")
  )
    throw Error("not isolated");
}
export function fingerprint(path: string): string {
  const s = lstatSync(path);
  if (s.isSymbolicLink()) throw Error("link");
  const hash = createHash("sha256").update(String(s.mode));
  if (s.isDirectory())
    for (const n of readdirSync(path).sort())
      hash.update(JSON.stringify([n, fingerprint(join(path, n))]));
  else hash.update(readFileSync(path));
  return hash.digest("hex");
}
export interface LegacyRow {
  deviceId: string;
  label: string;
  created: string;
  lastSeen: string | null;
  revoked: boolean;
  admin?: boolean;
  encToken: string;
  linkKey?: string;
  listVersion?: number;
}
export async function legacy() {
  const p = fixture();
  isolated(p);
  await ensureSecure(p, fakeLock);
  const kc = createFileKeychain({ keyPath: p.masterKey });
  const devices: LegacyRow[] = [];
  const save = () =>
    writeFileSync(p.registry, JSON.stringify({ version: 1, devices }), { mode: 0o600 });
  function add(attrs: Partial<LegacyRow> = {}) {
    const token = randomBytes(32).toString("base64url");
    const enc = kc.encrypt(token);
    if (!enc.ok) throw Error("fixture");
    const row = {
      deviceId: randomUUID(),
      label: "mini admin",
      created: new Date(0).toISOString(),
      lastSeen: null,
      revoked: false,
      encToken: enc.value,
      ...attrs,
    };
    devices.push(row);
    save();
    return { row, token };
  }
  // Frozen v1 init order: the row commits before the separate bearer file.
  function init(interrupt = false) {
    if (existsSync(p.adminToken) && devices.some((d) => d.admin && !d.revoked)) return;
    const minted = add({ admin: true });
    if (interrupt) throw Error("interrupted");
    writeFileSync(p.adminToken, minted.token, { mode: 0o600 });
  }
  save();
  return { p, devices, save, init, add, kc };
}
