// The changes the app makes on GitHub, with the user's own `gh`, once they have confirmed them:
// opening a pull request and merging one.
import { setTimeout as wait } from "node:timers/promises";
import { ready, type Seen } from "./git-change.js";
import { cleanText, GitWorkError, reasonLine, refuse, type RunResult } from "./git-run.js";
import { askGh, githubReason, type GhPull, PULL_FIELDS, slugOf, toPull } from "./git-work.js";

const CHANGE_TIMEOUT_MS = 60_000;
/** GitHub works out whether a pull request can be merged only once someone asks. */
const ASK_AGAIN = 3;
const ASK_AGAIN_MS = 1_000;

function githubFailure(what: string, result: RunResult): GitWorkError {
  if (result.timedOut)
    return new GitWorkError(504, "GitHub took too long to answer. Look there before trying again.");
  const reason = githubReason(result);
  if (reason === "no-gh")
    return refuse("GitHub's own tool, gh, isn't installed on this computer. Install it first.");
  if (reason === "signed-out")
    return refuse('Sign in to GitHub first: run "gh auth login" in a terminal.');
  if (reason === "offline")
    return new GitWorkError(502, "GitHub can't be reached right now. Try again in a moment.");
  const why = reasonLine(result);
  return new GitWorkError(502, cleanText(why ? `${what}: ${why}` : `${what}.`));
}

async function askJson<T>(root: string, args: string[], what: string): Promise<T> {
  const result = await askGh(root, args);
  if (result.code !== 0 || result.cut) throw githubFailure(what, result);
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new GitWorkError(502, `${what}.`);
  }
}

interface RepoFacts {
  defaultBranchRef?: { name?: string } | null;
  squashMergeAllowed?: boolean;
  mergeCommitAllowed?: boolean;
  rebaseMergeAllowed?: boolean;
}

const readFacts = (root: string, slug: string, fields: string): Promise<RepoFacts> =>
  askJson(
    root,
    ["repo", "view", `github.com/${slug}`, "--json", fields],
    "GitHub couldn't show this project",
  );

export interface PullTarget {
  root: string;
  slug: string;
  branch: string;
  base: string;
}

/** Where a pull request from here would go, or a refusal. Changes nothing. */
export async function pullTarget(cwd: string, seen?: Seen): Promise<PullTarget> {
  const { root, branch } = await ready(cwd, seen);
  if (branch === null)
    throw refuse("You aren't on a branch. Make a branch first, then open a pull request.");
  const slug = await slugOf(root);
  if (!slug) throw refuse("This project isn't on GitHub, so it can't have a pull request.");
  const base = (await readFacts(root, slug, "defaultBranchRef")).defaultBranchRef?.name;
  if (!base) throw refuse("This project is still empty on GitHub. Push its main branch first.");
  if (branch === base)
    throw refuse(
      `You are on "${cleanText(base)}", the main branch. Make a branch first, then open a pull request.`,
    );
  return { root, slug, branch, base };
}

/** Open a pull request for a branch already pushed to `remote`. */
export async function createPull(
  { root, slug, branch, base }: PullTarget,
  remote: string,
  { title, body }: { title: string; body: string },
): Promise<{ number: number; url: string }> {
  // A branch pushed to the user's own copy of the project is named with its owner.
  const from = await slugOf(root, remote);
  const own = !from || from.toLowerCase() === slug.toLowerCase();
  const result = await askGh(
    root,
    [
      ...["pr", "create", "--repo", `github.com/${slug}`],
      `--head=${own ? branch : `${from.split("/")[0]}:${branch}`}`,
      `--base=${base}`,
      `--title=${title}`,
      ...["--body-file", "-"],
    ],
    body,
    CHANGE_TIMEOUT_MS,
  );
  if (result.code !== 0) {
    if (/already exists/i.test(result.stderr))
      throw refuse("This branch already has a pull request.");
    if (/no commits between/i.test(result.stderr))
      throw refuse(`Everything on this branch is already in "${cleanText(base)}".`);
    throw githubFailure("GitHub couldn't open the pull request", result);
  }
  const made = /https?:\/\/\S+\/pull\/(\d+)/.exec(result.stdout);
  if (!made)
    throw new GitWorkError(502, "GitHub didn't say where the pull request is. Look for it there.");
  return { number: Number(made[1]), url: made[0] };
}

/** Merge a pull request exactly as the user saw it. */
export async function mergePull(
  cwd: string,
  { number, head }: { number: number; head: string },
): Promise<{ warning?: string }> {
  const { root } = await ready(cwd);
  const slug = await slugOf(root);
  if (!slug) throw refuse("This project isn't on GitHub, so it has no pull requests.");
  const repo = ["--repo", `github.com/${slug}`];
  const view = (fields: string): Promise<GhPull> =>
    askJson(
      root,
      ["pr", "view", String(number), ...repo, "--json", fields],
      "GitHub couldn't show this pull request",
    );

  for (let asked = 0; ; asked++) {
    const found = await view(`${PULL_FIELDS},statusCheckRollup,mergeable`);
    const pull = toPull(found);
    if (found.state === "MERGED") throw refuse("This pull request is already merged.");
    if (found.state !== "OPEN") throw refuse("This pull request is closed.");
    if (pull.head !== head)
      throw refuse("This pull request has changed since you last looked. Check it again.");
    if (pull.draft) throw refuse("This pull request is still a draft. Mark it as ready first.");
    if (pull.checks?.failed) throw refuse("A check failed on this pull request. Fix that first.");
    if (pull.checks?.running)
      throw refuse("Checks are still running on this pull request. Wait for them to finish.");
    if (pull.mergeable === "yes") break;
    if (pull.mergeable === "no")
      throw refuse(
        "This pull request conflicts with the branch it goes into. Sort that out first.",
      );
    if (asked === ASK_AGAIN)
      throw refuse("GitHub is still working out if this can be merged. Try again in a moment.");
    await wait(ASK_AGAIN_MS);
  }

  const facts = await readFacts(
    root,
    slug,
    "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed",
  );
  const method = facts.squashMergeAllowed
    ? "--squash"
    : facts.mergeCommitAllowed
      ? "--merge"
      : facts.rebaseMergeAllowed
        ? "--rebase"
        : null;
  if (!method) throw refuse("This project doesn't allow merging pull requests.");
  const result = await askGh(
    root,
    ["pr", "merge", String(number), ...repo, method, "--match-head-commit", head],
    undefined,
    CHANGE_TIMEOUT_MS,
  );
  // Ask rather than trust the exit code: a slow answer can hide a merge that went through, and
  // a project with a merge queue only lines it up.
  const after = await view("state").catch(() => null);
  if (after?.state === "MERGED") return {};
  if (result.code !== 0) throw githubFailure("GitHub couldn't merge this pull request", result);
  return { warning: "GitHub took the merge but hasn't finished it yet. Look again in a moment." };
}
