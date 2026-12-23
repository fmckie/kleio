import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  commit,
  looksSecret,
  makeBranch,
  push,
  restore,
  switchBranch,
  uncommit,
  undo,
} from "./git-change.js";
import { readStatus } from "./git-status.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const windows = process.platform === "win32";
let base = "";
let repo = "";
let count = 0;

const git = (...args: string[]): string =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const at = (name: string): string => path.join(repo, ...name.split("/"));
const write = (name: string, content: string | Buffer): void => {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true });
  fs.writeFileSync(at(name), content);
};
const read = (name: string): string => fs.readFileSync(at(name), "utf8");
const exists = (name: string): boolean => fs.existsSync(at(name));
const head = (): string => git("rev-parse", "HEAD").trim();
const listed = async (): Promise<string[]> =>
  ((await readStatus(repo))?.files ?? []).map((file) => `${file.status} ${file.path}`).sort();
const saves = (): string[] =>
  git("for-each-ref", "--format=%(refname)", "refs/kleio/undo").split(/\r?\n/).filter(Boolean);
const refused = (sentence: RegExp) => ({
  status: 409,
  message: expect.stringMatching(sentence) as string,
});
const hook = (name: string, body: string): void => {
  fs.mkdirSync(at(".git/hooks"), { recursive: true });
  fs.writeFileSync(at(`.git/hooks/${name}`), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
};
const first = (): void => {
  write("a.txt", "one\n");
  write(".gitignore", "*.log\n");
  git("add", "-A");
  git("commit", "-qm", "first");
};
const remote = (): string => {
  const bare = path.join(base, `remote ${count}.git`);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  git("remote", "add", "origin", bare);
  return bare;
};

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "git-change-")));
  const config = path.join(base, "empty-config");
  fs.writeFileSync(config, "");
  vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  for (const who of ["AUTHOR", "COMMITTER"]) {
    vi.stubEnv(`GIT_${who}_NAME`, "Test");
    vi.stubEnv(`GIT_${who}_EMAIL`, "test@example.com");
  }
});
afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});
beforeEach(() => {
  repo = path.join(base, `repo ${++count}`);
  fs.mkdirSync(repo);
  git("init", "-q", "-b", "main");
});

describe("readStatus", () => {
  it("answers null outside a project and reads one with no commits", async () => {
    const plain = fs.mkdtempSync(path.join(base, "plain-"));
    expect(await readStatus(plain)).toBeNull();
    write("sub/b.txt", "b");
    expect(await readStatus(at("sub"))).toMatchObject({
      branch: "main",
      head: null,
      state: "clean",
      files: [{ path: "sub/b.txt", status: "untracked", staged: false }],
    });
  });

  it("joins a file kept after leaving the index, and skips a repo inside", async () => {
    first();
    git("rm", "-q", "--cached", "a.txt");
    fs.mkdirSync(at("inner"));
    execFileSync("git", ["init", "-q"], { cwd: at("inner") });
    expect(await listed()).toEqual(["changed a.txt"]);
  });

  it("splits a rename whose old name is in use again", async () => {
    first();
    git("mv", "a.txt", "b.txt");
    expect(await listed()).toEqual(["renamed b.txt"]);
    write("a.txt", "new\n");
    expect(await listed()).toEqual(["added b.txt", "changed a.txt"]);
  });

  it("knows a merge is in progress in a worktree", async () => {
    first();
    git("switch", "-qc", "side");
    write("a.txt", "side\n");
    git("commit", "-qam", "side");
    git("switch", "-q", "main");
    write("a.txt", "main\n");
    git("commit", "-qam", "main");
    const tree = path.join(base, `tree ${count}`);
    git("worktree", "add", "-q", "-b", "third", tree);
    expect(() => execFileSync("git", ["merge", "side"], { cwd: tree, stdio: "ignore" })).toThrow();
    expect(await readStatus(tree)).toMatchObject({
      state: "merging",
      files: [{ path: "a.txt", status: "conflict" }],
    });
    expect((await readStatus(repo))?.state).toBe("clean");
    const busy = refused(/merge is in progress/);
    await expect(commit(tree, { message: "x" })).rejects.toMatchObject(busy);
    await expect(uncommit(tree, "x")).rejects.toMatchObject(busy);
    await expect(push(tree)).rejects.toMatchObject(busy);
    await expect(undo(tree)).rejects.toMatchObject(busy);
    await expect(restore(tree, "x")).rejects.toMatchObject(busy);
    await expect(switchBranch(tree, "side")).rejects.toMatchObject(busy);
    await expect(makeBranch(tree, "new")).rejects.toMatchObject(busy);
  });
});

