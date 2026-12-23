// The changes the app's Git views make once the user has confirmed them. Each one looks first
// and refuses, with nothing changed, when the project isn't as the user last saw it.
import { type Stats, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import {
  GitWorkError,
  type GitOptions,
  cleanText,
  failure,
  gitChange,
  gitRead,
  gitText,
  refuse,
} from "./git-run.js";
import { type RepoStatus, type StatusFile, readStatus } from "./git-status.js";

/** The branch and commit the app was showing when the user pressed the button. */
export interface Seen {
  branch: string | null;
  head: string | null;
}

const UNDO_REFS = "refs/kleio/undo/";
const UNDO_KEEP = 20;
const LIST_MAX_BYTES = 256 * 1024 * 1024;
const SUBMODULE = "160000";
const SYMLINK = "120000";

const IN_PROGRESS = {
  merging: "A merge is in progress here. Finish or cancel it first.",
  rebasing: "A rebase is in progress here. Finish or cancel it first.",
  "cherry-picking": "A cherry-pick is in progress here. Finish or cancel it first.",
  reverting: "A revert is in progress here. Finish or cancel it first.",
} as const;

const quoted = (name: string): string => `"${cleanText(name)}"`;

/** The project as it is now, or a refusal. */
export async function ready(cwd: string, seen?: Seen): Promise<RepoStatus> {
  const repo = await readStatus(cwd);
  if (!repo) throw refuse("This folder isn't a Git project.");
  if (repo.state !== "clean") throw refuse(IN_PROGRESS[repo.state]);
  const conflict = repo.files.find((file) => file.status === "conflict");
  if (conflict) throw refuse(`${quoted(conflict.path)} has a conflict. Sort that out first.`);
  if (seen && (seen.branch !== repo.branch || seen.head !== repo.head))
    throw refuse("This project has moved on since you last looked. Check the changes again.");
  return repo;
}

async function changeOrFail(
  root: string,
  args: readonly string[],
  what: string,
  options: GitOptions = {},
): Promise<string> {
  const result = await gitChange(root, args, options);
  if (result.code !== 0 || result.cut) throw failure(what, result);
  return result.stdout;
}

// ---------------------------------------------------------------- commit

/** Names that usually hold passwords or keys. Example files are fine. */
export function looksSecret(file: string): boolean {
  const name = (file.split("/").pop() ?? "").toLowerCase();
  if (/^\.env($|[.\-_])/.test(name)) return !/[.\-_](example|sample|template|dist)$/.test(name);
  if (/\.(pem|key)$/.test(name)) return true;
  if (/^id_/.test(name))
    return !name.includes(".") || /^id_(rsa|dsa|ecdsa|ed25519)\b(?!.*\.pub$)/.test(name);
  return /^(.*[-_.])?(credentials?|client_secrets?|service[-_]account)([-_.].*)?\.json$/.test(name);
}

/** Commits made here, by project: only these can be taken back. */
const made = new Map<string, Map<string, string | null>>();

export async function commit(
  cwd: string,
  { message, seen }: { message: string; seen?: Seen },
): Promise<{ hash: string; branch: string | null }> {
  if (!message.trim()) throw refuse("Write a message for this commit first.");
  const repo = await ready(cwd, seen);
  const { root, files } = repo;
  if (!files.length) throw refuse("There is nothing to commit.");
  const secrets = files.filter((file) => file.status !== "deleted" && looksSecret(file.path));
  if (secrets.length) {
    const names = secrets.slice(0, 3).map((file) => quoted(file.path));
    const rest = secrets.length > 3 ? ` and ${secrets.length - 3} more` : "";
    throw refuse(
      `${names.join(", ")}${rest} may hold passwords or keys. Move or ignore them, then commit.`,
    );
  }

  // A name already gone from the index matches nothing, and may be a file the user just told
  // git to ignore: only name what the index still has to catch up with.
  const behind = new Set(
    (await gitText(root, ["ls-files", "-z", "-m"], { maxBytes: LIST_MAX_BYTES })).split("\0"),
  );
  const paths = files.filter((file) => file.status !== "deleted").map((file) => file.path);
  for (const file of files) {
    const gone = file.status === "deleted" ? file.path : file.from;
    if (gone !== undefined && behind.has(gone)) paths.push(gone);
  }
  if (paths.length)
    await changeOrFail(
      root,
      ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
      "Git couldn't add these files",
      { input: paths.join("\0"), env: { GIT_LITERAL_PATHSPECS: "1" } },
    );
  const result = await gitChange(root, ["commit", "-F", "-"], { input: message });
  if (result.code !== 0) {
    if (/tell me who you are|unable to auto-detect email/i.test(result.stderr))
      throw refuse("Git doesn't know your name and email yet. Set user.name and user.email first.");
    if (/nothing (added )?to commit/i.test(result.stdout))
      throw refuse("There is nothing to commit.");
    throw failure("The commit didn't go through", result, 409);
  }
  const hash = (await gitText(root, ["rev-parse", "--verify", "HEAD"])).trim();
  const here = made.get(root) ?? new Map<string, string | null>();
  made.set(root, here.set(hash, repo.branch));
  return { hash, branch: repo.branch };
}

export async function uncommit(cwd: string, hash: string): Promise<{ head: string | null }> {
  const { root, branch, head } = await ready(cwd);
  const here = made.get(root);
  if (!here?.has(hash)) throw refuse("Only a commit made here just now can be taken back.");
  if (head !== hash || here.get(hash) !== branch)
    throw refuse("That is no longer the latest commit, so it can't be taken back.");
  const remote = await gitText(root, [
    "for-each-ref",
    "--count=1",
    "--format=%(refname)",
    "--contains",
    hash,
    "refs/remotes",
  ]);
  if (remote.trim()) throw refuse("That commit is already pushed, so it can't be taken back.");
  const parents = (await gitText(root, ["rev-parse", `${hash}^@`])).split(/\s+/).filter(Boolean);
  const parent = parents[0] ?? null;
  await changeOrFail(
    root,
    // The very first commit has nothing before it to go back to.
    parent ? ["reset", "--soft", parent] : ["update-ref", "-d", "HEAD", hash],
    "Git couldn't take that commit back",
  );
  here.delete(hash);
  return { head: parent };
}

// ---------------------------------------------------------------- push

async function setting(root: string, key: string): Promise<string | null> {
  const result = await gitRead(root, ["config", "--get", key]);
  return result.code === 0 ? result.stdout.replace(/\r?\n$/, "") : null;
}

export async function push(cwd: string, seen?: Seen): Promise<{ remote: string; branch: string }> {
  const { root, branch, head } = await ready(cwd, seen);
  if (branch === null) throw refuse("You aren't on a branch. Make one first, then push.");
  if (head === null) throw refuse("There is nothing to push yet. Commit something first.");
  const ref = `refs/heads/${branch}`;
  let remote = await setting(root, `branch.${branch}.remote`);
  const follows = await setting(root, `branch.${branch}.merge`);
  // "." means it follows another branch on this computer.
  const missing = !remote || remote === "." || !follows;
  if (missing) {
    const remotes = (await gitText(root, ["remote"])).split(/\r?\n/).filter(Boolean);
    const preferred = await setting(root, "remote.pushDefault");
    remote =
      remotes.find((name) => name === preferred) ??
      remotes.find((name) => name === "origin") ??
      (remotes.length === 1 ? (remotes[0] ?? null) : null);
    if (!remote) throw refuse("This project has no remote to push to. Add one first.");
  } else if (follows !== ref) {
    // Pushing there would put this work straight onto someone else's branch.
    const other = quoted((follows ?? "").replace(/^refs\/heads\//, ""));
    throw refuse(`This branch follows ${other}, not one of its own name. Make a new branch first.`);
  }
  const to = remote ?? "";
  const result = await gitChange(root, [
    "push",
    ...(missing ? ["--set-upstream"] : []),
    "--",
    to,
    `${ref}:${ref}`,
  ]);
  if (result.code !== 0) {
    if (/\((non-fast-forward|fetch first)\)/.test(result.stderr))
      throw refuse("The remote has newer commits. Pull them in first, then push again.");
    throw failure("Git couldn't push", result, 502);
  }
  return { remote: to, branch };
}

// ---------------------------------------------------------------- branches

/** Whether we got there: a hook that fails afterwards makes git say no all the same. */
async function isOn(root: string, branch: string): Promise<boolean> {
  const now = await gitRead(root, ["symbolic-ref", "--quiet", "HEAD"]);
  return now.stdout.trim() === `refs/heads/${branch}`;
}

async function branchExists(root: string, branch: string): Promise<boolean> {
  const ref = `refs/heads/${branch}`;
  return (await gitRead(root, ["rev-parse", "--verify", "--quiet", ref])).code === 0;
}

async function validName(root: string, name: string): Promise<boolean> {
  const result = await gitRead(root, ["check-ref-format", "--branch", name]);
  // It also accepts shorthand such as "@{-1}", and answers with what that stands for.
  return result.code === 0 && result.stdout.replace(/\r?\n$/, "") === name;
}

export async function switchBranch(
  cwd: string,
  branch: string,
  seen?: Seen,
): Promise<{ branch: string }> {
  const repo = await ready(cwd, seen);
  const { root } = repo;
  if (!(await validName(root, branch)) || !(await branchExists(root, branch)))
    throw refuse(`There is no branch called ${quoted(branch)} here.`);
  if (repo.branch === branch) throw refuse(`You are already on ${quoted(branch)}.`);
  if (repo.files.length)
    throw refuse("You have changes that aren't committed. Commit or undo them first.");
  const elsewhere = await gitText(root, [
    "for-each-ref",
    "--format=%(worktreepath)",
    `refs/heads/${branch}`,
  ]);
  if (elsewhere.trim()) throw refuse(`${quoted(branch)} is already open in another folder.`);
  const result = await gitChange(root, [
    "switch",
    "--no-guess",
    "--no-overwrite-ignore",
    branch,
    "--",
  ]);
  if (result.code !== 0 && !(await isOn(root, branch))) {
    if (/would be overwritten|would lose untracked/i.test(result.stderr))
      throw refuse("Switching would write over files Git doesn't keep. Move them first.");
    throw failure("Git couldn't switch branches", result);
  }
  return { branch };
}

export async function makeBranch(
  cwd: string,
  name: string,
  seen?: Seen,
): Promise<{ branch: string }> {
  const { root, branch } = await ready(cwd, seen);
  if (!(await validName(root, name)))
    throw refuse("That name can't be used for a branch. Try letters, numbers and dashes.");
  if (name === branch || (await branchExists(root, name)))
    throw refuse(`There is already a branch called ${quoted(name)}.`);
  const result = await gitChange(root, [
    // Never let it follow the branch it came from: a push would go there.
    "-c",
    "branch.autoSetupMerge=false",
    "switch",
    "-c",
    name,
  ]);
  if (result.code !== 0 && !(await isOn(root, name)))
    throw failure("Git couldn't make that branch", result);
  return { branch: name };
}

// ---------------------------------------------------------------- undo

interface Entry {
  mode: string;
  hash: string;
}

type Tree = Map<string, Entry>;

/** What an undo saved, kept in the saved commit's own message. */
interface SavedUndo {
  root: string;
  /** The commit the files were put back to; null before the first commit. */
  base: string | null;
  /** The commit holding what was staged. */
  index: string;
  /** Files that were put back, both names of a renamed one. */
  files: string[];
  /** Files left alone on disk (git ignores them); only what git tracks changed. */
  kept: string[];
}

const onDisk = (root: string, file: string): string => path.join(root, ...file.split("/"));

/** The file itself, never what a link points at; null when it isn't really inside the project. */
async function look(root: string, file: string): Promise<Stats | null> {
  const parts = file.split("/");
  let at = root;
  for (let i = 0; i < parts.length; i++) {
    at = path.join(at, parts[i] ?? "");
    const stats = await fs.lstat(at).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    });
    if (!stats) return null;
    if (i === parts.length - 1) return stats;
    if (!stats.isDirectory()) return null;
  }
  return null;
}

const mark = (stats: Stats | null): string =>
  stats ? `${stats.ino} ${stats.mode} ${stats.size} ${stats.mtimeMs}` : "";

/** On a disk that ignores case, the old name of such a rename still finds the new file. */
const caseOnly = (a: string, b: string): boolean =>
  a !== b && a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

async function readTree(root: string, commit: string | null): Promise<Tree> {
  const tree: Tree = new Map();
  if (!commit) return tree;
  const text = await gitText(root, ["ls-tree", "-r", "-z", "--full-tree", commit], {
    maxBytes: LIST_MAX_BYTES,
    timeoutMs: 60_000,
  });
  for (const record of text.split("\0")) {
    const tab = record.indexOf("\t");
    const [mode, , hash] = record.slice(0, tab).split(" ");
    if (tab > 0 && mode && hash) tree.set(record.slice(tab + 1), { mode, hash });
  }
  return tree;
}

/** Make an index list exactly these versions of these files, touching no other entry. */
async function setIndex(
  root: string,
  entries: ReadonlyMap<string, Entry | null>,
  hashLength: number,
  env: GitOptions["env"] = {},
): Promise<void> {
  const gone = [...entries].filter(([, entry]) => !entry);
  const here = [...entries].filter(([, entry]) => entry);
  const lines = [
    ...gone.map(([file]) => `0 ${"0".repeat(hashLength)}\t${file}\0`),
    ...here.map(([file, entry]) => `${entry?.mode} ${entry?.hash}\t${file}\0`),
  ];
  if (lines.length)
    await changeOrFail(
      root,
      ["update-index", "-z", "--index-info"],
      "Git couldn't update its list of files",
      { input: lines.join(""), env },
    );
}

/** Store the files byte for byte: git's own line-ending rules could not give them back exactly. */
async function storeFiles(
  root: string,
  files: ReadonlyMap<string, Stats>,
  base: Tree,
): Promise<Map<string, Entry>> {
  const what = "Git couldn't save your files, so nothing was changed";
  const stored = new Map<string, Entry>();
  const plain: string[] = [];
  for (const [file, stats] of files) {
    if (stats.isSymbolicLink()) {
      const target = await fs.readlink(onDisk(root, file), { encoding: "buffer" });
      const hash = await changeOrFail(root, ["hash-object", "-w", "--stdin"], what, {
        input: target,
      });
      stored.set(file, { mode: SYMLINK, hash: hash.trim() });
    } else if (stats.isFile()) plain.push(file);
    else throw refuse(`${quoted(file)} isn't an ordinary file, so it can't be saved.`);
  }
  if (!plain.length) return stored;
  const list = plain.map(
    (file) =>
      `"${file.replace(/[\\"]/g, "\\$&").replaceAll("\n", "\\n").replaceAll("\r", "\\r")}"\n`,
  );
  const output = await changeOrFail(
    root,
    ["hash-object", "-w", "--no-filters", "--stdin-paths"],
    what,
    { input: list.join(""), maxBytes: LIST_MAX_BYTES },
  );
  const hashes = output.split(/\r?\n/).filter(Boolean);
  if (hashes.length !== plain.length) throw new GitWorkError(500, `${what}.`);
  plain.forEach((file, i) => {
    const runs =
      process.platform === "win32"
        ? base.get(file)?.mode === "100755"
        : ((files.get(file)?.mode ?? 0) & 0o111) !== 0;
    stored.set(file, { mode: runs ? "100755" : "100644", hash: hashes[i] ?? "" });
  });
  return stored;
}

/** Refuse when putting files back would have to go through or over something not in the list. */
async function checkRoom(
  root: string,
  write: readonly string[],
  remove: ReadonlySet<string>,
): Promise<void> {
  for (const file of write) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/");
      if (remove.has(parent)) break;
      const stats = await look(root, parent);
      if (!stats) break;
      if (!stats.isDirectory())
        throw refuse(`${quoted(parent)} is in the way of ${quoted(file)}. Move it first.`);
    }
    if (!(await look(root, file))?.isDirectory()) continue;
    const walk = async (folder: string): Promise<void> => {
      for (const item of await fs.readdir(onDisk(root, folder), { withFileTypes: true })) {
        const inside = `${folder}/${item.name}`;
        if (item.isDirectory()) await walk(inside);
        else if (!remove.has(inside) && !remove.has(inside.normalize("NFC")))
          throw refuse(`${quoted(file)} is now a folder with other files in it. Move it first.`);
      }
    };
    await walk(file);
  }
}

