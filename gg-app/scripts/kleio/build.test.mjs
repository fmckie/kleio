import { it, expect } from "vitest";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GB, preflight, withLease, targetFor, fingerprint } from "./build.mjs";
import { resolveCheckout } from "./cli.mjs";
const fixture = () => realpathSync(mkdtempSync(join(tmpdir(), "kleio-build-")));
it("blocks unknown capacity and preserves reserve at every threshold", () => {
  for (const [profile, limit] of [
    ["dev", 20],
    ["verify", 20],
    ["install", 25],
  ]) {
    for (const free of [NaN, Infinity, limit * GB - 1])
      expect(() => preflight("/", profile, 0, free)).toThrow();
    expect(() => preflight("/", profile, 0, limit * GB)).not.toThrow();
    expect(() => preflight("/", profile, 30 * GB, limit * GB)).toThrow();
  }
  expect(() => preflight("/", "audit", 0, NaN)).not.toThrow();
});
it("excludes other sessions and releases on failure", async () => {
  const dir = fixture();
  if (process.platform === "win32") {
    await expect(withLease(dir, () => {})).rejects.toThrow(/POSIX/);
    return;
  }
  await expect(
    withLease(dir, async () => {
      await expect(withLease(dir, () => {})).rejects.toThrow(/Busy/);
      throw Error("stop");
    }),
  ).rejects.toThrow("stop");
  await expect(withLease(dir, () => 1)).resolves.toBe(1);
});
it("does not follow a caller checkout and keys by compiler, lock, flags and profile", () => {
  const root = fixture();
  mkdirSync(join(root, ".git"));
  const dir = join(root, "gg-app/src-tauri");
  mkdirSync(dir, { recursive: true });
  for (const file of ["Cargo.toml", "Cargo.lock"]) writeFileSync(join(dir, file), "fake");
  expect(() => resolveCheckout(join(dir, "Cargo.toml"))).toThrow();
  const key = (flags = {}, version = "v1") =>
    fingerprint(root, "app", "verify", flags, () => version);
  if (process.platform === "win32") {
    expect(key).toThrow(/POSIX/);
    return;
  }
  const first = key();
  expect(first).toBe(key());
  expect(key({ flags: "other" })).not.toBe(first);
  expect(key({}, "v2")).not.toBe(first);
  writeFileSync(join(dir, "Cargo.lock"), "changed");
  expect(key()).not.toBe(first);
  expect(
    new Set(["dev", "install", "verify"].map((p) => targetFor(root, "app", p, root))).size,
  ).toBe(3);
});

it("denies conflicting and invented flags before checkout discovery", async () => {
  const { main } = await import("./cli.mjs");
  for (const argv of [
    ["clean", "--apply", "--dry-run"],
    ["install", "--force"],
    ["dev", "--config"],
    ["verify"],
    ["clean", "--deep", "--deep"],
  ])
    await expect(main(argv)).rejects.toMatchObject({ exit: 2 });
});

it("checks Link's host-only targets with the features used in the cache key", async () => {
  const { featuresFor } = await import("./build.mjs");
  const { checkArgs } = await import("./verify.mjs");
  expect(featuresFor("link", "verify")).toEqual(["host"]);
  expect(checkArgs("link")).toEqual([
    "check",
    "--locked",
    "--offline",
    "--tests",
    "--features",
    "host",
  ]);
  expect(checkArgs("app")).not.toContain("--features");
});
if (process.platform !== "win32") {
  it("retains both leases on an unconfirmed child shutdown", async () => {
    const outer = fixture(),
      inner = fixture();
    await expect(
      withLease(outer, () =>
        withLease(inner, () => {
          throw Object.assign(Error("child"), { keepLease: true });
        }),
      ),
    ).rejects.toThrow("child");
    for (const dir of [outer, inner])
      await expect(withLease(dir, () => {})).rejects.toMatchObject({ exit: 4 });
  });
  it("unwinds install leases on interrupt and recovers only confirmed, inactive build locks", async () => {
    const { EventEmitter } = await import("node:events");
    const { existsSync } = await import("node:fs");
    const { withBuildSignals, recoverBuildLeases } = await import("./install.mjs");
    const dir = fixture(),
      lock = join(dir, ".lease"),
      source = new EventEmitter();
    await expect(
      withLease(
        dir,
        () =>
          withBuildSignals((signal) => {
            source.emit("SIGINT");
            signal.throwIfAborted();
          }, source),
        "install",
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(existsSync(lock)).toBe(false);
    expect(source.listenerCount("SIGINT")).toBe(0);
    const idle = () => () => "idle";
    const create = (kind) =>
      writeFileSync(lock, JSON.stringify({ kind, pid: 2147483647 }), { mode: 0o600 });
    create("dev");
    await expect(recoverBuildLeases([dir], false, () => {}, idle)).rejects.toThrow(/non-install/);
    create("install");
    await expect(
      recoverBuildLeases(
        [dir],
        false,
        () => {},
        () => () => "busy",
      ),
    ).rejects.toThrow(/active/);
    await expect(
      recoverBuildLeases(
        [dir],
        false,
        () => {
          throw Error("decline");
        },
        idle,
      ),
    ).rejects.toThrow("decline");
    expect(existsSync(lock)).toBe(true);
    await expect(recoverBuildLeases([dir], false, () => {}, idle)).resolves.toBe(true);
    expect(existsSync(lock)).toBe(false);
  });
}

it("runs only selected offline library tests in the leased slot, never ignored hardware or live tests", async () => {
  const { unitArgs, unitResult, verify } = await import("./verify.mjs");
  const args = unitArgs("app");
  expect(args.slice(0, 4)).toEqual(["test", "--locked", "--offline", "--lib"]);
  expect(args).toContain("kleio-unit");
  expect(args).not.toContain("--ignored");
  expect(args).not.toContain("--target-dir");
  const selects = (test) =>
    args.slice(args.indexOf("--") + 2).some((filter) => test.includes(filter));
  expect(selects("kleio::biometric::tests::real_touch_id")).toBe(false);
  expect(selects("kleio::commands::live::live_pair")).toBe(false);
  expect(selects("kleio::commands::tests::recent_pairings")).toBe(true);
  expect(unitArgs("link").slice(-5)).toEqual([
    "--features",
    "host",
    "--",
    "--test-threads=1",
    "ticket::tests::",
  ]);
  expect(() => unitArgs("other")).toThrow();
  expect(() => unitResult("test result: ok. 0 passed; 0 failed; 0 ignored;")).toThrow();
  expect(unitResult("test result: ok. 15 passed; 0 failed; 0 ignored; 2 filtered out")).toBe(15);
  await expect(verify(["app", "--unit", "--ignored"])).rejects.toMatchObject({ exit: 1 });
});
