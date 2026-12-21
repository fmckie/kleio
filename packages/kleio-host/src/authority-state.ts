import { createHash } from "node:crypto";
import {
  mkdirSync,
  rmdirSync,
  fsyncSync,
  lstatSync,
  readFileSync,
  realpathSync,
  openSync,
  closeSync,
  constants,
  fstatSync,
} from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { authorityPaths, type HostPaths } from "./paths.js";

export function digest(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
export function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}
export function checked(path: string, dir = false, privateMode = true) {
  const s = lstatSync(path);
  if (
    (dir ? !s.isDirectory() : !s.isFile() || s.nlink !== 1) ||
    (process.platform !== "win32" &&
      (s.uid !== process.getuid?.() || (privateMode && (s.mode & 0o777) !== (dir ? 0o700 : 0o600))))
  )
    throw Error("recovery_required");
  return s;
}
export function bytes(path: string, privateMode = true) {
  const before = checked(path, false, privateMode);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const s = fstatSync(fd);
    if (s.ino !== before.ino || s.dev !== before.dev || s.size > 64 * 1024 * 1024)
      throw Error("recovery_required");
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function rootIdentity(p: HostPaths) {
  const stat = checked(p.home, true);
  return digest(JSON.stringify([realpathSync(p.home), stat.dev, stat.ino]));
}
export type Layout =
  "absent" | "legacy" | "committed" | "incompatible" | "recovery_required" | "interrupted" | "busy";
export function classify(p: HostPaths, ownsWriter = false): Layout {
  const a = authorityPaths(p);
  try {
    if (!isAbsolute(p.home) || resolve(p.home) !== p.home || dirname(p.home) === p.home)
      return "recovery_required";
    if (!ownsWriter && present(a.writer)) return "busy";
    if (!present(p.home)) {
      const parent = checked(dirname(p.home), true, false);
      if ((process.platform !== "win32" && (parent.mode & 0o022) !== 0) || present(a.reservation))
        return "recovery_required";
      return "absent";
    }
    checked(p.home, true, false);
    if (present(a.reservation)) {
      const journal = JSON.parse(bytes(a.reservation).toString());
      if (journal.version !== 2) return "incompatible";
      if (journal.root !== rootIdentity(p)) return "recovery_required";
      if (!present(p.secureDir)) return "interrupted";
      checked(p.secureDir, true);
      if (present(p.adminToken)) return "recovery_required";
      if (!present(a.manifest)) return "interrupted";
      if (JSON.parse(bytes(a.manifest).toString()).version !== 2) return "incompatible";
      if (JSON.parse(bytes(p.registry).toString()).version !== 2) return "incompatible";
      return "committed";
    }
    checked(p.secureDir, true);
    if (present(a.manifest)) return "recovery_required";
    const schema = JSON.parse(bytes(p.registry).toString()).version;
    return schema === 1 ? "legacy" : schema === 2 ? "recovery_required" : "incompatible";
  } catch {
    return "recovery_required";
  }
}

export async function withWriter<T>(p: HostPaths, fn: () => Promise<T>): Promise<T> {
  const path = authorityPaths(p).writer;
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch {
    throw Error("busy");
  }
  const own = lstatSync(path);
  let result: T;
  let held: boolean;
  try {
    result = await fn();
  } finally {
    const current = lstatSync(path, { throwIfNoEntry: false });
    held = current?.isDirectory() === true && own.ino === current.ino && own.dev === current.dev;
    if (held) rmdirSync(path);
  }
  if (!held) throw Error("busy");
  return result;
}
export function flush(path: string, dir = false) {
  if (dir && process.platform === "win32") return;
  const fd = openSync(path, dir ? "r" : "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
