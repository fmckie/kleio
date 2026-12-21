import { it, expect } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  openSync,
  closeSync,
  writeFileSync,
  mkdirSync,
  realpathSync,
  readdirSync,
  symlinkSync,
  linkSync,
  renameSync,
  unlinkSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { planCleanup, applyPlan, reclaimable } from "./clean.mjs";
import { compilerFiles, generatedItem, privateAllocation } from "./safety.mjs";
import { save, stat } from "./common.mjs";
const idle = () => "idle";
function fixture() {
  const slot = realpathSync(mkdtempSync(join(tmpdir(), "kleio-clean-"))),
    path = join(slot, "target/debug/deps");
  mkdirSync(path, { recursive: true });
  for (const name of [".cargo-lock", ".cargo-build-lock"])
    writeFileSync(join(slot, "target/debug", name), "", { mode: 0o600 });
  const file = join(path, "libtest-1234567890abcdef.rmeta");
  writeFileSync(file, "compiled");
  save(join(slot, "generated.json"), {
    version: 1,
    root: slot,
    slot,
    directory: stat(path).ino,
    files: compilerFiles(path),
    used: Date.now(),
  });
  return { file, path, slot, item: () => generatedItem(slot, slot, idle) };
}
if (process.platform === "win32") {
  it("refuses cleanup when POSIX ownership cannot be established", async () => {
    expect(fixture).toThrow(/POSIX/);
    const blocked = generatedItem(tmpdir(), tmpdir(), idle);
    expect(blocked.reason).toMatch(/POSIX/);
    await expect(applyPlan(planCleanup([blocked], true), "1", true)).rejects.toThrow(/Protected/);
  });
} else {
  it("preview is read only and a warm cache needs deep and both confirmations", async () => {
    const { item, path, file } = fixture();
    const before = stat(path).mtimeMs;
    expect(planCleanup([item()])[0].reason).toMatch(/deep/);
    expect(stat(path).mtimeMs).toBe(before);
    const plan = planCleanup([item()], true);
    await expect(applyPlan(plan, "1,1", true)).rejects.toThrow();
    await expect(
      applyPlan(plan, "1", true, (phrase) => {
        if (phrase.startsWith("deep")) throw Error("declined");
      }),
    ).rejects.toThrow();
    expect(existsSync(file)).toBe(true);
    const asked = [];
    await applyPlan(
      plan,
      "1",
      true,
      (text) => asked.push(text),
      () => idle,
    );
    expect(asked).toEqual(["remove 1", "deep remove 1"]);
    expect(readdirSync(path)).toEqual([]);
  });
  it("refuses busy, leased, mixed or changed files even in deep mode", async () => {
    for (const change of [
      "busy",
      "lease",
      "changed",
      "database",
      "link",
      "hardlink",
      "directory",
    ]) {
      const { slot, path, item, file } = fixture();
      const plan = planCleanup([item()], true);
      if (change === "lease") writeFileSync(join(slot, ".lease"), "1");
      if (change === "changed") writeFileSync(file, "replaced");
      if (change === "database") writeFileSync(join(path, "state.db"), "data");
      if (change === "link") {
        unlinkSync(file);
        symlinkSync(join(slot, "generated.json"), file);
      }
      if (change === "hardlink") linkSync(file, join(slot, "shared"));
      if (change === "directory") {
        renameSync(path, path + "2");
        symlinkSync(path + "2", path);
      }
      await expect(
        applyPlan(
          plan,
          "1",
          true,
          () => {},
          () => (change === "busy" ? () => "busy" : idle),
        ),
      ).rejects.toThrow();
      expect(existsSync(file)).toBe(true);
    }
  });
  it("after an interruption only remaining manifest matches can be selected", () => {
    const { file, item } = fixture();
    unlinkSync(file);
    expect(item().reason).toMatch(/empty/);
  });

  it("protects generated proc-macro binaries even alongside verified compiler files", async () => {
    const { slot, path, item } = fixture();
    const dylib = "libtest-1234567890abcdef.dylib";
    writeFileSync(join(path, dylib), "binary");
    save(join(slot, "generated.json"), {
      version: 1,
      root: slot,
      slot,
      directory: stat(path).ino,
      files: compilerFiles(path),
      used: 1,
    });
    await applyPlan(
      planCleanup([item()]),
      "1",
      false,
      () => {},
      () => idle,
    );
    expect(readdirSync(path)).toEqual([dylib]);
  });
}

