import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { it, expect } from "vitest";
import { fixture, legacy, fakeLock, fingerprint } from "./authority-fixture.js";
import { authorityPaths } from "../src/paths.js";
import { provision, preflight } from "../src/host-authority.js";
const intent = { operation: randomUUID(), firstKey: null };
it("serializes competing writers and validates repeats without another row or key", async () => {
  const p = fixture();
  const runs = await Promise.allSettled(
    Array.from({ length: 8 }, () => provision(p, fakeLock, intent)),
  );
  expect(runs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const before = fingerprint(p.home);
  const v = preflight(p);
  expect(await provision(p, fakeLock, intent)).toEqual(v);
  await expect(provision(p, fakeLock, { ...intent, operation: randomUUID() })).rejects.toThrow(
    "intent_conflict",
  );
  expect(JSON.parse(readFileSync(p.registry, "utf8")).devices).toEqual([]);
  expect(fingerprint(p.home)).toBe(before);
});
it.each(["reserved", "roots", "key", "registry", "stage", "journal", "commit"])(
  "interruption at %s never mints on retry",
  async (at) => {
    const p = fixture();
    await expect(
      provision(p, fakeLock, intent, undefined, (step) => {
        if (step === at) throw Error("stop");
      }),
    ).rejects.toThrow("stop");
    const before = fingerprint(p.home);
    if (at === "journal" || at === "commit")
      expect((await provision(p, fakeLock, intent)).operation).toBe(intent.operation);
    else {
      await expect(provision(p, fakeLock, intent)).rejects.toThrow();
      expect(fingerprint(p.home)).toBe(before);
    }
  },
);
it("blocks v1 without writes and separates operator damage from root damage", async () => {
  const old = await legacy();
  old.init();
  const before = fingerprint(old.p.home);
  await expect(provision(old.p, fakeLock, intent)).rejects.toThrow("incompatible");
  expect(fingerprint(old.p.home)).toBe(before);
  const p = fixture();
  await provision(p, fakeLock, intent);
  const key = authorityPaths(p).key(1);
  renameSync(key, key + ".lost");
  expect(() => preflight(p)).toThrow("recovery_required");
  expect(preflight(p, false).generation).toBe(1);
  writeFileSync(key, Buffer.concat([readFileSync(key + ".lost"), Buffer.from([0])]), {
    mode: 0o600,
  });
  expect(() => preflight(p)).toThrow("recovery_required");
  writeFileSync(key, "wrong", { mode: 0o600 });
  await expect(provision(p, fakeLock, intent)).rejects.toThrow("recovery_required");
  writeFileSync(p.controlRootKey, Buffer.alloc(32));
  expect(() => preflight(p, false)).toThrow("recovery_required");
});
it("leaves ambiguous v1 roles untouched through CLI setup, upgrade and recovery attempts", async () => {
  const { fixtureCli } = await import("./authority-cli.js");
  const old = await legacy();
  old.init();
  old.add({ admin: true, revoked: true });
  old.add({ admin: true });
  old.add({ admin: false });
  const cli = fixtureCli(old.p);
  const before = fingerprint(old.p.home);
  for (const args of [
    ["preflight"],
    ["init"],
    ["init", "--provision", intent.operation],
    ["recover"],
  ]) {
    await expect(cli(args)).rejects.toMatchObject({
      stderr: expect.stringContaining(args[0] === "recover" ? "recovery_required" : "incompatible"),
    });
    expect(fingerprint(old.p.home)).toBe(before);
  }
  expect(JSON.parse((await cli(["assess"])).stdout).records).toEqual(
    old.devices.map(() => expect.objectContaining({ disposition: "preserve_unresolved" })),
  );
  expect(fingerprint(old.p.home)).toBe(before);
}, 15000);

it("does not use a registered admin or an ordinary device as an offline owner", async () => {
  const { fixtureCli } = await import("./authority-cli.js");
  const { openRegistry } = await import("../src/host-authority.js");
  const p = fixture();
  await provision(p, fakeLock, intent);
  const registry = await openRegistry(p, fakeLock);
  expect((await registry.mint("Mac", { admin: true })).ok).toBe(true);
  expect((await registry.mint("Phone")).ok).toBe(true);
  const key = authorityPaths(p).key(1);
  renameSync(key, key + ".lost");
  const cli = fixtureCli(p);
  const before = fingerprint(p.home);
  for (const cmd of ["recover", "init", "preflight"]) {
    await expect(cli([cmd])).rejects.toMatchObject({
      stderr: expect.stringContaining("recovery_required"),
    });
    expect(fingerprint(p.home)).toBe(before);
  }
}, 15000);

it("independent CLIs agree on the single committed identity", async () => {
  const p = fixture();
  const { fixtureCli } = await import("./authority-cli.js");
  const cli = fixtureCli(p);
  const results = await Promise.allSettled(
    [1, 2, 3].map(() => cli(["init", "--provision", intent.operation])),
  );
  expect(results.some((r) => r.status === "fulfilled")).toBe(true);
  for (const r of results) if (r.status === "rejected") expect(r.reason.stderr).toContain("busy");
  const before = fingerprint(p.home);
  await cli(["init"]);
  expect(fingerprint(p.home)).toBe(before);
  expect(JSON.parse(readFileSync(p.registry, "utf8")).devices).toHaveLength(0);
});
it("rejects a stale registry writer and an internal record injected into v2", async () => {
  const p = fixture();
  const v = await provision(p, fakeLock, intent);
  const { openRegistry } = await import("../src/host-authority.js");
  const one = await openRegistry(p, fakeLock);
  const stale = await openRegistry(p, fakeLock);
  expect((await one.mint("real")).ok).toBe(true);
  expect((await stale.mint("stale")).ok).toBe(false);
  const doc = JSON.parse(readFileSync(p.registry, "utf8"));
  expect(doc.devices).toHaveLength(1);
  doc.devices[0].origin = "operator";
  doc.devices[0].deviceId = v.installation;
  writeFileSync(p.registry, JSON.stringify(doc));
  await expect(openRegistry(p, fakeLock)).rejects.toThrow("malformed");
});
it("checks a queued grant after revoking its issuer and fences stale readers", async () => {
  const p = fixture();
  await provision(p, fakeLock, intent);
  const { openRegistry } = await import("../src/host-authority.js");
  const registry = await openRegistry(p, fakeLock);
  const stale = await openRegistry(p, fakeLock);
  const issuer = await registry.mint("issuer", { admin: true });
  if (!issuer.ok) throw Error();
  const id = issuer.value.device.deviceId;
  const [removed, grant] = await Promise.all([
    registry.revoke(id),
    registry.mint("queued", { admin: true, valid: () => registry.get(id)?.revoked === false }),
  ]);
  expect(removed.ok).toBe(true);
  expect(grant.ok).toBe(false);
  expect(stale.current()).toBe(false);
  expect((await openRegistry(p, fakeLock)).list().map((d) => d.revoked)).toEqual([true]);
});
it("limits first setup to its exact operation and key, even after revocation", async () => {
  const p = fixture();
  const linkKey = "a".repeat(64);
  await provision(p, fakeLock, { ...intent, firstKey: linkKey });
  const { openRegistry } = await import("../src/host-authority.js");
  const reg = await openRegistry(p, fakeLock);
  const options = { admin: true, setupOperation: intent.operation, linkKey };
  for (const wrong of [{ linkKey: "b".repeat(64) }, { setupOperation: randomUUID() }])
    expect((await reg.mint("Mac", { ...options, ...wrong })).ok).toBe(false);
  const [one, two] = await Promise.all([reg.mint("Mac", options), reg.mint("Mac", options)]);
  if (!one.ok) throw Error();
  expect(two.ok).toBe(false);
  await reg.revoke(one.value.device.deviceId);
  expect((await reg.mint("Mac", options)).ok).toBe(false);
  expect(reg.list()).toHaveLength(1);
});

it("validates the exact saved first-setup intent without reacquiring a writer", async () => {
  const { fixtureCli } = await import("./authority-cli.js");
  const p = fixture();
  const firstKey = "a".repeat(64);
  await provision(p, fakeLock, { ...intent, firstKey });
  const cli = fixtureCli(p);
  const before = fingerprint(p.home);
  const retry = (id: string, key: string) => cli(["preflight", "--setup", id, key]);
  expect((await retry(intent.operation, firstKey)).stdout.trim()).toBe("setup-v2");
  await expect(retry(randomUUID(), firstKey)).rejects.toThrow("intent_conflict");
  await expect(retry(intent.operation, "b".repeat(64))).rejects.toThrow("intent_conflict");
  expect(fingerprint(p.home)).toBe(before);
});

it.each(["init", "serve"])("%s drains its own writer on graceful interruption", async (cmd) => {
  const { fixtureCli } = await import("./authority-cli.js");
  const p = fixture();
  const home = dirname(p.home);
  const cli = fixtureCli(p);
  const args = ["init", "--provision", intent.operation];
  if (cmd === "serve") await cli(args);
  // Signal this isolated child exactly when it owns the writer, before any listen.
  const interrupt = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const mkdir = fs.mkdirSync;
    fs.mkdirSync = (path, options) => {
      const result = mkdir(path, options);
      if (path === process.env.WRITER) {
        fs.writeSync(1, "acquired");
        if (process.platform !== "win32") process.kill(process.pid, "SIGTERM");
        else if (!process.emit("SIGTERM")) process.exit(143);
      }
      return result;
    };
    syncBuiltinESMExports();
    process.argv.splice(1, 0, "cli.js");
    await import("./test-cli/cli.js");
  `;
  const child = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", interrupt, ...(cmd === "serve" ? [cmd] : args)],
    {
      cwd: home,
      env: {
        HOME: home,
        USERPROFILE: home,
        SystemRoot: process.env.SystemRoot,
        KLEIO_HOST_HOME: p.home,
        KLEIO_LINK_PORT: "0",
        WRITER: authorityPaths(p).writer,
      },
      timeout: 15000,
      encoding: "utf8",
    },
  );
  expect(child.stdout).toContain("acquired");
  expect(child.signal).toBeNull();
  expect(child.status).toBe(0);
  expect(preflight(p).operation).toBe(intent.operation);
  const before = fingerprint(p.home);
  await cli(args);
  expect(fingerprint(p.home)).toBe(before);
});

it("leaves a writer lock from a dead process intact, including on preflight", async () => {
  const p = fixture();
  await provision(p, fakeLock, intent);
  const before = fingerprint(p.home);
  const child = spawnSync(process.execPath, [
    "-e",
    `require("node:fs").mkdirSync(process.argv[1]);process.exit(19)`,
    authorityPaths(p).writer,
  ]);
  expect(child.status).toBe(19);
  expect(() => preflight(p)).toThrow("busy");
  await expect(provision(p, fakeLock, intent)).rejects.toThrow("busy");
  expect(fingerprint(p.home)).toBe(before);
  expect(() => preflight(p, false)).toThrow("busy");
});
it("fences a reader after losing the writer during revocation", async () => {
  const p = fixture();
  await provision(p, fakeLock, intent);
  const { openRegistry } = await import("../src/host-authority.js");
  let interrupt = false;
  const reg = await openRegistry(p, {
    async lock() {
      if (interrupt) {
        interrupt = false;
        const path = authorityPaths(p).writer;
        renameSync(path, path + ".lost");
      }
      return fakeLock.lock();
    },
  });
  const owner = await reg.mint("Mac", { admin: true });
  if (!owner.ok) throw Error("mint");
  interrupt = true;
  expect((await reg.revoke(owner.value.device.deviceId)).ok).toBe(false);
  expect(reg.current()).toBe(false);
  expect((await openRegistry(p, fakeLock)).authenticate(owner.value.token)).toBeNull();
});
