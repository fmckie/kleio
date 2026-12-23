// What git says about a folder right now: its branch, what it's in the middle of, and every
// file that isn't committed.
import { existsSync } from "node:fs";
import path from "node:path";
import { failure, gitRead, gitText } from "./git-run.js";

export interface StatusFile {
  path: string;
  from?: string;
  status: "added" | "changed" | "deleted" | "renamed" | "untracked" | "conflict";
  staged: boolean;
}

export interface RepoStatus {
  root: string;
  branch: string | null;
  detached: boolean;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  state: "clean" | "merging" | "rebasing" | "cherry-picking" | "reverting";
  files: StatusFile[];
}

/** Files in the git dir that mean something is half done. A rebase comes first: it can hold the others. */
const MARKERS = [
  ["rebase-merge", "rebasing"],
  ["rebase-apply", "rebasing"],
  ["MERGE_HEAD", "merging"],
  ["CHERRY_PICK_HEAD", "cherry-picking"],
  ["REVERT_HEAD", "reverting"],
] as const;

const STATUS_MAX_BYTES = 64 * 1024 * 1024;

/** The rest of a record after its first `count` space-separated fields: the path, spaces and all. */
function afterFields(record: string, count: number): string {
  let at = 0;
  for (let i = 0; i < count; i++) at = record.indexOf(" ", at) + 1;
  return record.slice(at);
}

function parseFiles(records: readonly string[]): StatusFile[] {
  const files = new Map<string, StatusFile>();
  const untracked = new Set<string>();
  for (let i = 0; i < records.length; i++) {
    const record = records[i] ?? "";
    const index = record[2] ?? ".";
    const work = record[3] ?? ".";
    const staged = index !== ".";
    if (record.startsWith("1 ")) {
      const file = afterFields(record, 8);
      const status =
        index === "D" || work === "D"
          ? "deleted"
          : index === "A" || work === "A"
            ? "added"
            : "changed";
      files.set(file, { path: file, status, staged });
    } else if (record.startsWith("2 ")) {
      const file = afterFields(record, 9);
      const from = records[++i] ?? "";
      if (index === "C" || work === "C") {
        files.set(file, { path: file, status: work === "D" ? "deleted" : "added", staged });
      } else if (work === "D") {
        // Renamed, then removed: neither name is on disk any more.
        files.set(from, { path: from, status: "deleted", staged });
        files.set(file, { path: file, status: "deleted", staged });
      } else {
        files.set(file, { path: file, from, status: "renamed", staged });
      }
    } else if (record.startsWith("u ")) {
      const file = afterFields(record, 10);
      files.set(file, { path: file, status: "conflict", staged: false });
    } else if (record.startsWith("? ") && !record.endsWith("/")) {
      // One ending in "/" is another repo inside this one: not ours to list.
      untracked.add(record.slice(2));
    }
  }
  for (const file of [...files.values()]) {
    if (file.from === undefined || !untracked.delete(file.from)) continue;
    // The old name is in use again: a new file here and a changed one there.
    files.set(file.path, { path: file.path, status: "added", staged: file.staged });
    files.set(file.from, { path: file.from, status: "changed", staged: file.staged });
  }
  for (const file of untracked) {
    const known = files.get(file);
    if (known?.status === "conflict") continue;
    // Removed from the index but kept on disk: one changed file, not two.
    if (known) files.set(file, { path: file, status: "changed", staged: known.staged });
    else files.set(file, { path: file, status: "untracked", staged: false });
  }
  return [...files.values()];
}

/** Null when the folder isn't in a git project (or is a bare one, with no files to show). */
export async function readStatus(cwd: string): Promise<RepoStatus | null> {
  const where = await gitRead(cwd, [
    "rev-parse",
    "--show-toplevel",
    ...MARKERS.flatMap(([name]) => ["--git-path", name]),
  ]);
  if (where.code !== 0) {
    if (/not a git repository|must be run in a work tree/i.test(where.stderr)) return null;
    // A folder that is gone looks the same as a missing git.
    if (where.missing && !existsSync(cwd)) return null;
    throw failure("Git couldn't read this project", where);
  }
  const [top = "", ...markers] = where.stdout.split(/\r?\n/);
  const root = path.normalize(top);
  const at = MARKERS.findIndex((_, i) => existsSync(path.resolve(cwd, markers[i] ?? "")));

  const text = await gitText(
    root,
    [
      "status",
      "--porcelain=v2",
      "--branch",
      "-z",
      "--untracked-files=all",
      "--find-renames",
      "--ignore-submodules=dirty",
    ],
    { maxBytes: STATUS_MAX_BYTES, timeoutMs: 30_000 },
  );
  const records = text.split("\0");
  const header = (name: string): string | null => {
    const start = `# branch.${name} `;
    return records.find((record) => record.startsWith(start))?.slice(start.length) ?? null;
  };
  const oid = header("oid");
  const name = header("head");
  const detached = name === "(detached)";
  const counts = /^\+(\d+) -(\d+)$/.exec(header("ab") ?? "");
  return {
    root,
    branch: detached ? null : name,
    detached,
    head: oid === "(initial)" ? null : oid,
    upstream: header("upstream"),
    ahead: Number(counts?.[1] ?? 0),
    behind: Number(counts?.[2] ?? 0),
    state: MARKERS[at]?.[1] ?? "clean",
    files: parseFiles(records.filter((record) => !record.startsWith("# "))),
  };
}
