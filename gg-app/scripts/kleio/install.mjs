import { createHash } from "node:crypto";
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { activity } from "./safety.mjs";
import { checkBuildPaths, portableRustEnv } from "../macos-portability.mjs";
import {
  cache,
  changes,
  check,
  confirm,
  git,
  home,
  json,
  owned,
  privateDir,
  save,
  stat,
  support,
} from "./common.mjs";
import { execute, preflight, withLease, withTarget } from "./build.mjs";
import { dependencies } from "./watch.mjs";
import { checkInstallation, preparePromotion } from "./macos.mjs";

export function sourceStamp(root, status = changes(root)) {
  check(!status.rows.some((r) => /^(?:.U|U.|AA|DD)/.test(r)), "Resolve conflicts before building.");
  const digest = createHash("sha256").update(JSON.stringify(status));
  const paths = git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter(Boolean)
    .sort();
  for (const name of paths) {
    const path = join(root, name),
      s = stat(path);
    check(
      !s || (s.isFile() && realpathSync(path) === path),
      "Linked or unsupported input. Review source changes.",
    );
    digest.update(JSON.stringify([name, s?.mode, s?.size]));
    if (s) digest.update(readFileSync(path));
  }
  return digest.digest("hex");
}
export function appConfig(payload) {
  return {
    bundle: {
      createUpdaterArtifacts: false,
      targets: ["app"],
      externalBin: [
        relative(
          fileURLToPath(new URL("../../src-tauri/", import.meta.url)),
          join(payload, "binaries/ggnode"),
        ),
      ],
      resources: { [join(payload, "host")]: "host/", [join(payload, "sidecar")]: "sidecar/" },
    },
  };
}
function inventoryDigest(dir) {
  const h = createHash("sha256");
  for (const file of readdirSync(dir, { recursive: true }).sort()) {
    if (file === "owner.json") continue;
    const path = join(dir, file),
      s = stat(path);
    check(s.isDirectory() || (s.isFile() && s.nlink === 1), "Unverified file in local staging.");
    h.update(JSON.stringify([file, s.mode, s.size]));
    if (s.isFile()) h.update(readFileSync(path));
  }
  return h.digest("hex");
}
export function deadOwner(pid, probe = process.kill) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try {
    probe(pid, 0);
    return false;
  } catch (e) {
    return e.code === "ESRCH";
  }
}
export async function recoverBuildLeases(dirs, journalled, ask = confirm, inspect = activity) {
  const records = [];
  for (const dir of dirs) {
    const path = join(dir, ".lease");
    if (!stat(path)) continue;
    owned(dir);
    const ino = owned(path, false).ino;
    const { pid, kind } = json(path);
    check(
      (kind === "install" || (journalled && kind === undefined)) && deadOwner(pid),
      "Active, unknown or non-install lease. Do not interrupt it.",
      4,
    );
    records.push({ dir, path, pid, ino, kind });
  }
  if (!records.length) return false;
  const validate = () => {
    const probe = inspect();
    for (const { dir, path, pid, ino, kind } of records) {
      check(
        owned(path, false).ino === ino &&
          json(path).pid === pid &&
          json(path).kind === kind &&
          deadOwner(pid) &&
          probe(dir) === "idle",
        "Lease changed or build still active. Keep the lease.",
      );
    }
  };
  validate();
  await ask(`release abandoned install leases ${records.map((r) => r.pid).join(",")}`);
  validate();
  for (const record of records) unlinkSync(record.path);
  return true;
}