describe("commit", () => {
  it("commits every listed file, runs hooks, and adds nothing ignored", async () => {
    first();
    write("gone.txt", "gone\n");
    write("old name.txt", "a long enough line to be found again\n");
    git("add", "-A");
    git("commit", "-qm", "second");
    hook("pre-commit", "touch hook-ran.log");
    write("a.txt", "two\n");
    fs.rmSync(at("gone.txt"));
    git("mv", "old name.txt", "new name.txt");
    write("dir/it's [new] é.txt", "hi\n");
    write("noise.log", "noise\n");
    const { hash, branch } = await commit(repo, { message: "# Not a comment\n\nBody é\n" });
    expect(hash).toBe(head());
    expect(branch).toBe("main");
    expect(git("log", "-1", "--format=%B").trim()).toBe("# Not a comment\n\nBody é");
    expect(await listed()).toEqual([]);
    expect(exists("hook-ran.log")).toBe(true);
    expect(git("ls-files", "-z").split("\0").filter(Boolean).sort()).toEqual(
      [".gitignore", "a.txt", "dir/it's [new] é.txt", "new name.txt"].sort(),
    );
  });

  it("does not add back a file the user stopped tracking and now ignores", async () => {
    first();
    write(".env", "KEY=1\n");
    git("add", "-f", ".env");
    git("commit", "-qm", "oops");
    git("rm", "-q", "--cached", ".env");
    write(".gitignore", "*.log\n.env\n");
    await commit(repo, { message: "Stop tracking it" });
    expect(git("ls-files")).not.toContain(".env");
    expect(read(".env")).toBe("KEY=1\n");
  });

  it("refuses secrets, no message, no changes, an old view and a failing hook", async () => {
    first();
    await expect(commit(repo, { message: "x" })).rejects.toMatchObject(refused(/nothing/));
    write("conf/.env.local", "KEY=1\n");
    await expect(commit(repo, { message: "x" })).rejects.toMatchObject(
      refused(/"conf\/\.env\.local"/),
    );
    fs.rmSync(at("conf"), { recursive: true });
    write("a.txt", "two\n");
    await expect(commit(repo, { message: " \n" })).rejects.toMatchObject(refused(/message/));
    const before = head();
    for (const seen of [
      { branch: "other", head: before },
      { branch: "main", head: "0".repeat(40) },
    ])
      await expect(commit(repo, { message: "x", seen })).rejects.toMatchObject(refused(/moved on/));
    hook("pre-commit", "echo 'error: tests are red' >&2\nexit 1");
    await expect(commit(repo, { message: "x" })).rejects.toMatchObject(refused(/tests are red/));
    expect(head()).toBe(before);
    expect(read("a.txt")).toBe("two\n");
  });

  it("knows secret names from ordinary ones", () => {
    const secret = [".env", "a/.env.local", "x.pem", "x.KEY", "id_rsa", "id_work"];
    secret.push("credentials.json", "aws-credentials.json");
    const fine = [".env.example", "id_rsa.pub", "id_map.ts", "environment.ts", "keys.json"];
    expect(secret.filter((name) => !looksSecret(name))).toEqual([]);
    expect(fine.filter(looksSecret)).toEqual([]);
  });
});