it("counts only eligible compiler files, respecting zero private bytes and fallback allocation", () => {
  const item = { files: [{}], bytes: 4096 };
  const rows = [
    item,
    { ...item, privateBytes: 0 },
    { ...item, reason: "busy" },
    { ...item, reviewOnly: true },
    { ...item, backup: {} },
    { ...item, deep: true, privateBytes: 1024 },
  ];
  expect(reclaimable(planCleanup(rows))).toBe(4096);
  expect(reclaimable(planCleanup(rows, true))).toBe(5120);
});

if (process.platform !== "win32") {
  it("refreshes the activity probe after taking the lease, before unlinking", async () => {
    const { file, slot, item } = fixture();
    const plan = planCleanup([item()], true);
    const inspect = () => () => (existsSync(join(slot, ".lease")) ? "busy" : "idle");
    await expect(applyPlan(plan, "1", true, () => {}, inspect)).rejects.toThrow(/Stopped/);
    expect(existsSync(file)).toBe(true);
    expect(existsSync(join(slot, ".lease"))).toBe(false);
  });
  it("keeps a worktree review row protected even if no skip message is present", async () => {
    const { file, item } = fixture();
    const plan = planCleanup([{ ...item(), reviewOnly: true }], true);
    await expect(
      applyPlan(
        plan,
        "1",
        true,
        () => {},
        () => idle,
      ),
    ).rejects.toThrow(/Protected/);
    expect(existsSync(file)).toBe(true);
  });
  it("measures private extents without following links or counting hardlinks twice", () => {
    const { file, item, path, slot } = fixture();
    const measured = item();
    expect(measured.reason).toBeUndefined();
    if (process.platform === "darwin") {
      expect(measured.privateBytes).toBeGreaterThan(0);
      expect(measured.privateBytes).toBeLessThanOrEqual(measured.bytes);
      expect(privateAllocation(path, [{ ...measured.files[0], ino: 0 }])).toBeUndefined();
      linkSync(file, join(slot, "also-compiled"));
      symlinkSync(slot, join(path, "outside"));
      expect(privateAllocation(path).privateBytes).toBe(0);
    } else expect(measured.privateBytes).toBeUndefined();
  });
}

if (process.platform !== "win32") {
  it("refuses an opener appearing after both activity checks", async () => {
    const { file, item } = fixture();
    const plan = planCleanup([item()], true);
    const fd = openSync(file, "r");
    try {
      await expect(
        applyPlan(
          plan,
          "1",
          true,
          () => {},
          () => idle,
        ),
      ).rejects.toThrow(/Stopped/);
      expect(existsSync(file)).toBe(true);
    } finally {
      closeSync(fd);
    }
    await applyPlan(
      plan,
      "1",
      true,
      () => {},
      () => idle,
    );
    expect(existsSync(file)).toBe(false);
  });
  it("cannot unlink while a competing builder holds Cargo's target lock", async () => {
    const { file, item, slot } = fixture();
    const plan = planCleanup([item()], true);
    const holder = spawn("/usr/bin/python3", [
      "-I",
      "-B",
      "-c",
      `import sys,fcntl
f=open(sys.argv[1]);fcntl.flock(f,fcntl.LOCK_EX);print('locked',flush=True);sys.stdin.read()`,
      join(slot, "target/debug/.cargo-build-lock"),
    ]);
    const done = once(holder, "close");
    try {
      const [line] = await Promise.race([once(holder.stdout, "data"), done]);
      expect(String(line).trim()).toBe("locked");
      await expect(
        applyPlan(
          plan,
          "1",
          true,
          () => {},
          () => idle,
        ),
      ).rejects.toThrow(/Stopped/);
      expect(existsSync(file)).toBe(true);
    } finally {
      holder.stdin.end();
      await done;
    }
  });
}
