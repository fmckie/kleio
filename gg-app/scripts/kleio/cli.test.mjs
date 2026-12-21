import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./cli.mjs";
import { checkNamespace } from "./setup.mjs";
import { sessionState } from "./status.mjs";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const outside = () => realpathSync(mkdtempSync(join(tmpdir(), "kleio-shell-")));
it("prints all help from outside the repo without resolving a checkout", () => {
  const cwd = outside();
  const help = (...args) =>
    execFileSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  const usage = help("--help");
  for (const cmd of ["dev", "install", "clean", "status"]) {
    expect(usage).toContain(cmd);
    expect(help(cmd, "--help")).toContain(`Usage: kleio ${cmd}`);
  }
  expect(help("help", "install")).toContain("--check");
});
it("refuses conflicting read-only and mutating modes before inspecting the checkout", async () => {
  for (const argv of [
    ["install", "--check", "--rollback"],
    ["install", "--check", "--check"],
    ["status", "--apply"],
    ["help", "help"],
    ["clean", "--apply", "--help"],
  ])
    await expect(main(argv)).rejects.toMatchObject({ exit: 2 });
});
it("identifies only supervised local listeners and a verified native descendant", () => {
  const state = {
    supervisor: 10,
    ready: 14,
    native: true,
    processes: "11 10 node\n12 10 node\n13 10 tauri\n14 13 gg-app",
    sockets: "p11\nn127.0.0.1:21420\np12\nn127.0.0.1:51000\nn127.0.0.1:51001\nn127.0.0.1:51002",
  };
  expect(sessionState(state)).toEqual({
    app: "running (PID 14, webview ready)",
    vite: "listening on 127.0.0.1:21420",
    host: "listening on three private ports",
  });
  const stale = sessionState({ ...state, supervisor: 99 });
  expect(stale.app).toContain("stale");
  expect(stale.vite).toContain("another process");
  expect(stale.host).toBe("not confirmed");
  expect(sessionState({ ...state, native: false }).app).not.toContain("ready");
  expect(
    sessionState({ ...state, sockets: state.sockets.replace("127.0.0.1:51000", "*:51000") }).host,
  ).toBe("not confirmed");
  expect(sessionState({ ...state, sockets: state.sockets + "\np98\nn*:21420" }).vite).toContain(
    "another process",
  );
});
it("rejects missing PATH entries, existing commands and dangling links before registration", () => {
  const bin = outside(),
    other = join(bin, "other");
  mkdirSync(other);
  if (process.platform === "win32") {
    expect(() => checkNamespace(bin, [bin])).toThrow(/POSIX/);
    return;
  }
  expect(() => checkNamespace(bin, [other])).toThrow(/PATH/);
  expect(() => checkNamespace(bin, [bin, other])).not.toThrow();
  writeFileSync(join(other, "kleio"), "occupied");
  expect(() => checkNamespace(bin, [bin, other])).toThrow(/PATH/);
  symlinkSync(join(bin, "missing"), join(bin, "kleio"));
  expect(() => checkNamespace(bin, [bin])).toThrow(/PATH/);
});
it("resolves the symlink as an executable in a new shell with an unrelated working directory", () => {
  const dir = outside();
  if (process.platform === "win32") {
    expect(() => checkNamespace(dir, [dir])).toThrow(/POSIX/);
    return;
  }
  symlinkSync(cli, join(dir, "kleio"));
  const shell = process.platform === "darwin" ? "/bin/zsh" : "/bin/sh";
  const text = execFileSync(shell, ["-c", "kleio status --help"], {
    cwd: tmpdir(),
    env: { PATH: `${dir}:${process.env.PATH}` },
    encoding: "utf8",
  });
  expect(text).toContain("Usage: kleio status");
});