describe("uncommit", () => {
  it("takes back the very first commit and a later one, keeping the files", async () => {
    write("a.txt", "one\n");
    const one = await commit(repo, { message: "one" });
    expect(await uncommit(repo, one.hash)).toEqual({ head: null });
    expect(await listed()).toEqual(["added a.txt"]);
    await commit(repo, { message: "one again" });
    const before = head();
    write("b.txt", "b\n");
    const two = await commit(repo, { message: "two" });
    await uncommit(repo, two.hash);
    expect(head()).toBe(before);
    expect(read("b.txt")).toBe("b\n");
    expect(await listed()).toEqual(["added b.txt"]);
  });

  it("refuses one made elsewhere, one that isn't last, and one already pushed", async () => {
    first();
    await expect(uncommit(repo, head())).rejects.toMatchObject(refused(/made here/));
    write("b.txt", "b\n");
    const mine = await commit(repo, { message: "mine" });
    git("commit", "-q", "--allow-empty", "-m", "later");
    await expect(uncommit(repo, mine.hash)).rejects.toMatchObject(refused(/latest/));
    git("reset", "-q", "--hard", mine.hash);
    remote();
    await push(repo);
    await expect(uncommit(repo, mine.hash)).rejects.toMatchObject(refused(/pushed/));
    expect(head()).toBe(mine.hash);
  });
});

