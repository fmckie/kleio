import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";

import { checkBuildPaths, portableRustEnv, relocateMacShim } from "./macos-portability.mjs";

const temps = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "portable payload "));
  temps.push(root);
  const sidecar = join(root, "sidecar");
  const shim = join("node_modules", "parent", "node_modules", ".bin", "example");
  mkdirSync(dirname(join(sidecar, shim)), { recursive: true });
  return { root, sidecar, shim };
}

function upstreamBinary(name) {
  return readFileSync(
    new URL(`../../packages/ggcoder/node_modules/opensrc/bin/${name}`, import.meta.url),
  );
}

it("rejects local build paths in binary resources without echoing their contents", () => {
  const { sidecar, shim, root } = fixture();
  const env = { CARGO_HOME: join(root, "private") };
  writeFileSync(join(sidecar, shim), `\0${join(env.CARGO_HOME, "registry", "src")}\0`);
  expect(() => checkBuildPaths(sidecar, env)).toThrow(`Local build path in ${shim}`);
});

it("distinguishes upstream runner paths from modified or misplaced binaries", () => {
  const { root, sidecar, shim } = fixture();
  const name = "opensrc-darwin-arm64";
  const path = join(sidecar, "node_modules", "opensrc", "bin", name);
  const bytes = upstreamBinary(name);
  const env = { CARGO_HOME: "/Users/runner/.cargo", CARGO_TARGET_DIR: root };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  expect(bytes.includes("/Users/runner/.cargo/")).toBe(true);
  expect(() => checkBuildPaths(sidecar, env)).not.toThrow();
  const changed = Buffer.concat([bytes, Buffer.from(join(root, "local"))]);
  writeFileSync(path, changed);
  expect(() => checkBuildPaths(sidecar, env)).toThrow("Local build path");
  writeFileSync(path, bytes);
  writeFileSync(join(sidecar, shim), process.platform === "win32" ? changed : bytes);
  expect(() => checkBuildPaths(sidecar, env)).toThrow(`Local build path in ${shim}`);
});

it("still knows an upstream binary once signing has changed its bytes", () => {
  const { root, sidecar } = fixture();
  const bytes = upstreamBinary("opensrc-darwin-arm64");
  const name = "opensrc/bin/opensrc-darwin-arm64";
  const env = { CARGO_HOME: "/Users/runner/.cargo", CARGO_TARGET_DIR: root };
  const staged = join(sidecar, "node_modules", name);
  mkdirSync(dirname(staged), { recursive: true });
  writeFileSync(staged, bytes);
  // Windows gives /Users/runner a drive letter, so there the binary has no local path to excuse.
  expect(checkBuildPaths(sidecar, env)).toEqual(process.platform === "win32" ? [] : [name]);

  const app = join(root, "Kleio.app");
  const modules = "Contents/Resources/sidecar/node_modules";
  const shipped = join(app, modules, name);
  const signed = Buffer.concat([bytes, Buffer.from(join(root, "signature"))]);
  mkdirSync(dirname(shipped), { recursive: true });
  writeFileSync(shipped, signed);
  expect(checkBuildPaths(app, env, { modules, signed: [name] })).toEqual([name]);
  expect(() => checkBuildPaths(app, env, { modules, signed: [] })).toThrow("Local build path");
  writeFileSync(join(app, modules, "other"), signed);
  expect(() => checkBuildPaths(app, env, { modules, signed: [name] })).toThrow("Local build path");
});

it("detects the login home even with a disposable HOME", () => {
  const { sidecar, shim, root } = fixture();
  writeFileSync(join(sidecar, shim), `../../../..${join(userInfo().homedir, "deps", "cli.js")}`);
  const check = new URL("./macos-portability.mjs", import.meta.url);
  const probe = `import {checkBuildPaths} from ${JSON.stringify(check.href)}; try {checkBuildPaths(process.argv[1])} catch(e) {console.log(e.message)}`;
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", probe, sidecar], {
    env: { HOME: root, USERPROFILE: root },
    encoding: "utf8",
  });
  expect(output.trim()).toBe(`Local build path in ${shim}`);
});

it("preserves rust flags and remaps custom paths with spaces as a single argument", () => {
  const { root } = fixture();
  const env = { CARGO_HOME: root, RUSTFLAGS: "-C opt-level=2" };
  const flags = portableRustEnv(env).CARGO_ENCODED_RUSTFLAGS.split("\x1f");
  expect(flags.slice(0, 2)).toEqual(["-C", "opt-level=2"]);
  expect(flags).toContain("-Clink-arg=-Wl,-S");
  expect(flags).toContain(`--remap-path-prefix=${root}=/kleio-build`);
  const encoded = portableRustEnv({ ...env, CARGO_ENCODED_RUSTFLAGS: "--cfg\x1fexample" });
  expect(encoded.CARGO_ENCODED_RUSTFLAGS.split("\x1f").slice(0, 2)).toEqual(["--cfg", "example"]);
});

it.runIf(process.platform === "darwin")(
  "runs pnpm launchers from both Mac layouts without PATH Node or the pnpm store",
  () => {
    const { root, sidecar, shim } = fixture();
    const path = join(sidecar, shim);
    const command = join(sidecar, "node_modules", "@scope", "example", "cli.js");
    mkdirSync(dirname(command), { recursive: true });
    writeFileSync(command, "#!/usr/bin/env node\nconsole.log(process.argv[2])\n");
    writeFileSync(
      path,
      `#!/bin/sh\nbasedir=$(dirname "$0")\nexport NODE_PATH="${root}/store"\nexec node "$basedir/../../../../../dep@1/node_modules/@scope/example/cli.js" "$@"\n`,
    );
    chmodSync(path, 0o755);
    relocateMacShim(sidecar, path);
    expect(statSync(path).mode & 0o777).toBe(0o755);
    expect(readFileSync(path, "utf8")).not.toMatch(/NODE_PATH|dep@1/);
    let from = sidecar;
    for (const [folder, bin] of [
      ["Contents/Resources", "Contents/MacOS"],
      ["host", "host/bin"],
    ]) {
      const dest = join(root, folder, "sidecar");
      mkdirSync(dirname(dest), { recursive: true });
      mkdirSync(join(root, bin), { recursive: true });
      renameSync(from, dest);
      from = dest;
      const node = join(root, bin, "ggnode");
      writeFileSync(node, `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
      const output = execFileSync(join(dest, shim), ["two words"], {
        env: { PATH: "/usr/bin:/bin" },
        encoding: "utf8",
      });
      expect(output.trim()).toBe("two words");
    }
  },
);

it("leaves unrelated executables alone and refuses a missing pnpm target", () => {
  const { sidecar, shim } = fixture();
  const path = join(sidecar, shim);
  const bytes = Buffer.from([0, 1, 255]);
  writeFileSync(path, bytes);
  relocateMacShim(sidecar, path);
  expect(readFileSync(path)).toEqual(bytes);
  writeFileSync(path, '#!/bin/sh\nexport NODE_PATH="/another/builder/modules"\n');
  expect(() => relocateMacShim(sidecar, path)).toThrow(/Unsupported package launcher/);
  writeFileSync(
    path,
    '#!/bin/sh\nbasedir=$(dirname "$0")\nexec node "$basedir/../../missing.js" "$@"\n',
  );
  expect(() => relocateMacShim(sidecar, path)).toThrow(/Unresolved/);
});
