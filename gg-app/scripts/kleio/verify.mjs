import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { resolveCheckout } from "./cli.mjs";
import { check, confirm, entry, fail, json, save, stat } from "./common.mjs";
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
export async function verify([crate = "app", option, ...rest] = process.argv.slice(2)) {
  check(
    Object.hasOwn(cratePaths, crate) && (!option || option === "--discard-new") && !rest.length,
    "Usage: verify.mjs [app|link] [--discard-new]",
  );
  const root = resolveCheckout(),
    cwd = join(root, cratePaths[crate]);
  preflight(root, "verify");
  if (option) await confirm("discard new compiler files");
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
    if (option && created?.size) removeVerified(generatedItem(scope, root), undefined, created);
  }
}
if (entry(import.meta.url)) verify().catch(fail);