describe("push", () => {
  it("sets the upstream, then pushes again without it", async () => {
    first();
    const bare = remote();
    expect(await push(repo)).toEqual({ remote: "origin", branch: "main" });
    expect(await readStatus(repo)).toMatchObject({ upstream: "origin/main", ahead: 0 });
    git("commit", "-q", "--allow-empty", "-m", "more");
    await push(repo);
    expect(execFileSync("git", ["-C", bare, "rev-parse", "main"], { encoding: "utf8" })).toBe(
      `${head()}\n`,
    );
  });

  it("refuses without a commit, a remote or a branch, and never forces", async () => {
    await expect(push(repo)).rejects.toMatchObject(refused(/nothing to push/));
    first();
    await expect(push(repo)).rejects.toMatchObject(refused(/no remote/));
    const bare = remote();
    git("commit", "-q", "--allow-empty", "-m", "theirs");
    await push(repo);
    const theirs = head();
    git("reset", "-q", "--hard", "HEAD~1");
    git("commit", "-q", "--allow-empty", "-m", "mine");
    await expect(push(repo)).rejects.toMatchObject(refused(/newer commits/));
    expect(
      execFileSync("git", ["-C", bare, "rev-parse", "main"], { encoding: "utf8" }).trim(),
    ).toBe(theirs);
    git("switch", "-q", "-c", "mine", "--track", "origin/main");
    await expect(push(repo)).rejects.toMatchObject(refused(/follows "main"/));
    git("switch", "-q", "--detach");
    await expect(push(repo)).rejects.toMatchObject(refused(/aren't on a branch/));
  });
});

describe("branches", () => {
  it("makes one with changes coming along, and switches back", async () => {
    first();
    write("a.txt", "two\n");
    await makeBranch(repo, "feature/é");
    expect(await readStatus(repo)).toMatchObject({ branch: "feature/é", upstream: null });
    expect(await listed()).toEqual(["changed a.txt"]);
    await expect(switchBranch(repo, "main")).rejects.toMatchObject(refused(/aren't committed/));
    git("checkout", "-q", "--", "a.txt");
    hook("post-checkout", "exit 1");
    await switchBranch(repo, "main");
    expect((await readStatus(repo))?.branch).toBe("main");
  });

  it("makes one before the first commit", async () => {
    await makeBranch(repo, "start");
    expect(await readStatus(repo)).toMatchObject({ branch: "start", head: null });
  });

  it("refuses bad, taken, missing and busy names", async () => {
    first();
    git("branch", "side");
    for (const name of ["a b", "-x", "@{-1}", "a..b", ""])
      await expect(makeBranch(repo, name)).rejects.toMatchObject(refused(/can't be used/));
    await expect(makeBranch(repo, "side")).rejects.toMatchObject(refused(/already a branch/));
    await expect(switchBranch(repo, "nope")).rejects.toMatchObject(refused(/no branch/));
    await expect(switchBranch(repo, "main")).rejects.toMatchObject(refused(/already on/));
    git("worktree", "add", "-q", path.join(base, `other ${count}`), "side");
    await expect(switchBranch(repo, "side")).rejects.toMatchObject(refused(/another folder/));
    const seen = { branch: "main", head: null };
    await expect(switchBranch(repo, "side", seen)).rejects.toMatchObject(refused(/moved on/));
  });

  it("won't write over an ignored file", async () => {
    first();
    git("switch", "-qc", "side");
    write("x.log", "theirs\n");
    git("add", "-f", "x.log");
    git("commit", "-qm", "log");
    git("switch", "-q", "main");
    write("x.log", "mine\n");
    await expect(switchBranch(repo, "side")).rejects.toMatchObject(refused(/write over/));
    expect(read("x.log")).toBe("mine\n");
  });
});

describe("undo and restore", () => {
  const odd = windows ? "it's [odd] é.txt" : 'it\'s "odd" [x] é.txt';
  const binary = Buffer.from([0, 1, 2, 255, 13, 10, 0, 10, 200]);

  it("puts everything back as it was, then brings it all back exactly", async () => {
    first();
    git("config", "core.autocrlf", "true");
    write("bin.dat", Buffer.from([0, 9, 9]));
    write("old name.txt", "a long enough line to be found again\n");
    write("gone.txt", "gone\n");
    write("run.sh", "#!/bin/sh\n");
    write("staged.txt", "base\n");
    git("add", "-A");
    git("commit", "-qm", "second");
    write("a.txt", "mixed\r\nendings\n");
    write("bin.dat", binary);
    git("mv", "old name.txt", "new name.txt");
    fs.rmSync(at("gone.txt"));
    if (!windows) fs.chmodSync(at("run.sh"), 0o755);
    else write("run.sh", "#!/bin/sh\necho\n");
    write("staged.txt", "only staged\n");
    git("add", "staged.txt");
    write("staged.txt", "on disk\n");
    write(`deep/er/${odd}`, "new\r\nfile\n");
    write("deep/empty", "");
    write("deep/tool", "tool");
    if (!windows) fs.chmodSync(at("deep/tool"), 0o755);
    write("noise.log", "ignored\n");
    const outside = path.join(base, `outside ${count}`);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "safe.txt"), "safe");
    if (!windows) fs.symlinkSync(outside, at("link"));
    const before = await listed();

    const { saved, files } = await undo(repo);
    expect(files).toBe(before.length);
    expect(saves()).toEqual([saved]);
    expect(await listed()).toEqual([]);
    expect(exists("deep")).toBe(false);
    expect(exists("new name.txt")).toBe(false);
    expect(read("gone.txt").trim()).toBe("gone");
    expect(read("noise.log")).toBe("ignored\n");
    expect(fs.readFileSync(path.join(outside, "safe.txt"), "utf8")).toBe("safe");
    expect(git("stash", "list")).toBe("");

    await restore(repo, saved);
    expect(await listed()).toEqual(before);
    expect(read("a.txt")).toBe("mixed\r\nendings\n");
    expect(fs.readFileSync(at("bin.dat"))).toEqual(binary);
    expect(read(`deep/er/${odd}`)).toBe("new\r\nfile\n");
    expect(read("deep/empty")).toBe("");
    expect(exists("gone.txt")).toBe(false);
    expect(exists("old name.txt")).toBe(false);
    expect(read("staged.txt")).toBe("on disk\n");
    expect(git("show", ":staged.txt")).toBe("only staged\n");
    if (!windows) {
      expect(fs.statSync(at("run.sh")).mode & 0o111).not.toBe(0);
      expect(fs.statSync(at("deep/tool")).mode & 0o111).not.toBe(0);
      expect(fs.readlinkSync(at("link"))).toBe(outside);
    }
    await expect(restore(repo, saved)).rejects.toMatchObject(refused(/changed since/));
  });

  it("touches only the files it was given", async () => {
    first();
    write("a.txt", "two\n");
    write("b.txt", "b\n");
    write("c.txt", "c\n");
    const { saved, files } = await undo(repo, { paths: ["b.txt"] });
    expect(files).toBe(1);
    expect(await listed()).toEqual(["changed a.txt", "untracked c.txt"]);
    write("a.txt", "three\n");
    await restore(repo, saved);
    expect(read("b.txt")).toBe("b\n");
    expect(read("a.txt")).toBe("three\n");
    await expect(undo(repo, { paths: ["../x"] })).rejects.toMatchObject(refused(/no changes/));
  });

  it("works before the first commit", async () => {
    write("a.txt", "a\n");
    git("add", "a.txt");
    write("b.txt", "b\n");
    const { saved } = await undo(repo);
    expect(await listed()).toEqual([]);
    await restore(repo, saved);
    expect(await listed()).toEqual(["added a.txt", "untracked b.txt"]);
  });

  it("follows a rename that only changes capitals", async () => {
    first();
    git("mv", "a.txt", "A.txt");
    const { saved } = await undo(repo);
    expect(await listed()).toEqual([]);
    expect(fs.readdirSync(repo)).toContain("a.txt");
    await restore(repo, saved);
    expect(await listed()).toEqual(["renamed A.txt"]);
    expect(fs.readdirSync(repo)).toContain("A.txt");
  });

  it("leaves an ignored file alone when it was only taken out of git", async () => {
    first();
    write("own.log", "first\n");
    git("add", "-f", "own.log");
    git("commit", "-qm", "log");
    git("rm", "-q", "--cached", "own.log");
    write("own.log", "mine now\n");
    const { saved } = await undo(repo);
    expect(read("own.log")).toBe("mine now\n");
    expect(await listed()).toEqual(["changed own.log"]);
    await restore(repo, saved);
    expect(read("own.log")).toBe("mine now\n");
    expect(await listed()).toEqual(["deleted own.log"]);
  });

  it("refuses when other files are in the way", async () => {
    first();
    fs.rmSync(at("a.txt"));
    write("a.txt/noise.log", "ignored\n");
    await expect(undo(repo)).rejects.toMatchObject(refused(/other files in it/));
    expect(read("a.txt/noise.log")).toBe("ignored\n");
    expect(saves()).toEqual([]);
  });

  it.skipIf(windows)("never reaches through a link", async () => {
    write("dir/f.txt", "f\n");
    first();
    const outside = path.join(base, `linked ${count}`);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "f.txt"), "outside\n");
    fs.rmSync(at("dir"), { recursive: true });
    fs.symlinkSync(outside, at("dir"));
    await expect(undo(repo, { paths: ["dir/f.txt"] })).rejects.toMatchObject(refused(/in the way/));
    const { saved } = await undo(repo);
    expect(read("dir/f.txt")).toBe("f\n");
    await restore(repo, saved);
    expect(fs.readlinkSync(at("dir"))).toBe(outside);
    expect(fs.readFileSync(path.join(outside, "f.txt"), "utf8")).toBe("outside\n");
  });

  it("refuses nothing to undo, an old view, an unknown save and later edits", async () => {
    first();
    await expect(undo(repo)).rejects.toMatchObject(refused(/nothing to undo/));
    write("a.txt", "two\n");
    write("b.txt", "b\n");
    const seen = { branch: "main", head: null };
    await expect(undo(repo, { seen })).rejects.toMatchObject(refused(/moved on/));
    for (const name of ["refs/heads/main", "refs/kleio/undo/1", "--help"])
      await expect(restore(repo, name)).rejects.toMatchObject(refused(/no longer saved/));
    const { saved } = await undo(repo);
    write("b.txt", "someone else's\n");
    await expect(restore(repo, saved)).rejects.toMatchObject(refused(/"b.txt" has changed/));
    expect(read("b.txt")).toBe("someone else's\n");
    expect(read("a.txt")).toBe("one\n");
  });

  it("changes nothing when the save fails", async () => {
    first();
    write("a.txt", "two\n");
    write("b.txt", "b\n");
    hook("reference-transaction", "exit 1");
    await expect(undo(repo)).rejects.toMatchObject({
      message: expect.stringMatching(/nothing was changed/) as string,
    });
    expect(await listed()).toEqual(["changed a.txt", "untracked b.txt"]);
  });

  it("keeps the newest 20 saves", async () => {
    first();
    for (let i = 1; i <= 20; i++) git("update-ref", `refs/kleio/undo/${i}`, "HEAD");
    write("a.txt", "two\n");
    const { saved } = await undo(repo);
    expect(saves()).toHaveLength(20);
    expect(saves()).toContain(saved);
    expect(saves()).not.toContain("refs/kleio/undo/1");
  });
});
