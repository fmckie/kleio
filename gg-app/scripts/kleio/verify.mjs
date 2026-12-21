import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveCheckout } from "./cli.mjs";
import { check, confirm, entry, fail, json, owned, save, stat } from "./common.mjs";
import { cratePaths, execute, featuresFor, preflight, withTarget } from "./build.mjs";
import { compilerFiles, generatedItem, removeVerified } from "./safety.mjs";

export function checkArgs(crate) {
  const features = featuresFor(crate, "verify");
  return [
    "check",
    "--locked",
    "--offline",
    "--tests",
    ...(features.length ? ["--features", features.join(",")] : []),
  ];
}
// Keep test binaries out of debug/deps, whose manifest allows compiler files only.
export function unitArgs(crate) {
  const filters =
    crate === "link"
      ? ["ticket::tests::"]
      : [
          "kleio::biometric::native::tests::",
          "kleio::biometric::tests::lock_wins_",
          "kleio::biometric::tests::window_is_",
          "kleio::commands::tests::",
          "kleio::host_install::tests::an_update_needs_",
          "kleio::host_install::tests::this_apps_host_already_",
          "kleio::host_install::tests::interrupted_first_setup_",
        ];
  check(Object.hasOwn(cratePaths, crate), "Unknown crate.");
  return [
    "test",
    "--locked",
    "--offline",
    "--lib",
    "--jobs",
    "2",
    "--config",
    'profile.kleio-unit.inherits="test"',
    "--profile",
    "kleio-unit",
    ...checkArgs(crate).slice(4),
    "--",
    "--test-threads=1",
    ...filters,
  ];
}

export function unitResult(log) {
  const result = /^test result: ok\. ([1-9]\d*) passed; 0 failed; 0 ignored;/m.exec(log);
  check(result, "No isolated native tests completed. Inspect unit.log.");
  return Number(result[1]);
}

export async function verify([crate = "app", option, ...rest] = process.argv.slice(2)) {
  check(
    Object.hasOwn(cratePaths, crate) &&
      (!option || option === "--discard-new" || option === "--unit") &&
      !rest.length,
    "Usage: verify.mjs [app|link] [--discard-new|--unit]",
  );
  const root = resolveCheckout(),
    cwd = join(root, cratePaths[crate]);
  preflight(root, "verify");
  if (option === "--discard-new") await confirm("discard new compiler files");
  const controller = new AbortController();
  const abort = () => controller.abort();
  const signals = ["SIGINT", "SIGHUP", "SIGTERM"];
  const flags = { CARGO_PROFILE_DEV_DEBUG: "0", CARGO_INCREMENTAL: "0" };
  if (crate === "app") {
    flags.KLEIO_DEV_SESSION = "1";
    flags.TAURI_CONFIG = JSON.stringify(json(join(cwd, "tauri.dev.conf.json")));
  }
  let scope, created;
  try {
    for (const name of signals) process.on(name, abort);
    await withTarget(
      { root, crate, profile: "verify", flags },
      async ({ env, target, slot, budget }) => {
        scope = slot;
        const path = join(target, "debug/deps"),
          record = join(slot, "generated.json");
        const before = stat(path) ? compilerFiles(path) : [];
        const known = new Map(
          (stat(record) ? json(record).files : []).map((f) => [f.name, JSON.stringify(f)]),
        );
        check(
          before.every((f) => known.get(f.name) === JSON.stringify(f)),
          "Unverified compiler files; inspect the slot.",
        );
        if (option === "--unit") {
          const dir = join(target, "kleio-unit");
          if (stat(dir)) owned(dir);
          const output = join(slot, "unit.log");
          if (stat(output)) owned(output, false);
          const log = openSync(output, "a", 0o600);
          const start = stat(output).size;
          try {
            budget();
            await execute("cargo", unitArgs(crate), { cwd, env, log, signal: controller.signal });
            const count = unitResult(readFileSync(output).subarray(start).toString());
            console.log(`${count} ${crate} unit tests passed.`);
          } finally {
            closeSync(log);
          }
          return;
        }
        const log = openSync(join(slot, "check.log"), "a", 0o600);
        try {
          budget();
          await execute("cargo", checkArgs(crate), {
            cwd,
            env,
            log,
            signal: controller.signal,
          });
        } finally {
          closeSync(log);
          if (stat(path)) {
            const files = compilerFiles(path);
            const existing = new Set(before.map((f) => f.name));
            created = new Set(
              files
                .filter((f) => !existing.has(f.name) && !f.name.endsWith(".dylib"))
                .map((f) => f.name),
            );
            save(record, {
              version: 1,
              root,
              slot,
              directory: stat(path).ino,
              used: Date.now(),
              files,
            });
          }
        }
      },
    );
  } finally {
    for (const name of signals) process.off(name, abort);
    if (scope)
      console.log(`Verification slot: ${scope}. Review retained outputs with kleio clean --deep.`);
    if (option === "--discard-new" && created?.size)
      removeVerified(generatedItem(scope, root), undefined, created);
  }
}
if (entry(import.meta.url)) verify().catch(fail);
