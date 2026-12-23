import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunResult } from "./git-run.js";
import {
  forgetGithub,
  githubReason,
  githubRepo,
  readBranches,
  readChanges,
  readChecks,
  readDiff,
  readIssues,
  readPulls,
  type Branches,
  type Changes,
} from "./git-work.js";

const windows = process.platform === "win32";
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let base: string;
let repo: string;
let bin: string;
let answers: string;
let asked: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

function write(file: string, content: string | Buffer): void {
  const full = path.join(repo, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function commit(subject: string): string {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "--allow-empty", "-m", subject);
  return git(repo, "rev-parse", "HEAD");
}

async function changes(cwd = repo): Promise<Changes> {
  const found = await readChanges(cwd);
  if (!found.repo) throw new Error("expected a repo");
  return found;
}

async function branches(): Promise<Branches> {
  const found = await readBranches(repo);
  if (!found.repo) throw new Error("expected a repo");
  return found;
}

const fileOf = (found: Changes, name: string) => found.files.find((file) => file.path === name);

/** What the stand-in for gh says next. */
function ghSays(next: Record<string, unknown>): void {
  fs.writeFileSync(answers, JSON.stringify(next));
}

const ghCalls = (): string[][] =>
  fs.existsSync(asked)
    ? fs
        .readFileSync(asked, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[])
    : [];

const FAKE_GH = `
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_ASKED, JSON.stringify(args) + "\\n");
const says = JSON.parse(fs.readFileSync(process.env.FAKE_GH_ANSWERS, "utf8"));
if (says.exit) {
  process.stderr.write(says.stderr || "");
  process.exitCode = says.exit;
} else if (args[0] === "api") {
  const body = JSON.parse(fs.readFileSync(0, "utf8"));
  process.stdout.write(JSON.stringify(body.variables.sha === says.sha ? says.commit : {}));
} else {
  const kind = args[0] === "issue" ? "issues" : args[args.indexOf("--state") + 1];
  process.stdout.write(typeof says[kind] === "string" ? says[kind] : JSON.stringify(says[kind] || []));
}
`;

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "git-work-")));
  bin = path.join(base, "bin");
  fs.mkdirSync(bin);
  const script = path.join(bin, "fake-gh.cjs");
  fs.writeFileSync(script, FAKE_GH);
  if (windows)
    fs.writeFileSync(path.join(bin, "gh.cmd"), `@"${process.execPath}" "${script}" %*\r\n`);
  else
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
      {
        mode: 0o755,
      },
    );
  answers = path.join(base, "answers.json");
  asked = path.join(base, "asked.txt");
  // Never the settings of whoever runs this.
  const config = path.join(base, "gitconfig");
  fs.writeFileSync(config, "[core]\n\tautocrlf = false\n");
  for (const name of Object.keys(process.env))
    if (name.startsWith("GIT_")) vi.stubEnv(name, undefined);
  vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_AUTHOR_NAME", "Test");
  vi.stubEnv("GIT_AUTHOR_EMAIL", "test@example.com");
  vi.stubEnv("GIT_COMMITTER_NAME", "Test");
  vi.stubEnv("GIT_COMMITTER_EMAIL", "test@example.com");
  vi.stubEnv("FAKE_GH_ANSWERS", answers);
  vi.stubEnv("FAKE_GH_ASKED", asked);
  vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH ?? ""}`);
});

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(base, "repo-"));
  git(repo, "init", "-q", "-b", "main");
  fs.rmSync(asked, { force: true });
  ghSays({});
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

describe("a folder without a repo", () => {
  it("says so everywhere", async () => {
    const plain = fs.mkdtempSync(path.join(base, "plain-"));
    expect(await readChanges(plain)).toEqual({ repo: false });
    expect(await readBranches(plain)).toEqual({ repo: false });
    await expect(readDiff(plain, "a.txt")).rejects.toMatchObject({ status: 404 });
    const none = { available: false, reason: "no-remote" };
    expect(await readIssues(plain)).toEqual(none);
    expect(await readPulls(plain)).toEqual(none);
    expect(await readChecks(plain)).toEqual(none);
    expect(await githubRepo(plain)).toBeNull();
  });
});

describe("changes", () => {
  it("reads a repo with no commits", async () => {
    write("staged.txt", "one\ntwo\n");
    git(repo, "add", "staged.txt");
    write("loose.txt", "one");
    const found = await changes();
    expect(found).toMatchObject({ branch: "main", head: null, commits: [], added: 3, removed: 0 });
    expect(fileOf(found, "staged.txt")).toMatchObject({ status: "added", added: 2, removed: 0 });
    expect(fileOf(found, "loose.txt")).toMatchObject({ status: "untracked", added: 1 });
    expect((await readDiff(repo, "staged.txt")).lines.map((line) => line.kind)).toEqual([
      "hunk",
      "added",
      "added",
    ]);
  });

  it("counts every kind of change, and leaves ignored files out", async () => {
    write(".gitignore", "secret.log\n");
    write("edit.txt", "a\nb\nc\n");
    write("gone.txt", "x\ny\n");
    write("old.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
    write("pic.bin", Buffer.from([1, 0, 2]));
    const first = commit("First");
    const head = commit("Second");
    write("edit.txt", "a\nB\nc\nd\n");
    fs.rmSync(path.join(repo, "gone.txt"));
    git(repo, "mv", "old.txt", "new.txt");
    fs.appendFileSync(path.join(repo, "new.txt"), "9\n");
    write("pic.bin", Buffer.from([1, 0, 3]));
    write("loose.bin", Buffer.from([0, 1]));
    write("secret.log", "no\n");
    const found = await changes();
    expect(fileOf(found, "edit.txt")).toEqual({
      path: "edit.txt",
      status: "changed",
      added: 2,
      removed: 1,
      binary: false,
    });
    expect(fileOf(found, "gone.txt")).toMatchObject({ status: "deleted", added: 0, removed: 2 });
    expect(fileOf(found, "new.txt")).toMatchObject({
      status: "renamed",
      from: "old.txt",
      added: 1,
      removed: 0,
    });
    const binary = { added: null, removed: null, binary: true };
    expect(fileOf(found, "pic.bin")).toMatchObject({ status: "changed", ...binary });
    expect(fileOf(found, "loose.bin")).toMatchObject({ status: "untracked", ...binary });
    expect(fileOf(found, "secret.log")).toBeUndefined();
    expect(found).toMatchObject({ head, added: 3, removed: 3, more: 0, github: null });
    expect(found.commits.map(({ hash, subject }) => [hash, subject])).toEqual([
      [head, "Second"],
      [first, "First"],
    ]);
    expect(Math.abs((found.commits[0]?.at ?? 0) - Date.now())).toBeLessThan(120_000);
  });

  it("works from a subfolder, with paths from the top", async () => {
    write("top.txt", "a\n");
    write("sub/in.txt", "a\n");
    commit("First");
    write("top.txt", "b\n");
    write("sub/in.txt", "b\n");
    const found = await changes(path.join(repo, "sub"));
    expect(found.files.map((file) => file.path).sort()).toEqual(["sub/in.txt", "top.txt"]);
    expect((await readDiff(path.join(repo, "sub"), "top.txt")).lines).toHaveLength(3);
  });

  it("knows a detached HEAD", async () => {
    commit("First");
    git(repo, "checkout", "-q", "--detach");
    expect(await changes()).toMatchObject({ branch: null, detached: true });
    expect((await branches()).branches).toMatchObject([{ name: "main", current: false }]);
  });

  it("handles awkward names", async () => {
    const names = ["with space.txt", "it's.txt", "żółć 日本.txt", "-dash.txt", "[a].txt"];
    if (!windows) names.push('say "hi".txt', "tab\there.txt", "star*.txt");
    for (const name of names) write(name, "a\n");
    commit("First");
    for (const name of names) write(name, "a\nb\n");
    write("new żółć file.txt", "x\n");
    const found = await changes();
    for (const name of names) {
      expect(fileOf(found, name)).toMatchObject({ status: "changed", added: 1, removed: 0 });
      const { lines } = await readDiff(repo, name);
      expect(lines[lines.length - 1]).toEqual({ kind: "added", text: "b", n: 2 });
    }
    expect(fileOf(found, "new żółć file.txt")).toMatchObject({ added: 1 });
  });

  it("shows a file in conflict", async () => {
    write("a.txt", "start\n");
    commit("First");
    git(repo, "checkout", "-q", "-b", "other");
    write("a.txt", "theirs\n");
    commit("Theirs");
    git(repo, "checkout", "-q", "main");
    write("a.txt", "ours\n");
    commit("Ours");
    expect(() => git(repo, "merge", "other")).toThrow();
    const found = await changes();
    expect(found.state).toBe("merging");
    expect(fileOf(found, "a.txt")).toMatchObject({ status: "conflict", added: 4, removed: 0 });
    expect((await readDiff(repo, "a.txt")).lines.map((line) => line.text)).toContain("theirs");
  });

  it("lists the newest 300 and counts the rest", async () => {
    commit("First");
    for (let i = 0; i < 305; i++) write(`many/${i}.txt`, "a\n");
    const old = new Date(Date.now() - 3_600_000);
    for (let i = 0; i < 5; i++) fs.utimesSync(path.join(repo, `many/${i}.txt`), old, old);
    const found = await changes();
    expect(found.files).toHaveLength(300);
    expect(found).toMatchObject({ more: 5, added: 305 });
    expect(fileOf(found, "many/0.txt")).toBeUndefined();
  });

  it("doesn't count the lines of a huge new file", async () => {
    write("huge.txt", "a\n".repeat(1_100_000));
    expect(fileOf(await changes(), "huge.txt")).toMatchObject({ added: null, binary: false });
  });

  it.skipIf(windows)("never follows a symlink", async () => {
    commit("First");
    const outside = path.join(base, "outside.txt");
    fs.writeFileSync(outside, "private\nprivate\n");
    fs.symlinkSync(outside, path.join(repo, "link"));
    expect(fileOf(await changes(), "link")).toMatchObject({ status: "untracked", added: 1 });
    expect((await readDiff(repo, "link")).lines).toEqual([{ kind: "added", text: outside, n: 1 }]);
  });
});

describe("one file's diff", () => {
  it("numbers lines and isn't fooled by lines that look like headers", async () => {
    write("a.sql", "one\n-- two\nthree\n");
    commit("First");
    write("a.sql", "one\n++ two\nthree\nfour");
    expect(await readDiff(repo, "a.sql")).toEqual({
      path: "a.sql",
      binary: false,
      cut: false,
      lines: [
        { kind: "hunk", text: "@@ -1,3 +1,4 @@", n: null },
        { kind: "same", text: "one", n: 1 },
        { kind: "removed", text: "-- two", n: 2 },
        { kind: "added", text: "++ two", n: 2 },
        { kind: "same", text: "three", n: 3 },
        { kind: "added", text: "four", n: 4 },
      ],
    });
  });

  it("shows only what changed in a renamed file", async () => {
    write("old.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
    commit("First");
    git(repo, "mv", "old.txt", "new.txt");
    fs.appendFileSync(path.join(repo, "new.txt"), "9\n");
    const { lines } = await readDiff(repo, "new.txt");
    expect(lines.filter((line) => line.kind === "added" || line.kind === "removed")).toEqual([
      { kind: "added", text: "9", n: 9 },
    ]);
  });

  it("marks binary files", async () => {
    write("pic.bin", Buffer.from([1, 0, 2]));
    commit("First");
    write("pic.bin", Buffer.from([1, 0, 3]));
    write("new.bin", Buffer.from([0]));
    for (const name of ["pic.bin", "new.bin"])
      expect(await readDiff(repo, name)).toEqual({
        path: name,
        binary: true,
        cut: false,
        lines: [],
      });
  });

  it("stops at 2000 lines and at 200 KB", async () => {
    write("lines.txt", "");
    write("wide.txt", "");
    commit("First");
    for (const name of ["lines.txt", "new-lines.txt"]) {
      write(name, "a\n".repeat(3_000));
      const found = await readDiff(repo, name);
      expect(found.cut).toBe(true);
      expect(found.lines).toHaveLength(2_000);
    }
    for (const name of ["wide.txt", "new-wide.txt"]) {
      write(name, "é".repeat(400_000));
      const found = await readDiff(repo, name);
      expect(found.cut).toBe(true);
      const size = found.lines.reduce((sum, line) => sum + Buffer.byteLength(line.text), 0);
      expect(size).toBeGreaterThan(190 * 1024);
      expect(size).toBeLessThanOrEqual(200 * 1024);
      expect(found.lines[found.lines.length - 1]?.text).not.toContain("\uFFFD");
    }
    write("just.txt", "a\n".repeat(2_000));
    expect(await readDiff(repo, "just.txt")).toMatchObject({ cut: false });
  });

  it("refuses anything that isn't a changed file", async () => {
    write("same.txt", "a\n");
    write("dir/a.txt", "a\n");
    commit("First");
    write("dir/a.txt", "b\n");
    fs.writeFileSync(path.join(base, "beside.txt"), "private\n");
    for (const name of [
      "same.txt",
      "dir",
      "",
      ".",
      "../beside.txt",
      "nope",
      ".git/config",
      "--help",
    ])
      await expect(readDiff(repo, name)).rejects.toMatchObject({ status: 404 });
  });
});

describe("branches", () => {
  it("names the branch before its first commit", async () => {
    expect(await branches()).toMatchObject({
      branches: [{ name: "main", current: true, at: null, subject: "" }],
      more: 0,
    });
  });

  it("tells merged, gone, ahead, behind and other worktrees apart", async () => {
    const remote = fs.mkdtempSync(path.join(base, "remote-"));
    git(remote, "init", "-q", "--bare", "-b", "main");
    git(repo, "remote", "add", "origin", remote);
    commit("First");
    git(repo, "branch", "done");
    git(repo, "branch", "elsewhere");
    commit("Second");
    git(repo, "push", "-q", "-u", "origin", "main");
    git(repo, "checkout", "-q", "-b", "feature/żółć");
    commit("Third");
    git(repo, "push", "-q", "-u", "origin", "feature/żółć");
    git(repo, "checkout", "-q", "main");
    git(repo, "reset", "-q", "--hard", "HEAD~1");
    commit("Mine");
    git(repo, "push", "-q", "origin", "--delete", "feature/żółć");
    git(repo, "worktree", "add", "-q", fs.mkdtempSync(path.join(base, "tree-")), "elsewhere");
    const found = Object.fromEntries((await branches()).branches.map((b) => [b.name, b]));
    expect(found.main).toMatchObject({
      current: true,
      merged: false,
      upstream: "origin/main",
      ahead: 1,
      behind: 1,
      worktree: false,
      subject: "Mine",
    });
    expect(found.done).toMatchObject({ merged: true, upstream: null, gone: false });
    expect(found.elsewhere).toMatchObject({ merged: true, worktree: true, current: false });
    expect(found["feature/żółć"]).toMatchObject({ merged: false, gone: true, ahead: 0 });
  });

  it("lists the newest 100, always with the current one", async () => {
    vi.stubEnv("GIT_COMMITTER_DATE", "2001-01-01T00:00:00Z");
    commit("Old");
    vi.stubEnv("GIT_COMMITTER_DATE", undefined);
    git(repo, "checkout", "-q", "-b", "new");
    const head = commit("New");
    const lines = Array.from({ length: 104 }, (_, i) => `create refs/heads/b${i} ${head}\n`);
    execFileSync("git", ["update-ref", "--stdin"], { cwd: repo, input: lines.join("") });
    git(repo, "checkout", "-q", "main");
    const found = await branches();
    expect(found.branches).toHaveLength(100);
    expect(found.more).toBe(6);
    expect(found.branches[99]).toMatchObject({ name: "main", current: true });
  });
});

describe("GitHub", () => {
  const available = { number: 1, title: "A", body: null, labels: [], createdAt: "", url: "" };
  const origin = (url = "https://github.com/acme/shop.git"): string =>
    git(repo, "remote", "add", "origin", url);

  it.each([
    ["https://github.com/acme/shop.git", "acme/shop"],
    ["https://someone:token@github.com/acme/shop", "acme/shop"],
    ["git@github.com:acme/shop.js.git", "acme/shop.js"],
    ["ssh://git@github.com/acme/shop.git", "acme/shop"],
    ["https://gitlab.com/acme/shop.git", null],
    ["https://github.com.evil.test/acme/shop", null],
  ])("reads %s", async (url, slug) => {
    origin(url);
    expect(await githubRepo(repo)).toBe(slug);
    expect((await changes()).github).toBe(slug);
  });

  it("reads issues", async () => {
    origin();
    const createdAt = "2026-01-02T03:04:05Z";
    const url = "https://github.com/acme/shop/issues/7";
    const labels = [{ name: "bug" }, { name: "help" }];
    ghSays({
      issues: [{ number: 7, title: "Broken", body: "b".repeat(3_000), labels, createdAt, url }],
    });
    expect(await readIssues(repo)).toEqual({
      available: true,
      items: [
        {
          number: 7,
          title: "Broken",
          body: "b".repeat(2_000),
          labels: ["bug", "help"],
          at: Date.parse(createdAt),
          url,
        },
      ],
    });
    expect(ghCalls()[0]?.slice(0, 4)).toEqual(["issue", "list", "--repo", "github.com/acme/shop"]);
  });

  it("reads pull requests, open ones first and then the last five merged", async () => {
    origin();
    const pull = {
      number: 1,
      title: "Faster",
      body: "Why",
      author: { login: "sam" },
      createdAt: "2026-01-01T00:00:00Z",
      url: "https://github.com/acme/shop/pull/1",
      headRefName: "fast",
      headRefOid: "abc123",
      baseRefName: "main",
      isDraft: false,
      additions: 5,
      deletions: 2,
      state: "OPEN",
      mergedAt: null,
      reviewDecision: "REVIEW_REQUIRED",
      latestReviews: [],
      mergeable: "MERGEABLE",
      statusCheckRollup: [
        { status: "COMPLETED", conclusion: "SUCCESS" },
        { status: "COMPLETED", conclusion: "SKIPPED" },
        { status: "COMPLETED", conclusion: "TIMED_OUT" },
        { status: "IN_PROGRESS", conclusion: "" },
        { state: "PENDING" },
        { state: "ERROR" },
      ],
    };
    const quiet = {
      ...pull,
      number: 2,
      author: { login: "app/dependabot" },
      reviewDecision: "",
      latestReviews: [{ state: "APPROVED" }],
      statusCheckRollup: [],
      mergeable: "CONFLICTING",
    };
    const merged = [3, 9, 5, 4, 8, 7, 6].map((number) => ({
      ...pull,
      number,
      state: "MERGED",
      mergedAt: `2026-02-0${number}T00:00:00Z`,
      statusCheckRollup: undefined,
      mergeable: undefined,
    }));
    ghSays({ open: [pull, quiet], merged });
    const found = await readPulls(repo);
    if (!found.available) throw new Error(found.reason);
    expect(found.items.map((item) => item.number)).toEqual([1, 2, 9, 8, 7, 6, 5]);
    expect(found.items[0]).toEqual({
      number: 1,
      title: "Faster",
      body: "Why",
      author: "sam",
      at: Date.parse(pull.createdAt),
      url: pull.url,
      branch: "fast",
      base: "main",
      head: "abc123",
      draft: false,
      added: 5,
      removed: 2,
      review: "wanted",
      checks: { passed: 2, failed: 2, running: 2, total: 6 },
      mergeable: "yes",
      state: "open",
    });
    expect(found.items[1]).toMatchObject({
      author: "dependabot",
      review: "approved",
      checks: null,
      mergeable: "no",
    });
    expect(found.items[2]).toMatchObject({
      state: "merged",
      mergedAt: Date.parse("2026-02-09T00:00:00Z"),
      mergeable: "unknown",
      checks: null,
    });
  });

  it("reads the checks of the latest pushed commit, not of newer local ones", async () => {
    origin();
    const sha = commit("Pushed");
    const nothing = { available: true, passed: 0, failed: 0, running: 0, total: 0, url: null };
    expect(await readChecks(repo)).toEqual(nothing);
    expect(ghCalls()).toEqual([]);
    git(repo, "update-ref", "refs/remotes/origin/main", sha);
    commit("Only here");
    const detailsUrl = "https://github.com/acme/shop/runs/2";
    const nodes = [
      { status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/x" },
      { status: "COMPLETED", conclusion: "FAILURE", detailsUrl },
      { state: "SUCCESS", targetUrl: null },
    ];
    const object = { url: "https://github.com/c", statusCheckRollup: { contexts: { nodes } } };
    ghSays({ sha, commit: { data: { repository: { object } } } });
    expect(await readChecks(repo)).toEqual({
      available: true,
      passed: 2,
      failed: 1,
      running: 0,
      total: 3,
      url: detailsUrl,
    });
  });

  it.each([
    [4, "To get started with GitHub CLI, please run:  gh auth login", "signed-out"],
    [1, "HTTP 401: Bad credentials (https://api.github.com/graphql)", "signed-out"],
    [1, "error connecting to api.github.com\ncheck your internet connection", "offline"],
    [1, "dial tcp: lookup api.github.com: no such host", "offline"],
    [1, "GraphQL: Could not resolve to a Repository with the name 'acme/shop'.", "failed"],
  ])("exit %i, %s", async (exit, stderr, reason) => {
    origin();
    git(repo, "update-ref", "refs/remotes/origin/main", commit("Pushed"));
    ghSays({ exit, stderr });
    const none = { available: false, reason };
    expect(await readIssues(repo)).toEqual(none);
    expect(await readPulls(repo)).toEqual(none);
    expect(await readChecks(repo)).toEqual(none);
  });

  it("calls a slow answer offline and nonsense a failure", async () => {
    const slow: RunResult = {
      code: null,
      stdout: "",
      stderr: "",
      timedOut: true,
      cut: false,
      missing: false,
    };
    expect(githubReason(slow)).toBe("offline");
    origin();
    ghSays({ issues: "<html>", open: "<html>" });
    expect(await readIssues(repo)).toEqual({ available: false, reason: "failed" });
    expect(await readPulls(repo)).toEqual({ available: false, reason: "failed" });
  });

  it("treats issues being turned off as none", async () => {
    origin();
    ghSays({ exit: 1, stderr: "the 'acme/shop' repository has disabled issues" });
    expect(await readIssues(repo)).toEqual({ available: true, items: [] });
  });

  it("knows when gh isn't installed", async () => {
    origin();
    const real = (process.env.PATH ?? "")
      .split(path.delimiter)
      .map((folder) => path.join(folder, "git"))
      .find((file) => fs.existsSync(file));
    const only = fs.mkdtempSync(path.join(base, "only-git-"));
    // On Windows git was already found by its full path.
    if (!windows)
      fs.writeFileSync(path.join(only, "git"), `#!/bin/sh\nexec "${real}" "$@"\n`, { mode: 0o755 });
    const before = process.env.PATH;
    vi.stubEnv("PATH", only);
    try {
      expect(await readIssues(repo)).toEqual({ available: false, reason: "no-gh" });
    } finally {
      vi.stubEnv("PATH", before);
    }
  });

  it("asks again after 30 seconds, after a change and after a failure", async () => {
    origin();
    fs.mkdirSync(path.join(repo, "sub"));
    ghSays({ issues: [available] });
    await Promise.all([readIssues(repo), readIssues(path.join(repo, "sub"))]);
    await readIssues(repo);
    expect(ghCalls()).toHaveLength(1);
    forgetGithub(path.join(repo, "sub"));
    await readIssues(repo);
    expect(ghCalls()).toHaveLength(2);
    forgetGithub(base);
    await readIssues(repo);
    expect(ghCalls()).toHaveLength(2);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31_000 });
    ghSays({ exit: 1, stderr: "no such host" });
    expect(await readIssues(repo)).toMatchObject({ available: false });
    ghSays({ issues: [available] });
    expect(await readIssues(repo)).toMatchObject({ available: true, items: [{ body: "" }] });
    expect(ghCalls()).toHaveLength(4);
  });
});
