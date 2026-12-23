import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RunClaim } from "../core/run-claim.js";
import { handleGitRoutes, heldForGit } from "./git-routes.js";
import type { SessionRouteContext } from "./route-context.js";

const windows = process.platform === "win32";
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let base: string;
let repo: string;
let answers: string;
let asked: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

const write = (file: string, content: string): void =>
  fs.writeFileSync(path.join(repo, file), content);
const read = (file: string): string => fs.readFileSync(path.join(repo, file), "utf8");
const head = (): string => git(repo, "rev-parse", "HEAD");

/** What the stand-in for gh says next. `views` are answers in turn, the last one repeating. */
interface GhSays {
  repo?: object;
  views?: object[];
  create?: string;
  createError?: string;
  mergeError?: string;
  exit?: { code: number; stderr: string };
}
const ghSays = (next: GhSays): void => fs.writeFileSync(answers, JSON.stringify(next));

function ghCalls(): { args: string[]; input: string }[] {
  if (!fs.existsSync(asked)) return [];
  const lines = fs.readFileSync(asked, "utf8").split("\n").filter(Boolean);
  return lines.map((line) => JSON.parse(line) as { args: string[]; input: string });
}
const ghCall = (...start: string[]) =>
  ghCalls().filter((call) => start.every((word, i) => call.args[i] === word));