export async function withBuildSignals(task, source = process) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signals = ["SIGINT", "SIGHUP", "SIGTERM"];
  for (const name of signals) source.on(name, stop);
  try {
    return await task(controller.signal);
  } finally {
    for (const name of signals) source.off(name, stop);
  }
}
export async function installLocal({ root, args, stage }) {
  if (args.includes("--check")) {
    stage("Read-only install preflight: checkout, dependencies and disk capacity");
    preflight(root, "install");
    dependencies(root);
    sourceStamp(root);
    stage("Checking installed identity, signature, signing policy and rollback capacity");
    checkInstallation();
    stage("Preflight passed. No build, quit, replacement or publication.");
    return;
  }
  const rollback = args.includes("--rollback");
  const recovering = rollback && !!stat(join(support, "recovery.json"));
  if (rollback) {
    const released = await recoverBuildLeases(
      [join(cache, "install-link"), join(cache, "install-app"), support],
      recovering,
    );
    if (released && !recovering) {
      stage("Abandoned build leases released. No app changed. Review staging before retrying.");
      return;
    }
  }
  if (!recovering) preflight(root, "install");
  return withLease(
    support,
    async () => {
      const status = changes(root);
      if (!rollback) {
        dependencies(root);
        for (const row of status.rows) console.log(JSON.stringify(row));
      }
      const stamp = rollback ? null : sourceStamp(root, status);
      const recheck = () =>
        check(
          stamp === sourceStamp(root),
          "Source changed during build. Review and run install again.",
        );
      if (!rollback && status.rows.length)
        await confirm(`include ${status.rows.length} changes at ${status.head.slice(0, 12)}`);
      stage("Checking local host, installed identity, signing policy and rollback capacity");
      const promotion = await preparePromotion(rollback);
      if (!promotion) return;
      if (rollback) return promotion.promote();
      await withBuildSignals((signal) =>
        withTarget({ root, profile: "install", stage }, async ({ target, slot, budget, env }) => {
          const app = join(root, "gg-app"),
            scripts = join(app, "scripts");
          const payload = join(slot, "payload"),
            marker = join(payload, "owner.json");
          if (stat(payload)) {
            privateDir(payload);
            check(
              stat(marker) && json(marker).digest === inventoryDigest(payload),
              "Unrecognized or interrupted staging. Review the private payload before rebuilding.",
            );
          }
          privateDir(payload);
          save(marker, { fingerprint: stamp });
          const scratch = realpathSync(mkdtempSync(join(slot, "smoke-")));
          const buildEnv = {
            ...env,
            HOME: scratch,
            USERPROFILE: scratch,
            CFFIXED_USER_HOME: scratch,
            TMPDIR: privateDir(join(scratch, "tmp")),
            KLEIO_LOCAL_STAGE: payload,
            KLEIO_LOCAL_BUILD: stamp,
            npm_config_offline: "true",
            COREPACK_ENABLE_NETWORK: "0",
          };
          stage(`Private install log: ${join(slot, "build.log")}`);
          const log = openSync(join(slot, "build.log"), "a", 0o600);
          const run = async (label, file, argv, cwd = root, childEnv = buildEnv) => {
            budget();
            preflight("/Applications", "install");
            stage(label);
            signal.throwIfAborted();
            await execute(file, argv, { cwd, env: childEnv, log, signal });
            signal.throwIfAborted();
          };
          try {
            recheck();
            await run("Verify workspace versions", process.execPath, [
              join(root, "scripts/verify-fixed-versions.mjs"),
            ]);
            await run(
              "Check app and Tauri alignment",
              join(app, "node_modules/.bin/vitest"),
              [
                "run",
                "scripts/version-alignment.test.mjs",
                "scripts/tauri-version-alignment.test.mjs",
              ],
              app,
            );
            await run("Compile workspace dependencies", "pnpm", [
              "--filter",
              "@kleio/coder...",
              "build",
            ]);
            await run("Test engine and app", "pnpm", [
              "--filter",
              "@kleio/coder...",
              "--filter",
              "@kleio/host",
              "--filter",
              "gg-app",
              "test",
            ]);
            await run("Stage runtime", process.execPath, [join(scripts, "stage-node.mjs")], app);
            await run(
              "Bundle sidecar",
              process.execPath,
              [join(scripts, "bundle-sidecar.mjs")],
              app,
            );
            await run(
              "Smoke check in disposable home",
              process.execPath,
              [join(scripts, "smoke-sidecar.mjs")],
              scratch,
              { ...buildEnv, KLEIO_DEV_SESSION: "1" },
            );
            await withTarget({ root, profile: "install", crate: "link", stage }, async (link) => {
              await run(
                "Stage host, capture and Link",
                process.execPath,
                [join(scripts, "stage-host.mjs")],
                app,
                { ...buildEnv, ...link.env },
              );
            });
            const paths = ["binaries", "sidecar", "host"].map((dir) => join(payload, dir));
            writeFileSync(join(payload, "host/LOCAL_BUILD"), stamp, { flag: "wx" });
            checkBuildPaths(join(payload, "host"), buildEnv);
            recheck();
            await run(
              "Sign nested executables",
              "/bin/bash",
              [join(scripts, "sign-nested-macos.sh"), promotion.identity, ...paths],
              app,
              { ...env, HOME: home },
            );
            const since = Date.now();
            await run(
              "Build signed local app only",
              join(app, "node_modules/.bin/tauri"),
              ["build", "--bundles", "app", "--config", JSON.stringify(appConfig(payload))],
              app,
              { ...portableRustEnv(buildEnv), APPLE_SIGNING_IDENTITY: promotion.identity },
            );
            const bundle = join(target, "release/bundle/macos/Kleio.app");
            check(
              stat(join(bundle, "Contents/MacOS/gg-app"))?.mtimeMs >= since - 1000,
              "Stale local application.",
            );
            checkBuildPaths(join(bundle, "Contents"), buildEnv);
            recheck();
            stage("Verify and promote with rollback protection");
            signal.throwIfAborted();
            await promotion.promote(bundle, stamp, () => {
              signal.throwIfAborted();
              recheck();
            });
          } finally {
            closeSync(log);
            save(marker, { fingerprint: stamp, digest: inventoryDigest(payload) });
          }
        }),
      );
    },
    "install",
  );
}