/** Remove a folder that holds nothing but empty folders; fails, removing no file, otherwise. */
async function removeEmptyFolder(folder: string): Promise<void> {
  for (const name of await fs.readdir(folder)) await removeEmptyFolder(path.join(folder, name));
  await fs.rmdir(folder);
}

/** Remove files, and the folders that leaves empty, but never the one being worked in. */
async function removeFiles(root: string, cwd: string, files: Iterable<string>): Promise<void> {
  const stay = new Set([root, await fs.realpath(root), await fs.realpath(cwd)]);
  for (const file of files) {
    const stats = await look(root, file);
    if (!stats || stats.isDirectory()) continue;
    await fs.unlink(onDisk(root, file));
    let folder = path.dirname(onDisk(root, file));
    while (!stay.has(folder)) {
      try {
        await fs.rmdir(folder);
      } catch {
        break;
      }
      folder = path.dirname(folder);
    }
  }
}

async function withTemp<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "kleio-git-"));
  try {
    return await work(folder);
  } finally {
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

async function undoRefs(root: string): Promise<number[]> {
  const text = await gitText(root, ["for-each-ref", "--format=%(refname)", UNDO_REFS]);
  return text
    .split(/\r?\n/)
    .filter((ref) => /^\d+$/.test(ref.slice(UNDO_REFS.length)))
    .map((ref) => Number(ref.slice(UNDO_REFS.length)))
    .sort((a, b) => a - b);
}

/** Files changed on disk part way through: say where everything is. */
function halfDone(error: unknown, ref: string): GitWorkError {
  const why = error instanceof Error ? cleanText(error.message) : "";
  return new GitWorkError(
    500,
    `Not every file could be put back. Everything is saved in ${ref}. ${why}`.trim(),
  );
}

export async function undo(
  cwd: string,
  { paths, seen }: { paths?: readonly string[]; seen?: Seen } = {},
): Promise<{ saved: string; files: number }> {
  const repo = await ready(cwd, seen);
  const { root, head } = repo;
  const wanted = paths && new Set(paths);
  for (const file of wanted ?? [])
    if (!repo.files.some((known) => known.path === file))
      throw refuse(`${quoted(file)} has no changes to undo.`);
  const base = await readTree(root, head);

  // Everything that differs, chosen or not, goes into the save.
  const disk = new Map<string, Stats | null>();
  const chosen: StatusFile[] = [];
  let inner = false;
  for (const file of repo.files) {
    const stats = await look(root, file.path);
    const submodule =
      base.get(file.path)?.mode === SUBMODULE ||
      (stats?.isDirectory() === true && file.status !== "deleted");
    if (submodule) {
      inner ||= !wanted || wanted.has(file.path);
      continue;
    }
    disk.set(file.path, stats);
    if (file.from !== undefined)
      disk.set(file.from, caseOnly(file.from, file.path) ? null : await look(root, file.from));
    if (!wanted || wanted.has(file.path)) chosen.push(file);
  }
  if (!chosen.length)
    throw refuse(
      inner
        ? "That is another project inside this one. Undo its changes there."
        : "There is nothing to undo.",
    );

  const write: string[] = [];
  const remove = new Set<string>();
  const kept: string[] = [];
  for (const file of chosen) {
    const gone = file.status === "deleted" ? file.path : file.from;
    for (const name of file.from === undefined ? [file.path] : [file.path, file.from]) {
      const stats = disk.get(name);
      // Git says it's gone, yet it's there and not listed as new: an ignored file. Leave it.
      if (name === gone && stats && !stats.isDirectory()) kept.push(name);
      else if (base.has(name)) write.push(name);
      else remove.add(name);
    }
  }
  await checkRoom(root, write, remove);

  return withTemp(async (temp) => {
    const what = "Git couldn't save your files, so nothing was changed";
    const own = (name: string): Record<string, string> => ({
      GIT_INDEX_FILE: path.join(temp, name),
      GIT_AUTHOR_NAME: "Kleio",
      GIT_AUTHOR_EMAIL: "kleio@localhost",
      GIT_COMMITTER_NAME: "Kleio",
      GIT_COMMITTER_EMAIL: "kleio@localhost",
    });
    const save = async (
      name: string,
      parents: readonly string[],
      message: string,
    ): Promise<string> => {
      const tree = (await changeOrFail(root, ["write-tree"], what, { env: own(name) })).trim();
      const args = ["-c", "i18n.commitEncoding=UTF-8", "commit-tree", tree];
      for (const parent of parents) args.push("-p", parent);
      return (
        await changeOrFail(root, [...args, "-F", "-"], what, { env: own(name), input: message })
      ).trim();
    };

    // What is staged can differ from both HEAD and the disk, so it is saved too.
    const index = (await gitText(root, ["rev-parse", "--git-path", "index"])).replace(/\r?\n$/, "");
    await fs
      .copyFile(path.resolve(root, index), path.join(temp, "staged"))
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    const staged = await save("staged", head ? [head] : [], "Staged before an undo");

    const start = ["read-tree", head ?? "--empty"];
    await changeOrFail(root, start, what, { env: own("base") });
    await changeOrFail(root, start, what, { env: own("full") });
    const present = new Map<string, Stats>();
    const entries = new Map<string, Entry | null>();
    for (const [file, stats] of disk) {
      if (stats && !stats.isDirectory()) present.set(file, stats);
      else entries.set(file, null);
    }
    for (const [file, entry] of await storeFiles(root, present, base)) entries.set(file, entry);
    await setIndex(root, entries, staged.length, own("full"));
    const note: SavedUndo = { root, base: head, index: staged, files: [...write, ...remove], kept };
    const full = await save(
      "full",
      head ? [head, staged] : [staged],
      `Saved before an undo\n\n${JSON.stringify(note)}\n`,
    );
    const newest = (await undoRefs(root)).pop() ?? 0;
    const saved = `${UNDO_REFS}${Math.max(Date.now(), newest + 1)}`;
    // The empty last argument: only if that name is still free.
    await changeOrFail(root, ["update-ref", saved, full, ""], what);

    for (const file of [...write, ...remove]) {
      const twin = chosen.some((one) => one.from === file && caseOnly(one.from, one.path));
      if (!twin && mark(await look(root, file)) !== mark(disk.get(file) ?? null))
        throw refuse(`${quoted(file)} changed just now, so nothing was undone. Try again.`);
    }
    try {
      await removeFiles(root, cwd, remove);
      for (const file of write)
        if ((await look(root, file))?.isDirectory()) await removeEmptyFolder(onDisk(root, file));
      if (write.length)
        await changeOrFail(
          root,
          ["checkout-index", "-f", "-z", "--stdin"],
          "Git couldn't put the files back",
          { input: write.map((file) => `${file}\0`).join(""), env: own("base") },
        );
      const back = new Map<string, Entry | null>();
      for (const file of [...write, ...remove, ...kept]) back.set(file, base.get(file) ?? null);
      await setIndex(root, back, staged.length);
    } catch (error) {
      throw halfDone(error, saved);
    }
    await gitChange(root, ["update-index", "-q", "--refresh"]);
    const old = (await undoRefs(root)).slice(0, -UNDO_KEEP);
    if (old.length)
      await gitChange(root, ["update-ref", "--stdin"], {
        input: old.map((ms) => `delete ${UNDO_REFS}${ms}\n`).join(""),
      });
    return { saved, files: chosen.length };
  });
}

async function readSaved(root: string, saved: string): Promise<SavedUndo> {
  const gone = refuse("That undo is no longer saved, so it can't be brought back.");
  if (!saved.startsWith(UNDO_REFS) || !/^\d+$/.test(saved.slice(UNDO_REFS.length))) throw gone;
  const result = await gitRead(root, ["cat-file", "commit", saved], { maxBytes: LIST_MAX_BYTES });
  if (result.code !== 0) throw gone;
  const text = result.stdout;
  try {
    // Headers, a blank line, our title, a blank line, then the note.
    const title = text.indexOf("\n\n");
    return JSON.parse(text.slice(text.indexOf("\n\n", title + 2) + 2)) as SavedUndo;
  } catch {
    throw gone;
  }
}

/** Write saved files exactly as they were stored, all read out before the first one is touched. */
async function writeFiles(
  root: string,
  temp: string,
  entries: ReadonlyMap<string, Entry>,
  before: () => Promise<void>,
): Promise<void> {
  const store = path.join(temp, "files");
  const out = await fs.open(store, "w+");
  try {
    const result = await gitChange(root, ["cat-file", "--batch"], {
      input: [...entries.values()].map((entry) => `${entry.hash}\n`).join(""),
      stdoutFd: out.fd,
    });
    if (result.code !== 0) throw failure("Git couldn't read the saved files", result);
    let at = 0;
    const places = new Map<string, { start: number; size: number }>();
    for (const file of entries.keys()) {
      const bytes = Buffer.alloc(200);
      const { bytesRead } = await out.read(bytes, 0, bytes.length, at);
      const line = bytes.subarray(0, bytesRead).toString("latin1").split("\n")[0] ?? "";
      const size = /^[0-9a-f]+ blob (\d+)$/.exec(line)?.[1];
      if (size === undefined) throw new GitWorkError(500, "Some of the saved files are missing.");
      places.set(file, { start: at + line.length + 1, size: Number(size) });
      at += line.length + 1 + Number(size) + 1;
    }
    await before();
    for (const [file, entry] of entries) {
      const place = places.get(file);
      if (!place) continue;
      const target = onDisk(root, file);
      const now = await look(root, file);
      if (now?.isDirectory()) await removeEmptyFolder(target);
      else if (now) await fs.unlink(target);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const { start, size } = place;
      if (entry.mode === SYMLINK) {
        const bytes = Buffer.alloc(size);
        await out.read(bytes, 0, size, start);
        await fs.symlink(bytes, target);
        continue;
      }
      const mode = entry.mode === "100755" ? 0o777 : 0o666;
      if (size === 0) await fs.writeFile(target, "", { flag: "wx", mode });
      else
        await pipeline(
          out.createReadStream({ start, end: start + size - 1, autoClose: false }),
          createWriteStream(target, { flags: "wx", mode }),
        );
    }
  } finally {
    await out.close();
  }
}

export async function restore(cwd: string, saved: string): Promise<{ files: number }> {
  const { root } = await ready(cwd);
  const note = await readSaved(root, saved);
  if (note.root !== root) throw refuse("That undo was made in another folder. Open it there.");
  const base = await readTree(root, note.base);
  const full = await readTree(root, saved);
  const staged = await readTree(root, note.index);

  const changed = new Set(
    note.base
      ? (
          await gitText(root, ["diff", "--name-only", "--no-renames", "-z", note.base, "--"], {
            maxBytes: LIST_MAX_BYTES,
            timeoutMs: 60_000,
          })
        ).split("\0")
      : [],
  );
  for (const file of note.files) {
    const isNew = !base.has(file);
    const twin = isNew && note.files.some((other) => base.has(other) && caseOnly(other, file));
    const stats = isNew && !twin ? await look(root, file) : null;
    if (changed.has(file) || (stats && !stats.isDirectory()))
      throw refuse(`${quoted(file)} has changed since the undo, so it can't be brought back.`);
  }

  const write = new Map<string, Entry>();
  const remove = new Set<string>();
  for (const file of note.files) {
    const entry = full.get(file);
    if (entry) write.set(file, entry);
    else remove.add(file);
  }
  await checkRoom(root, [...write.keys()], remove);
  await withTemp(async (temp) => {
    let started = false;
    try {
      await writeFiles(root, temp, write, async () => {
        started = true;
        await removeFiles(root, cwd, remove);
      });
      const back = new Map<string, Entry | null>();
      for (const file of [...note.files, ...note.kept]) back.set(file, staged.get(file) ?? null);
      await setIndex(root, back, note.index.length);
    } catch (error) {
      throw started ? halfDone(error, saved) : error;
    }
  });
  await gitChange(root, ["update-index", "-q", "--refresh"]);
  return { files: note.files.length };
}