const FAKE_GH = `
const fs = require("node:fs");
const args = process.argv.slice(2);
const log = process.env.FAKE_GH_ASKED;
const before = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\\n").filter(Boolean) : [];
const input = args.includes("--body-file") ? fs.readFileSync(0, "utf8") : "";
fs.appendFileSync(log, JSON.stringify({ args, input }) + "\\n");
const says = JSON.parse(fs.readFileSync(process.env.FAKE_GH_ANSWERS, "utf8"));
const kind = args[0] + " " + args[1];
const stop = (code, text) => { process.stderr.write(text); process.exitCode = code; };
if (says.exit) stop(says.exit.code, says.exit.stderr);
else if (kind === "repo view") process.stdout.write(JSON.stringify(says.repo));
else if (kind === "pr view") {
  const turn = before.map((line) => JSON.parse(line).args).filter((a) => a[0] === "pr" && a[1] === "view").length;
  process.stdout.write(JSON.stringify(says.views[Math.min(turn, says.views.length - 1)]));
} else if (kind === "pr create") {
  if (says.createError) stop(1, says.createError);
  else process.stdout.write(says.create + "\\n");
} else if (kind === "pr merge" && says.mergeError) stop(1, says.mergeError);
`;

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "git-routes-")));
  const bin = path.join(base, "bin");
  fs.mkdirSync(bin);
  const script = path.join(bin, "fake-gh.cjs");
  fs.writeFileSync(script, FAKE_GH);
  if (windows)
    fs.writeFileSync(path.join(bin, "gh.cmd"), `@"${process.execPath}" "${script}" %*\r\n`);
  else
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
      { mode: 0o755 },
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
  for (const who of ["AUTHOR", "COMMITTER"]) {
    vi.stubEnv(`GIT_${who}_NAME`, "Test");
    vi.stubEnv(`GIT_${who}_EMAIL`, "test@example.com");
  }
  vi.stubEnv("FAKE_GH_ANSWERS", answers);
  vi.stubEnv("FAKE_GH_ASKED", asked);
  vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH ?? ""}`);
});

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(base, "repo-"));
  git(repo, "init", "-q", "-b", "main");
  write("a.txt", "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "First");
  fs.rmSync(asked, { force: true });
  ghSays({ repo: { defaultBranchRef: { name: "main" } } });
});

afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

/** A GitHub project whose pushes land in a folder next to it. */
function onGitHub(): string {
  const remote = fs.mkdtempSync(path.join(base, "remote-"));
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(repo, "remote", "add", "origin", "https://github.com/acme/shop.git");
  git(repo, "config", "remote.origin.pushurl", remote);
  git(repo, "push", "-q", "-u", "origin", "main");
  return remote;
}

function context(folder = repo) {
  return {
    cwd: folder,
    gitCwd: folder,
    host: "127.0.0.1",
    running: false,
    autopilotActive: false,
    runClaim: new RunClaim(),
    busyAt: vi.fn((_cwd: string) => false),
    busyFolders: vi.fn((): string[] => []),
    retargetGit: vi.fn(async () => {}),
    runStrandedQueue: vi.fn(async () => {}),
    offerPendingPlan: vi.fn(),
    session: { writeCommitMessage: vi.fn(async (_changes: string) => "Add a file") },
  };
}

interface Reply {
  status: number;
  body: Record<string, unknown>;
}

function call(ctx: object, method: string, url: string, raw = ""): Promise<Reply> {
  return new Promise((resolve, reject) => {
    let status = 0;
    const res = {
      headersSent: false,
      writeHead(code: number) {
        status = code;
        this.headersSent = true;
      },
      end: (text: string) => resolve({ status, body: JSON.parse(text) as Reply["body"] }),
    };
    const handled = handleGitRoutes(
      ctx as SessionRouteContext,
      Readable.from([Buffer.from(raw)]) as unknown as http.IncomingMessage,
      res as unknown as http.ServerResponse,
      url,
      method,
    );
    if (!handled) reject(new Error(`not handled: ${method} ${url}`));
  });
}
const get = (url: string, ctx: object = context()) => call(ctx, "GET", url);
const post = (url: string, body: unknown, ctx: object = context()) =>
  call(ctx, "POST", url, JSON.stringify(body));

describe("reading", () => {
  it("shows changes, a file's diff and the branches", async () => {
    write("a b&c.txt", "new\n");
    const { status, body } = await get("/git/changes");
    expect(status).toBe(200);
    expect(body).toMatchObject({ repo: true, branch: "main", head: head(), added: 1 });
    const diff = await get(`/git/diff?path=${encodeURIComponent("a b&c.txt")}`);
    expect(diff.body).toMatchObject({ lines: [{ kind: "added", text: "new", n: 1 }] });
    expect((await get("/git/branches")).body).toMatchObject({ branches: [{ name: "main" }] });
    expect((await get("/git/issues")).body).toEqual({ available: false, reason: "no-remote" });
  });

  it("only shows files that have changed here", async () => {
    fs.writeFileSync(path.join(base, "outside.txt"), "private\n");
    for (const file of ["../outside.txt", path.join(base, "outside.txt"), "a.txt"])
      expect((await get(`/git/diff?path=${encodeURIComponent(file)}`)).status).toBe(404);
    expect((await get("/git/diff")).status).toBe(400);
  });

  it("says when there is no repo, and leaves other routes alone", async () => {
    const plain = context(fs.mkdtempSync(path.join(base, "plain-")));
    expect(await get("/git/changes", plain)).toEqual({ status: 200, body: { repo: false } });
    expect(await post("/git/push", {}, plain)).toMatchObject({
      status: 409,
      body: { error: "This folder isn't a Git project." },
    });
    await expect(get("/git/other")).rejects.toThrow("not handled");
    await expect(post("/git/constructor", {})).rejects.toThrow("not handled");
  });
});

describe("changing", () => {
  it("commits, takes it back, and tidies up after each", async () => {
    const ctx = context();
    const first = head();
    write("b.txt", "two\n");
    ctx.retargetGit.mockImplementation(async () => expect(ctx.runClaim.active).toBe(true));
    const made = await post(
      "/git/commit",
      { message: "Add b", seen: { branch: "main", head: first } },
      ctx,
    );
    expect(made).toEqual({ status: 200, body: { ok: true, hash: head(), pushed: false } });
    expect(git(repo, "log", "-1", "--format=%s")).toBe("Add b");
    await vi.waitFor(() => expect(ctx.offerPendingPlan).toHaveBeenCalledOnce());
    expect(ctx.runStrandedQueue).toHaveBeenCalledOnce();
    expect(ctx.retargetGit).toHaveBeenCalledWith({ reread: true });
    expect(ctx.runClaim.active).toBe(false);

    const back = await post("/git/uncommit", { hash: made.body.hash }, ctx);
    expect(back).toEqual({ status: 200, body: { ok: true, head: first } });
    expect(head()).toBe(first);
    expect(read("b.txt")).toBe("two\n");
    expect((await post("/git/uncommit", { hash: first })).status).toBe(409);
  });

  it("undoes and brings back", async () => {
    write("a.txt", "changed\n");
    write("new.txt", "new\n");
    const undone = await post("/git/undo", {});
    expect(undone).toMatchObject({ status: 200, body: { ok: true, files: 2 } });
    expect(read("a.txt")).toBe("one\n");
    expect(fs.existsSync(path.join(repo, "new.txt"))).toBe(false);
    const back = await post("/git/undo/restore", { saved: undone.body.saved });
    expect(back).toEqual({ status: 200, body: { ok: true, files: 2 } });
    expect(read("a.txt")).toBe("changed\n");
    expect(read("new.txt")).toBe("new\n");
  });

  it("makes a branch and switches back", async () => {
    expect((await post("/git/branch", { name: "idea" })).body).toEqual({
      ok: true,
      branch: "idea",
    });
    expect((await post("/git/switch", { branch: "main" })).body).toEqual({
      ok: true,
      branch: "main",
    });
    expect((await post("/git/branch", { name: "no..good" })).status).toBe(409);
  });

  it("refuses while Kleio is working here or in another window", async () => {
    write("b.txt", "two\n");
    const before = head();
    const inner = path.join(repo, "inner");
    fs.mkdirSync(inner);
    const other = fs.mkdtempSync(path.join(base, "other-"));
    git(other, "init", "-q");
    const claimed = new RunClaim();
    claimed.claim();
    for (const busy of [
      { running: true },
      { autopilotActive: true },
      { runClaim: claimed },
      { busyAt: () => true },
      { busyFolders: () => [other, inner] },
    ]) {
      const ctx = { ...context(), ...busy };
      const reply = await post("/git/commit", { message: "Add b" }, ctx);
      expect(reply.status).toBe(409);
      expect(reply.body.error).toMatch(/^Kleio is working in this project/);
      // Let go right after the answer, but never of a claim that a run holds.
      await vi.waitFor(() => expect(ctx.runClaim.active).toBe("runClaim" in busy));
    }
    expect(head()).toBe(before);
    const elsewhere = { ...context(), busyFolders: () => [other, path.join(base, "gone")] };
    expect((await post("/git/commit", { message: "Add b" }, elsewhere)).status).toBe(200);
  });

  it("makes one change at a time, from one window or two", async () => {
    write("b.txt", "two\n");
    const ctx = context();
    const same = await Promise.all([
      post("/git/commit", { message: "Add b" }, ctx),
      post("/git/undo", {}, ctx),
    ]);
    expect(same.map((reply) => reply.status)).toEqual([200, 409]);
    expect(same[1]?.body.error).toMatch(/^Another Git change is still going/);

    write("c.txt", "three\n");
    const [one, other] = [context(), context()];
    const folders = (claim: RunClaim) => (claim.active && !heldForGit(claim) ? [repo] : []);
    one.busyFolders.mockImplementation(() => folders(other.runClaim));
    other.busyFolders.mockImplementation(() => folders(one.runClaim));
    const two = await Promise.all([
      post("/git/commit", { message: "Add c" }, one),
      post("/git/commit", { message: "Add c" }, other),
    ]);
    expect(two.map((reply) => reply.status).sort()).toEqual([200, 409]);
    expect(git(repo, "rev-list", "--count", "HEAD")).toBe("3");
  });

  it("refuses when the project moved on, or a merge is going", async () => {
    write("b.txt", "two\n");
    const seen = { branch: "main", head: "0".repeat(40) };
    const moved = await post("/git/commit", { message: "Add b", seen });
    expect(moved.status).toBe(409);
    expect(moved.body.error).toMatch(/moved on since you last looked/);
    fs.writeFileSync(path.join(repo, ".git", "MERGE_HEAD"), `${head()}\n`);
    expect((await post("/git/undo", {})).body.error).toMatch(/^A merge is in progress/);
    expect(read("b.txt")).toBe("two\n");
  });

  it("refuses a request it can't read, with nothing changed", async () => {
    write("a.txt", "changed\n");
    const cases: [string, unknown][] = [
      ["/git/commit", {}],
      ["/git/commit", { message: "  " }],
      ["/git/commit", { message: "Hi", push: "yes" }],
      ["/git/commit", { message: "Hi", seen: { branch: "main" } }],
      ["/git/commit", { message: "Hi", seen: null }],
      ["/git/undo", { paths: "a.txt" }],
      ["/git/undo", { paths: [] }],
      ["/git/undo", { paths: null }],
      ["/git/undo", { paths: [1] }],
      ["/git/undo", []],
      ["/git/switch", { branch: 4 }],
      ["/git/pull-request", { title: "Hi", body: 4 }],
      ["/git/merge-pull", { number: "7", head: "a".repeat(40) }],
      ["/git/merge-pull", { number: 7, head: "--admin" }],
    ];
    for (const [url, body] of cases) {
      const reply = await post(url, body);
      expect([url, body, reply.status]).toEqual([url, body, 400]);
      expect(reply.body.error).toBeTypeOf("string");
    }
    expect((await call(context(), "POST", "/git/undo", "")).status).toBe(400);
    expect((await post("/git/undo", { paths: ["../outside.txt"] })).status).toBe(409);
    expect(read("a.txt")).toBe("changed\n");
  });

  it("answers a plain sentence when something unexpected breaks", async () => {
    const ctx = context();
    ctx.busyFolders.mockImplementation(() => {
      throw new Error("inner detail");
    });
    const reply = await post("/git/undo", {}, ctx);
    expect(reply.status).toBe(500);
    expect(reply.body.error).not.toContain("inner detail");
    await vi.waitFor(() => expect(ctx.runClaim.active).toBe(false));
  });
});

describe("the commit message", () => {
  it("shows the helper the changes, but no secrets and not too much", async () => {
    write("a.txt", "two\n");
    write(".env", "PASSWORD=hunter2\n");
    for (let i = 0; i < 6; i++) write(`big${i}.txt`, `${"long line of words\n".repeat(400)}`);
    const ctx = context();
    expect(await post("/git/message", {}, ctx)).toEqual({
      status: 200,
      body: { message: "Add a file" },
    });
    const shown = ctx.session.writeCommitMessage.mock.calls[0]?.[0] ?? "";
    expect(shown).toContain("changed a.txt");
    expect(shown).not.toMatch(/\.env|hunter2/);
    expect(shown.length).toBeLessThanOrEqual(12_000);
    expect(ctx.runClaim.active).toBe(false);
  });

  it("refuses when there is nothing to describe, and says when the helper fails", async () => {
    expect((await post("/git/message", {})).status).toBe(409);
    write(".env", "PASSWORD=hunter2\n");
    const ctx = context();
    expect((await post("/git/message", {}, ctx)).status).toBe(409);
    expect(ctx.session.writeCommitMessage).not.toHaveBeenCalled();
    write("a.txt", "two\n");
    ctx.session.writeCommitMessage.mockRejectedValue(new Error("no key"));
    const failed = await post("/git/message", {}, ctx);
    expect(failed.status).toBe(502);
    expect(failed.body.error).not.toContain("no key");
  });
});

describe("GitHub", () => {
  const url = "https://github.com/acme/shop/pull/12";

  it("commits, pushes and opens a pull request", async () => {
    const remote = onGitHub();
    git(repo, "switch", "-q", "-c", "idea");
    write("b.txt", "two\n");
    ghSays({ repo: { defaultBranchRef: { name: "main" } }, create: url });
    const reply = await post("/git/commit", { message: "Add b\n\nIt is new.", pull: true });
    expect(reply.body).toEqual({
      ok: true,
      hash: head(),
      pushed: true,
      pull: { number: 12, url },
    });
    expect(git(remote, "rev-parse", "idea")).toBe(head());
    const [made] = ghCall("pr", "create");
    expect(made?.input).toBe("It is new.");
    expect(made?.args).toEqual(
      expect.arrayContaining(["github.com/acme/shop", "--head=idea", "--base=main"]),
    );
    expect(made?.args).toContain("--title=Add b");
  });

  it("won't commit for a pull request it can't open", async () => {
    onGitHub();
    const before = head();
    write("b.txt", "two\n");
    const onMain = await post("/git/commit", { message: "Add b", pull: true });
    expect(onMain.status).toBe(409);
    expect(onMain.body.error).toMatch(/Make a branch first/);
    git(repo, "switch", "-q", "-c", "idea");
    ghSays({ exit: { code: 4, stderr: "To get started, please run:  gh auth login" } });
    const signedOut = await post("/git/commit", { message: "Add b", pull: true });
    expect(signedOut.status).toBe(409);
    expect(signedOut.body.error).toMatch(/^Sign in to GitHub first/);
    expect(head()).toBe(before);
  });

  it("keeps a commit whose push or pull request failed, and says so", async () => {
    onGitHub();
    git(repo, "switch", "-q", "-c", "idea");
    write("b.txt", "two\n");
    ghSays({
      repo: { defaultBranchRef: { name: "main" } },
      createError: 'a pull request for branch "idea" into branch "main" already exists:\n',
    });
    const noPull = await post("/git/commit", { message: "Add b", pull: true });
    expect(noPull.body).toMatchObject({ ok: true, pushed: true });
    expect(noPull.body.warning).toMatch(/already has a pull request/);

    git(repo, "config", "remote.origin.pushurl", path.join(base, "nowhere"));
    write("c.txt", "three\n");
    const noPush = await post("/git/commit", { message: "Add c", push: true });
    expect(noPush.body).toMatchObject({ ok: true, hash: head(), pushed: false });
    expect(noPush.body.warning).toMatch(/^Your commit is saved, but it wasn't pushed\./);
  });

  it("pushes and opens a pull request for work already committed", async () => {
    const remote = onGitHub();
    git(repo, "switch", "-q", "-c", "idea");
    git(repo, "commit", "-q", "--allow-empty", "-m", "Idea");
    expect((await post("/git/push", {})).body).toEqual({
      ok: true,
      remote: "origin",
      branch: "idea",
    });
    expect(git(remote, "rev-parse", "idea")).toBe(head());
    ghSays({ repo: { defaultBranchRef: { name: "main" } }, create: url });
    const reply = await post("/git/pull-request", { title: "An idea", body: "Why" });
    expect(reply.body).toEqual({ ok: true, pull: { number: 12, url } });
  });

  const sha = "a".repeat(40);
  const allowed = { squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true };
  const open = {
    number: 7,
    state: "OPEN",
    headRefOid: sha,
    isDraft: false,
    mergeable: "MERGEABLE",
    statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }],
  };
  const merged = { state: "MERGED" };
  const merge = () => post("/git/merge-pull", { number: 7, head: sha });

  it("merges exactly the version the user saw, asking again while GitHub is unsure", async () => {
    onGitHub();
    const unsure = { ...open, mergeable: "UNKNOWN" };
    ghSays({ repo: allowed, views: [unsure, unsure, open, merged] });
    expect(await merge()).toEqual({ status: 200, body: { ok: true } });
    expect(ghCall("pr", "merge").map((made) => made.args)).toEqual([
      ["pr", "merge", "7", "--repo", "github.com/acme/shop", "--squash"].concat(
        "--match-head-commit",
        sha,
      ),
    ]);
  });

  it("uses the first way of merging the project allows", async () => {
    onGitHub();
    ghSays({ repo: { ...allowed, squashMergeAllowed: false }, views: [open, merged] });
    expect((await merge()).status).toBe(200);
    expect(ghCall("pr", "merge")[0]?.args).toContain("--merge");
  });

  it("says when GitHub has not merged it yet, or won't", async () => {
    onGitHub();
    ghSays({ repo: allowed, views: [open] });
    expect((await merge()).body.warning).toMatch(/hasn't finished it yet/);
    ghSays({ repo: allowed, views: [open], mergeError: "the base branch policy prohibits it" });
    const refused = await merge();
    expect(refused.status).toBe(502);
    expect(refused.body.error).toContain("the base branch policy prohibits it");
  });

  it("refuses to merge what isn't ready", async () => {
    onGitHub();
    const cases: [object, RegExp][] = [
      [{ isDraft: true }, /still a draft/],
      [{ statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] }, /check failed/],
      [{ statusCheckRollup: [{ status: "IN_PROGRESS" }] }, /still running/],
      [{ mergeable: "CONFLICTING" }, /conflicts with/],
      [{ mergeable: "UNKNOWN" }, /still working out/],
      [{ headRefOid: "b".repeat(40) }, /changed since you last looked/],
      [{ state: "CLOSED" }, /is closed/],
      [{ state: "MERGED" }, /already merged/],
    ];
    for (const [change, sentence] of cases) {
      ghSays({ repo: allowed, views: [{ ...open, ...change }] });
      const reply = await merge();
      expect(reply.status).toBe(409);
      expect(reply.body.error).toMatch(sentence);
    }
    expect(ghCall("pr", "merge")).toEqual([]);
  });
});
