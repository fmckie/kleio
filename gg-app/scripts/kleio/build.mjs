import { execFileSync, spawn } from "node:child_process";
import { statfsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  cache,
  check,
  hash,
  home,
  json,
  owned,
  privateDir,
  save,
  stat,
  toolPath,
} from "./common.mjs";

export const GB = 1e9;
export const format = (bytes) => `${(bytes / GB).toFixed(3)} GB`;
export function available(path) {
  try {
    const s = statfsSync(path);
    return s.bsize * s.bavail;
  } catch {
    return NaN;
  }
}
export function preflight(path, mode, extra = 0, free = available(path), quiet = false) {
  const need = 10 * GB + Math.max(mode === "install" ? 15 * GB : 10 * GB, extra);
  const audit = mode === "audit";
  if (!quiet || !Number.isFinite(free) || free < need)
    console.log(
      `${path}: ${Number.isFinite(free) ? format(free) : "unknown capacity"} free${audit ? "" : `, need ${format(need)} including reserve`}`,
    );
  if (free < 40 * GB && (!quiet || free < need))
    console.warn("Below 40 GB. Review kleio clean before building.");
  check(
    audit || (Number.isSafeInteger(free) && free >= need),
    "Build blocked. Free space first; keep a 10 GB reserve.",
    3,
  );
}

export const cratePaths = { app: "gg-app/src-tauri", link: "packages/kleio-link" };
export const tools = {
  PATH: toolPath,
  CARGO_HOME: join(home, ".cargo"),
  RUSTUP_HOME: join(home, ".rustup"),
  CARGO_NET_OFFLINE: "true",
  LANG: "en_US.UTF-8",
};
export function fingerprint(
  root,
  crate,
  profile,
  flags = {},
  run = (tool, args) =>
    execFileSync(tool, args, {
      cwd: root,
      env: tools,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
) {
  check(Object.hasOwn(cratePaths, crate), "Unknown crate.");
  const path = join(root, cratePaths[crate]);
  const repo = owned(join(root, ".git"));
  return hash(
    JSON.stringify({
      root,
      repo: [repo.dev, repo.ino],
      crate,
      profile,
      flags,
      arch: process.arch,
      rust: run("rustc", ["-vV"]),
      sdk: run("/usr/bin/xcrun", ["--show-sdk-path", "--show-sdk-version"]),
      lock: hash(readFileSync(join(path, "Cargo.lock"))),
      manifest: hash(readFileSync(join(path, "Cargo.toml"))),
    }),
  );
}
export function targetFor(root, crate, profile, base = cache) {
  check(
    Object.hasOwn(cratePaths, crate) && ["dev", "verify", "install"].includes(profile),
    "Unknown build scope.",
  );
  return profile === "dev"
    ? join(root, cratePaths[crate], "target")
    : join(base, `${profile}-${crate}`, "target");
}
export async function withLease(dir, task, kind) {
  privateDir(dir);
  const lock = join(dir, ".lease");
  try {
    writeFileSync(lock, JSON.stringify({ pid: process.pid, started: Date.now(), kind }), {
      flag: "wx",
      mode: 0o600,
    });
  } catch {
    check(false, `Busy or interrupted session at ${dir}. Reuse it or review the lease.`, 4);
  }
  const id = owned(lock, false).ino;
  let retain = false;
  try {
    return await task();
  } catch (error) {
    retain = error?.keepLease === true;
    throw error;
  } finally {
    if (!retain && stat(lock)?.ino === id) unlinkSync(lock);
  }
}
export function featuresFor(crate, profile) {
  return crate === "link" && (profile === "install" || profile === "verify") ? ["host"] : [];
}
export async function withTarget(
  { root, crate = "app", profile, flags = {}, stage = console.log },
  task,
) {
  preflight(root, profile, 0, available(root), true);
  preflight(home, profile, 0, available(home), true);
  const target = targetFor(root, crate, profile),
    slot = join(cache, `${profile}-${crate}`);
  return withLease(
    slot,
    async () => {
      preflight(slot, profile, 0, available(slot), true);
      const marker = join(slot, "build.json");
      const inputs = {
        ...flags,
        features: featuresFor(crate, profile),
        incremental: profile === "dev",
        ...(profile === "install"
          ? { portability: hash(readFileSync(join(root, "gg-app/scripts/macos-portability.mjs"))) }
          : {}),
      };
      const key = fingerprint(root, crate, profile, inputs);
      const prev = stat(marker) ? json(marker) : null;
      check(!prev || prev.root === root, "Different checkout; refusing target reuse.");
      if (stat(target)) {
        owned(target);
        check(profile === "dev" || prev, "Unmarked target. Review before reuse.");
        if (profile === "verify" && prev?.key !== key) {
          // Cargo can extend the matching pre-host Link slot; verify.mjs still checks every recorded file.
          const addingHost =
            crate === "link" &&
            prev?.key === fingerprint(root, crate, profile, { ...inputs, features: [] });
          check(
            stat(join(slot, "generated.json")) &&
              (addingHost ||
                (owned(join(target, "debug/deps")) &&
                  readdirSync(join(target, "debug/deps")).every((name) =>
                    /^lib[a-zA-Z0-9_]+-[0-9a-f]{16}\.dylib$/.test(name),
                  ))),
            "Incompatible warm slot. Review kleio clean --deep before reusing this slot.",
          );
        }
      }
      const hit = prev?.key === key && !!stat(target);
      stage(`${profile} ${crate} · ${hit ? "cache hit" : "cold or changed inputs"} · ${target}`);
      let peak = prev?.peak || 0;
      const budget = () => {
        for (const path of new Set([root, slot]))
          preflight(path, profile, peak, available(path), true);
      };
      budget();
      const record = () => save(marker, { root, key, peak, used: Date.now() });
      record();
      const initial = available(slot);
      const sample = () => {
        const free = available(slot);
        if (Number.isSafeInteger(free)) peak = Math.max(peak, initial - free);
      };
      const timer = setInterval(sample, 3000);
      timer.unref();
      const env = {
        ...tools,
        ...flags,
        CARGO_TARGET_DIR: target,
        CARGO_INCREMENTAL: profile === "dev" ? "1" : "0",
      };
      try {
        return await task({ env, slot, target, budget, key, hit });
      } finally {
        clearInterval(timer);
        sample();
        record();
      }
    },
    profile,
  );
}
export function execute(file, args, { cwd, env, signal, log }) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env,
      signal,
      stdio: ["ignore", log ?? "ignore", log ?? "ignore"],
    });
    let error;
    child.on("error", (e) => {
      error = e;
    });
    child.once("close", (code) => {
      if (!error && code === 0) return resolve();
      reject(
        Object.assign(error ?? new Error("Build failed"), {
          publicMessage: `${file.split("/").pop()} failed (${code ?? "interrupted"}). Check dependencies and private logs.`,
        }),
      );
    });
  });
}
