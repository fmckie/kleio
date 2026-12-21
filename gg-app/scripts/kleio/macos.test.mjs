import { it, expect, vi } from "vitest";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  renameSync,
  realpathSync,
} from "node:fs";
import { runInNewContext } from "node:vm";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  exchange,
  requireNoLocalHost,
  runningScript,
  stagePromotion,
  recoverPromotion,
  restore,
  rotationCandidate,
  swapAndVerify,
  verifyIdentity,
} from "./macos.mjs";
import { sourceStamp } from "./install.mjs";
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "kleio-transaction-")));
  const current = join(root, "Applications/Kleio.app"),
    slot = join(root, "private/Kleio.app");
  for (const file of [current, slot]) {
    mkdirSync(file, { recursive: true });
    writeFileSync(join(file, "version"), file === current ? "old" : "new");
  }
  const inspect = (path) => ({ cd: readFileSync(join(path, "version"), "utf8") });
  const tx = { current, slot, prior: inspect(current), next: inspect(slot) };
  const ops = {
    inspect,
    record: vi.fn(),
    launch: vi.fn(),
    quit: vi.fn(),
    resume: vi.fn(),
    commit: vi.fn(),
    cancel: vi.fn(),
    exchange: (a, b) => {
      if (process.platform === "darwin") return exchange(a, b);
      const tmp = join(dirname(a), "swap");
      renameSync(a, tmp);
      renameSync(b, a);
      renameSync(tmp, b);
    },
  };
  return { root, tx, ops };
}
it("exchanges bundles only after quit and retains the original", async () => {
  const { tx, ops } = fixture();
  ops.quit.mockImplementationOnce(() => expect(ops.inspect(tx.current)).toEqual(tx.prior));
  await swapAndVerify(tx, ops);
  expect(ops.inspect(tx.current)).toEqual(tx.next);
  expect(ops.inspect(tx.slot)).toEqual(tx.prior);
  expect(ops.commit).toHaveBeenCalledWith(tx.prior);
});
it("restores and relaunches the previous app on launch failure", async () => {
  const { tx, ops } = fixture();
  ops.launch.mockRejectedValueOnce(Error("webview"));
  await expect(swapAndVerify(tx, ops)).rejects.toThrow("webview");
  expect(ops.inspect(tx.current)).toEqual(tx.prior);
  expect(ops.resume).toHaveBeenCalledWith(tx.prior);
  expect(ops.commit).not.toHaveBeenCalled();
});
it("recovers either side of a journalled interruption, refuses unknown bundles", async () => {
  for (const swapped of [true, false]) {
    const { tx, ops } = fixture();
    if (swapped) ops.exchange(tx.current, tx.slot);
    await restore(tx, ops);
    expect(ops.inspect(tx.current)).toEqual(tx.prior);
    writeFileSync(join(tx.slot, "version"), "different");
    await expect(restore(tx, ops)).rejects.toThrow();
  }
});
it("refuses mismatched signatures, local host and conflicted source before quit", () => {
  const { root } = fixture();
  const valid = {
    id: "com.kleio.app",
    exe: "gg-app",
    signed: true,
    runtime: true,
    teamId: "ABC1234567",
    timestamp: "now",
    authorities: ["Developer ID Application: Test"],
  };
  for (const bad of [
    { id: "com.ggcoder.app" },
    { adhoc: true },
    { signed: false },
    { teamId: "XYZ1234567" },
    { exe: "Other" },
  ])
    expect(() => verifyIdentity({ ...valid, ...bad }, valid.teamId)).toThrow();
  expect(() => requireNoLocalHost(root, () => "/tmp/kleio-host serve", [])).toThrow();
  expect(() => sourceStamp(root, { rows: ["UU changed"] })).toThrow();
});
it("only the third oldest verified slot may rotate", () => {
  expect(rotationCandidate([1, 2])).toBeNull();
  expect(rotationCandidate([1, 2, 3])).toBe(3);
  expect(() => rotationCandidate([1, 2, 3, 4])).toThrow();
});

