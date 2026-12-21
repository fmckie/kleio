import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

export const home = userInfo().homedir;
export const cache = join(home, "Library/Caches/KleioBuild");
export const support = join(home, "Library/Application Support/KleioBuild");
export const systemPath = "/usr/bin:/bin:/usr/sbin:/sbin";
export const toolPath = [
  dirname(process.execPath),
  join(home, ".cargo/bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  systemPath,
].join(":");
export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const json = (path) => JSON.parse(readFileSync(path, "utf8"));
export function check(ok, message, code = 1) {
  if (!ok) throw Object.assign(new Error(message), { publicMessage: message, exit: code });
}
export function fail(error) {
  console.error(
    error.publicMessage ??
      `Stopped (${error.code || "unexpected error"}). Check permissions and prerequisites.`,
  );
  process.exitCode = error.exit ?? 1;
}
export function entry(url) {
  return (
    process.argv[1] &&
    process.argv[1] !== "-" &&
    realpathSync(process.argv[1]) === fileURLToPath(url)
  );
}
export function stat(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}
export function owned(path, directory = true) {
  check(typeof process.getuid === "function", "Requires POSIX ownership checks.");
  const s = stat(path);
  check(
    s?.uid === process.getuid() &&
      (directory ? s.isDirectory() : s.isFile() && s.nlink === 1) &&
      !(s.mode & 0o022) &&
      realpathSync(path) === path,
    `Unsafe owner, permissions or link: ${path}`,
  );
  return s;
}
export function privateDir(path) {
  if (!stat(path)) {
    if (!stat(dirname(path))) privateDir(dirname(path));
    owned(dirname(path));
    mkdirSync(path, { mode: 0o700 });
  }
  check(!(owned(path).mode & 0o077), `Expected a private directory: ${path}`);
  return path;
}
export function save(path, data) {
  privateDir(dirname(path));
  if (stat(path)) owned(path, false);
  const tmp = `${path}.${randomUUID()}`;
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx", flush: true });
  renameSync(tmp, path);
}
export function git(root, ...args) {
  try {
    return execFileSync(
      "/usr/bin/git",
      [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-C",
        root,
        ...args,
      ],
      {
        env: {
          PATH: systemPath,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_NO_LAZY_FETCH: "1",
        },
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } catch {
    check(false, `Git ${args[0]} failed. Check the checkout at ${root}.`);
  }
}
export function changes(root) {
  const rows = git(root, "status", "--porcelain=v1", "-z", "--no-renames", "-uall")
    .split("\0")
    .filter(Boolean);
  return {
    rows,
    head: git(root, "rev-parse", "HEAD").trim(),
    branch: git(root, "rev-parse", "--abbrev-ref", "HEAD").trim(),
    untracked: rows.filter((r) => r.startsWith("??")).length,
  };
}
export function checkout(root, expected) {
  const common = join(expected, ".git");
  const dir = owned(root),
    repo = owned(common);
  check(
    root === expected &&
      git(root, "rev-parse", "--show-toplevel").trim() === root &&
      resolve(root, git(root, "rev-parse", "--git-common-dir").trim()) === common,
    "Checkout moved or substituted. Use the original main checkout.",
  );
  for (const file of [
    "package.json",
    "gg-app/package.json",
    "packages/kleio-host/package.json",
    "gg-app/src-tauri/tauri.conf.json",
  ])
    owned(join(root, file), false);
  check(
    json(join(root, "package.json")).name === "gg-framework" &&
      json(join(root, "gg-app/package.json")).name === "gg-app" &&
      json(join(root, "packages/kleio-host/package.json")).name === "@kleio/host" &&
      json(join(root, "gg-app/src-tauri/tauri.conf.json")).identifier === "com.kleio.app",
    "Unexpected Kleio manifests.",
  );
  check(
    git(root, "merge-base", "--is-ancestor", "d26b3e61f97c4870601e79a5a454d4a597b70652", "HEAD") ===
      "",
    "Unexpected repository history.",
  );
  return [root, dir.dev, dir.ino, repo.dev, repo.ino].join(":");
}
export async function confirm(phrase) {
  check(process.stdin.isTTY && process.stdout.isTTY, "Interactive terminal required.", 2);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    check((await rl.question(`Type ${phrase} to proceed: `)) === phrase, "Cancelled.", 2);
  } finally {
    rl.close();
  }
}
