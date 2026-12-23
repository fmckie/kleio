import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { isMachO } from "./macos-release-checks.mjs";

const workspace = fileURLToPath(new URL("../../", import.meta.url));

function buildRoots(env) {
  // A scratch HOME can hide the real developer path used by pnpm and the toolchain.
  const roots = [
    homedir(),
    userInfo().homedir,
    workspace,
    env.CARGO_HOME,
    env.RUSTUP_HOME,
    env.CARGO_TARGET_DIR,
  ];
  const paths = new Set();
  for (const root of roots.filter(Boolean)) {
    const path = resolve(workspace, root);
    paths.add(path);
    if (existsSync(path)) paths.add(realpathSync(path));
  }
  return [...paths].filter((path) => path !== sep).sort((a, b) => a.length - b.length);
}

// Cargo's encoded form keeps a path with spaces in one rustc argument.
export function portableRustEnv(env = process.env) {
  const flags =
    env.CARGO_ENCODED_RUSTFLAGS || env.RUSTFLAGS?.split(/\s+/).filter(Boolean).join("\x1f");
  const remap = buildRoots(env).map((path) => `--remap-path-prefix=${path}=/kleio-build`);
  // The Mach-O debug map also records absolute object paths from native dependencies.
  const args = [flags, ...remap, "-Clink-arg=-Wl,-S"];
  return { ...env, CARGO_ENCODED_RUSTFLAGS: args.filter(Boolean).join("\x1f") };
}

// These exact upstream binaries already contain their own /Users/runner paths before staging.
const vendorBinaries = new Map([
  [
    "opensrc/bin/opensrc-darwin-arm64",
    "fdc3f6cf8c36e6b9ed35a3004745381232ad2e0765b31286adf8d59546f75be3",
  ],
  [
    "opensrc/bin/opensrc-darwin-x64",
    "fb87e2fac9704b2a5a8d0512b3e28bf9321a95f7fdbd5ba894f683fd827e35db",
  ],
  [
    "@img/sharp-libvips-darwin-arm64/lib/libvips-cpp.8.18.7.dylib",
    "c1a5b5633b21aeb8a229abf7d062e07e4d778c0b44ed43cd1f93362bda58c322",
  ],
]);

// Returns the upstream binaries it let through. Signing changes their bytes, so the check on
// the signed app takes that list from the check made just before signing.
export function checkBuildPaths(
  root,
  env = process.env,
  { modules = "node_modules", signed } = {},
) {
  const prefixes = buildRoots(env).map((path) => Buffer.from(path + sep));
  const upstream = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const bytes = readFileSync(path);
    if (prefixes.some((prefix) => bytes.includes(prefix))) {
      const packagePath = relative(join(root, modules), path).split(sep).join("/");
      const expected = vendorBinaries.get(packagePath);
      const known = signed
        ? signed.includes(packagePath)
        : expected && createHash("sha256").update(bytes).digest("hex") === expected;
      if (!known) throw new Error(`Local build path in ${relative(root, path)}`);
      upstream.push(packagePath);
    }
  }
  return upstream;
}

export function checkMacResources({ host, sidecar, runtime, version, installer }) {
  if (
    readFileSync(join(host, "VERSION"), "utf8") !== `${version}\n` ||
    !readFileSync(join(host, "install-mini.sh")).equals(readFileSync(installer))
  ) {
    throw new Error("Stale Mac host resources");
  }
  for (const dir of [host, sidecar, dirname(runtime)]) {
    if (
      !lstatSync(dir).isDirectory() ||
      readdirSync(dir, { recursive: true, withFileTypes: true }).some(
        (entry) => !entry.isDirectory() && !entry.isFile(),
      )
    ) {
      throw new Error(`Linked Mac resource in ${basename(dir)}`);
    }
    checkBuildPaths(dir);
  }
  for (const file of [join(host, "dist/cli.js"), join(sidecar, "app-sidecar.mjs")]) {
    if (!statSync(file).isFile() || !statSync(file).size)
      throw new Error(`Empty Mac resource: ${basename(file)}`);
  }
  for (const path of [
    runtime,
    join(host, "bin/kleio-link-host"),
    join(host, "dist/bin/kleio-capture"),
  ]) {
    if (!isMachO(readFileSync(path)) || !(statSync(path).mode & 0o111)) {
      throw new Error(`Not a Mac executable: ${basename(path)}`);
    }
  }
}

// pnpm's shims point into its virtual store, not the flattened payload.
export function relocateMacShim(sidecar, shim) {
  const source = readFileSync(shim, "utf8");
  if (!source.startsWith("#!/bin/sh\nbasedir=$(dirname ")) {
    if (source.startsWith("#!") && /NODE_PATH=|\.pnpm\//.test(source)) {
      throw new Error(`Unsupported package launcher: ${basename(shim)}`);
    }
    return;
  }
  const dir = dirname(shim);
  const target = source.match(/"\$basedir\/(\.\.\/[^"\n]+)"\s+"\$@"/)?.[1];
  const modules = join(sidecar, "node_modules");
  const pkg = target?.includes("/node_modules/")
    ? resolve(modules, target.split("/node_modules/").at(-1))
    : resolve(dir, target ?? "");
  const name = relative(modules, pkg);
  if (
    !target ||
    !/^[\w@./+-]+$/.test(name) ||
    name.startsWith("../") ||
    !existsSync(pkg) ||
    !statSync(pkg).isFile() ||
    !realpathSync(pkg).startsWith(realpathSync(modules) + sep)
  ) {
    throw new Error(`Unresolved pnpm launcher: ${basename(shim)}`);
  }
  const bytes = readFileSync(pkg);
  const native = isMachO(bytes);
  if (
    native
      ? !(statSync(pkg).mode & 0o111)
      : !bytes.toString("utf8", 0, 32).startsWith("#!/usr/bin/env node\n")
  ) {
    throw new Error(`Unsupported pnpm target: ${name}`);
  }
  // The same sidecar runs from Contents/Resources and the installed host-code tree.
  const runtime = native
    ? ""
    : `case "$sidecar" in
  */Contents/Resources/sidecar) node="$sidecar/../../MacOS/ggnode" ;;
  *) node="$sidecar/../bin/ggnode" ;;
esac
`;
  writeFileSync(
    shim,
    `#!/bin/sh
set -eu
sidecar=$(CDPATH= cd -P "$(dirname "$0")/${relative(dir, sidecar)}" && pwd)
${runtime}exec ${native ? "" : '"$node" '}"$sidecar/node_modules/${name}" "$@"
`,
  );
}