it("never clears a live, inaccessible or reused process lease", async () => {
  const { deadOwner } = await import("./install.mjs");
  expect(deadOwner(42, () => {})).toBe(false);
  expect(
    deadOwner(42, () => {
      throw Object.assign(Error(), { code: "EPERM" });
    }),
  ).toBe(false);
  expect(
    deadOwner(42, () => {
      throw Object.assign(Error(), { code: "ESRCH" });
    }),
  ).toBe(true);
});
it("does not exchange on vetoed quit or after a substituted stage", async () => {
  const { tx, ops } = fixture();
  ops.quit.mockRejectedValueOnce(Error("quit refused"));
  await expect(swapAndVerify(tx, ops)).rejects.toThrow("quit refused");
  expect(ops.inspect(tx.current)).toEqual(tx.prior);
  expect(ops.launch).not.toHaveBeenCalled();
  writeFileSync(join(tx.slot, "version"), "unknown");
  await expect(swapAndVerify(tx, ops)).rejects.toThrow("Wrong staged");
  expect(ops.quit).toHaveBeenCalledTimes(1);
});

it("reads the macOS string count without requesting termination and refuses duplicate apps", () => {
  const terminate = vi.fn(() => true);
  const app = {
    bundleURL: { path: "/Applications/Kleio.app" },
    executableURL: { path: "/Applications/Kleio.app/Contents/MacOS/gg-app" },
    processIdentifier: 123,
    isFinishedLaunching: true,
    get terminate() {
      return terminate();
    },
  };
  const read = (count) =>
    JSON.parse(
      runInNewContext(`${runningScript}\nrun([])`, {
        ObjC: { import() {}, unwrap: (value) => value },
        $: {
          NSRunningApplication: {
            runningApplicationsWithBundleIdentifier: () => ({ count, objectAtIndex: () => app }),
          },
        },
      }),
    );
  expect(read("0")).toBeNull();
  expect(read("1")).toEqual({ pid: 123, ready: true });
  expect(() => read("2")).toThrow(/multiple/);
  app.bundleURL.path = "/Applications/GG Coder.app";
  expect(() => read(1)).toThrow(/wrong app/);
  expect(terminate).not.toHaveBeenCalled();
});

it("exempts only GG Coder's own bundled sidecar, never a Kleio host", () => {
  const { root } = fixture();
  const gg =
    "/Applications/GG Coder.app/Contents/MacOS/ggnode /Applications/GG Coder.app/Contents/Resources/sidecar/app-sidecar.mjs";
  const inspect = (commands) => requireNoLocalHost(root, () => commands, []);
  expect(() => inspect(gg)).not.toThrow();
  for (const line of [
    gg.replace("GG Coder", "Other"),
    `${gg}\n/opt/kleio-host serve`,
    `${gg} /other/app-sidecar.mjs`,
  ])
    expect(() => inspect(line)).toThrow(/local host/);
});

if (process.platform !== "win32") {
  it("never creates a backup entry for a failed copy and can recover on both sides of staging", async () => {
    for (const point of ["copy", "journal", "rename"]) {
      const { root, tx, ops } = fixture();
      tx.id = "fixture";
      tx.slot = join(root, "backups", tx.id, "Kleio.app");
      ops.record.mockImplementation((phase) => {
        tx.phase = phase;
        if (point === "journal" && phase === "staged") throw Error("interrupted");
      });
      const copy = () =>
        stagePromotion(
          tx,
          ops,
          (dest) => {
            mkdirSync(dest);
            if (point === "copy") throw Error("interrupted");
            writeFileSync(join(dest, "version"), "new");
          },
          root,
        );
      if (point !== "rename") {
        expect(copy).toThrow("interrupted");
        expect(() => ops.inspect(tx.slot)).toThrow();
      } else copy();
      if (point === "copy") {
        expect(ops.record).not.toHaveBeenCalled();
        continue;
      }
      await recoverPromotion(tx, ops, root);
      expect(ops.inspect(tx.current)).toEqual(tx.prior);
      expect(ops.cancel).toHaveBeenCalledOnce();
      expect(tx.phase).toBe("cancelling");
    }
  });
  it("completes a journalled cancellation after the slot moved, refusing substituted bundles", async () => {
    const { root, tx, ops } = fixture();
    Object.assign(tx, { id: "fixture", phase: "cancelling" });
    ops.finish = vi.fn();
    const failed = join(root, "failed-fixture");
    renameSync(dirname(tx.slot), failed);
    await recoverPromotion(tx, ops, root);
    expect(ops.finish).toHaveBeenCalledOnce();
    expect(ops.quit).not.toHaveBeenCalled();
    writeFileSync(join(failed, "Kleio.app/version"), "wrong");
    await expect(recoverPromotion(tx, ops, root)).rejects.toThrow(/cancelled stage/);
    expect(ops.finish).toHaveBeenCalledOnce();
  });
}
