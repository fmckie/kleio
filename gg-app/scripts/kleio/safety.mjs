import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import { readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { check, git, hash, json, owned, stat, systemPath } from "./common.mjs";

export function activity() {
  const run = (file, args) =>
    execFileSync(file, args, {
      encoding: "utf8",
      env: { PATH: systemPath },
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
  try {
    const ps = run("/bin/ps", ["-axww", "-o", "pid=,command="])
      .split("\n")
      .filter((line) => Number.parseInt(line) !== process.pid)
      .join("\n");
    const files = run("/usr/sbin/lsof", ["-nP", "-Fpn"]);
    check(files.includes("p" + process.pid + "\n"), "Cannot inspect processes.");
    return (path) => (ps.includes(path) || files.includes(path) ? "busy" : "idle");
  } catch {
    return () => "unknown";
  }
}
export function measure(path, device = stat(path)?.dev) {
  const s = stat(path);
  check(s && s.dev === device, "Changed path or volume.");
  let size = s.blocks * 512;
  if (s.isDirectory())
    for (const name of readdirSync(path)) size += measure(join(path, name), device);
  return size;
}
export function validateIdle(item, probe = activity()) {
  const { path, tree, scope } = item;
  owned(path);
  if (tree) {
    const rel = relative(tree, path);
    check(
      !rel.startsWith("..") &&
        git(tree, "ls-files", "-z", "--", rel) === "" &&
        git(tree, "status", "--porcelain", "-uall", "--", rel) === "" &&
        git(tree, "check-ignore", "--", rel).trim() === rel,
      "Tracked, changed or not ignored.",
    );
  }
  check(probe(scope) === "idle", "Activity detected or unknown.");
}

export function privateAllocation(path, files) {
  if (process.platform !== "darwin") return undefined;
  try {
    const size = JSON.parse(
      execFileSync(
        "/usr/bin/python3",
        ["-I", "-B", fileURLToPath(new URL("./unlink.py", import.meta.url)), "--measure"],
        {
          input: JSON.stringify({ path, files }),
          encoding: "utf8",
          env: { PATH: systemPath },
          stdio: ["pipe", "pipe", "pipe"],
        },
      ).trim(),
    );
    if (
      Number.isSafeInteger(size.bytes) &&
      Number.isSafeInteger(size.privateBytes) &&
      size.privateBytes >= 0 &&
      size.privateBytes <= size.bytes
    )
      return size;
  } catch {
    // Unsupported volumes still get an allocation upper bound.
  }
  return undefined;
}

// No source-like extensions, binaries, lockfiles, links or arbitrary Cargo subtrees.
const generated =
  /^(?:lib)?[a-zA-Z0-9_]+-[0-9a-f]{16}(?:\.[a-zA-Z0-9_.-]+\.rcgu)?\.(?:o|d|rmeta|rlib)$/;
export function compilerFiles(path) {
  const parent = owned(path);
  return readdirSync(path)
    .sort()
    .map((name) => {
      check(
        generated.test(name) || /^lib[a-zA-Z0-9_]+-[0-9a-f]{16}\.dylib$/.test(name),
        "Unrecognized file in compiler output.",
      );
      const file = join(path, name),
        s = owned(file, false);
      check(s.dev === parent.dev, "Different volume.");
      return {
        name,
        ino: s.ino,
        dev: s.dev,
        bytes: s.blocks * 512,
        digest: hash(readFileSync(file)),
      };
    });
}
export function generatedItem(slot, root, probe = activity()) {
  const path = join(slot, "target/debug/deps");
  const item = {
    path,
    scope: slot,
    kind: "verification compiler files",
    deep: true,
    activity: probe(slot),
  };
  try {
    const file = join(slot, "generated.json");
    const dir = owned(slot);
    check(!(dir.mode & 0o077) && !stat(join(slot, ".lease")), "Active lease or unsafe slot.");
    owned(file, false);
    const manifest = json(file);
    check(
      Number.isSafeInteger(manifest.used) &&
        manifest.used > 0 &&
        !stat(join(slot, ".git")) &&
        !stat(join(slot, "target/.git")) &&
        !stat(join(slot, "target/debug/.git")),
      "Invalid timestamp or nested repository.",
    );
    check(
      manifest.root === root &&
        manifest.slot === slot &&
        manifest.version === 1 &&
        manifest.directory === owned(path).ino &&
        dir.dev === stat(path).dev,
      "Invalid provenance.",
    );
    item.manifest = manifest;
    item.deep = Date.now() - manifest.used < 14 * 86400000;
    item.kind += item.deep ? " (warm)" : " (14+ days idle)";
    item.bytes = measure(path, dir.dev);
    validateIdle(item, probe);
    const files = compilerFiles(path);
    const recorded = new Map(manifest.files.map((f) => [f.name, JSON.stringify(f)]));
    check(
      files.every((f) => recorded.get(f.name) === JSON.stringify(f)),
      "Changed compiler output.",
    );
    item.files = files.filter((f) => generated.test(f.name));
    check(item.files.length, "No removable files: empty compiler output.");
    item.bytes = item.files.reduce((n, f) => n + f.bytes, 0);
    item.privateBytes = privateAllocation(path, item.files)?.privateBytes;
  } catch (e) {
    item.reason = e.publicMessage || "Missing or unverifiable build record";
  }
  return item;
}
export function removeVerified(item, inspect = activity, subset) {
  const { scope, manifest } = item;
  check(
    !item.reason && manifest && item.files && !stat(join(scope, ".lease")),
    "Protected or leased.",
  );
  const fresh = generatedItem(scope, manifest.root, inspect());
  check(
    !fresh.reason &&
      fresh.path === item.path &&
      JSON.stringify(fresh.files) === JSON.stringify(item.files) &&
      JSON.stringify(fresh.manifest) === JSON.stringify(manifest),
    "Candidate changed. Review again.",
  );
  const lock = join(scope, ".lease");
  writeFileSync(lock, JSON.stringify({ pid: process.pid, started: Date.now() }), {
    flag: "wx",
    mode: 0o600,
  });
  const id = stat(lock).ino;
  try {
    const files = subset ? fresh.files.filter((f) => subset.has(f.name)) : fresh.files;
    check(inspect()(scope) === "idle" && stat(lock)?.ino === id, "Activity changed.");
    execFileSync(
      "/usr/bin/python3",
      ["-I", "-B", fileURLToPath(new URL("./unlink.py", import.meta.url))],
      {
        input: JSON.stringify({ path: fresh.path, ino: manifest.directory, files, lease: id }),
        env: { PATH: systemPath },
        cwd: dirname(scope),
        stdio: ["pipe", "ignore", "pipe"],
      },
    );
  } finally {
    if (stat(lock)?.ino === id) unlinkSync(lock);
  }
}
