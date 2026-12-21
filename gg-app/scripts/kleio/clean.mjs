import { join, dirname } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { cache, check, confirm, git, owned, stat, support } from "./common.mjs";
import {
  activity,
  generatedItem,
  measure,
  privateAllocation,
  removeVerified,
  validateIdle,
} from "./safety.mjs";
import { available, format, withLease } from "./build.mjs";
import { backupList, rotationCandidate, moveSurplus } from "./macos.mjs";

export const crates = ["gg-app/src-tauri", "packages/kleio-link"];
export function inventory(root) {
  const items = [];
  const probe = activity();
  function add(path, kind, scope, tree, reason, deep = false) {
    const ancestor = tree || dirname(path);
    let dir = dirname(path);
    while (dir !== ancestor && dir !== dirname(dir)) {
      if (!stat(dir)?.isDirectory()) return;
      dir = dirname(dir);
    }
    if (!stat(path)) return;
    const item = { path, kind, scope, tree, reason, deep, activity: probe(scope) };
    items.push(item);
    try {
      owned(path);
      const device = stat(dirname(path)).dev;
      check(stat(path).dev === device, "Different volume.");
      if (
        tree &&
        tree !== root &&
        item.activity === "idle" &&
        !items.some((other) => other.reviewOnly && path.startsWith(other.path + "/"))
      ) {
        try {
          validateIdle(item, probe);
          item.reviewOnly = true;
          Object.assign(item, privateAllocation(path));
        } catch (e) {
          item.reason = e.publicMessage || "Unverified worktree output";
        }
      }
      item.bytes ??= measure(path, device);
      item.reason ??=
        item.activity === "idle"
          ? "No CLI provenance; mixed or legacy output retained."
          : "Activity detected or unknown.";
    } catch (e) {
      item.reason = e.publicMessage || "Unverifiable";
    }
  }
  const common = join(root, ".git");
  const registered = git(root, "worktree", "list", "--porcelain", "-z")
    .split("\0")
    .filter((r) => r.startsWith("worktree "))
    .map((r) => r.slice(9));
  for (const tree of registered) {
    if (
      tree !== root &&
      !(
        dirname(tree) === join(root, ".gg") &&
        /^[a-zA-Z0-9._-]+$/.test(tree.slice(tree.lastIndexOf("/") + 1))
      )
    )
      continue;
    try {
      owned(tree);
      if (
        git(tree, "rev-parse", "--path-format=absolute", "--git-common-dir").trim() !== common ||
        git(tree, "rev-parse", "--show-toplevel").trim() !== tree
      )
        continue;
    } catch {
      continue;
    }
    for (const crate of crates) {
      const base = join(tree, crate),
        target = join(base, "target");
      if (tree === root) {
        add(target, "Cargo", target, tree, "Protected main target");
        for (const name of ["host", "sidecar", "binaries"])
          add(
            join(base, name),
            "runtime staging",
            base,
            tree,
            "Main packaging inputs; retained",
            true,
          );
        continue;
      }
      for (const name of ["host", "sidecar", "binaries"])
        add(
          join(target, "release", name),
          "temporary packaging copy",
          tree,
          tree,
          "No manifest; retain staging and any release evidence",
          true,
        );
      add(join(target, "debug"), "debug + runtime copies", tree, tree);
      for (const arch of ["", "aarch64-apple-darwin", "x86_64-apple-darwin"])
        add(
          join(target, arch, "release/deps"),
          "compiler dependencies",
          tree,
          tree,
          "Release tree; no trusted manifest",
          true,
        );
      for (const name of ["host", "sidecar", "binaries"])
        add(join(base, name), "staged runtime", tree, tree, "Unverified staging; retained");
    }
    if (tree !== root) {
      let sameLock = false;
      try {
        const locks = [root, tree].map((dir) => join(dir, "pnpm-lock.yaml"));
        locks.forEach((file) => owned(file, false));
        sameLock = readFileSync(locks[0]).equals(readFileSync(locks[1]));
      } catch {
        // A missing or linked lock cannot prove a match.
      }
      add(
        join(tree, "node_modules"),
        sameLock ? "dependencies (same lock as main; possible duplicate)" : "dependencies",
        tree,
        tree,
        "Worktree dependencies; no verified redundant install",
        true,
      );
      for (const name of ["gg-app/node_modules/.vite", "node_modules/.cache"])
        add(
          join(tree, name),
          "generated dependency cache",
          tree,
          tree,
          "Worktree cache; no CLI provenance",
          true,
        );
    }
  }
  if (stat(cache)) {
    owned(cache);
    for (const name of ["install-app", "install-link", "dev-app"]) {
      const scope = join(cache, name);
      if (!stat(scope)?.isDirectory()) continue;
      add(scope, "build and staging", scope, null, "Warm or mixed output; protected", true);
      if (
        name === "install-app" &&
        stat(scope)?.isDirectory() &&
        items.at(-1)?.bytes !== undefined
      ) {
        for (const child of readdirSync(scope)) {
          if (child === "payload" || /^smoke-[a-zA-Z0-9]{6}$/.test(child))
            add(
              join(scope, child),
              "packaging (included above)",
              scope,
              null,
              "Private staging or smoke evidence; retained",
              true,
            );
        }
      }
    }
    for (const name of ["verify-app", "verify-link"]) {
      const slot = join(cache, name);
      if (stat(slot)) items.push(generatedItem(slot, root, probe));
    }
  }
  const backups = join(support, "backups");
  if (stat(backups)) {
    owned(backups);
    try {
      check(
        !stat(join(support, ".lease")) && !stat(join(support, "recovery.json")),
        "Active install or recovery",
      );
      const records = backupList(),
        surplus = rotationCandidate(records);
      for (const record of records) {
        const folder = dirname(record.path);
        const active = probe(folder);
        items.push({
          path: folder,
          scope: folder,
          backup: record,
          activity: active,
          bytes: measure(folder),
          deep: true,
          kind: "verified CLI backup",
          reason:
            record !== surplus
              ? "Required rollback copy"
              : active !== "idle"
                ? "Active or unknown"
                : undefined,
        });
      }
    } catch {
      add(backups, "rollback bundles", backups, null, "Unverified or interrupted install", true);
    }
  }
  return items;
}
export function planCleanup(items, deep = false) {
  return items.map((item, i) => ({
    ...item,
    id: i + 1,
    reason: item.reason || (!deep && item.deep ? "Needs --deep review" : undefined),
  }));
}
export function reclaimable(plan) {
  return plan.reduce(
    (n, i) =>
      n +
      (i.reason || i.backup || i.reviewOnly || !i.files?.length
        ? 0
        : (i.privateBytes ?? i.bytes ?? 0)),
    0,
  );
}
export function reviewSummary(items) {
  const rows = items.filter((i) => i.reviewOnly && Number.isFinite(i.bytes));
  if (!rows.length) return;
  const allocated = rows.reduce((n, i) => n + i.bytes, 0);
  const measured = rows.filter((i) => Number.isFinite(i.privateBytes));
  const privateBytes = measured.reduce((n, i) => n + i.privateBytes, 0);
  console.log(
    `Idle worktree outputs (review only, retained): ${format(allocated)} allocated${measured.length ? ` · ${format(privateBytes)} APFS private across ${measured.length}/${rows.length} paths` : ""}. Not counted as reclaimable.`,
  );
}
export function report(plan) {
  const total = reclaimable(plan);
  for (const item of plan) {
    const { id, path, kind, bytes, reason, activity } = item;
    const allocation =
      item.privateBytes === undefined ? "" : ` · ${format(item.privateBytes)} private`;
    console.log(
      `${id}. ${path} · ${Number.isFinite(bytes) ? format(bytes) : "size unknown"} · ${kind}${allocation} · ${activity} · ${reason ? `SKIP: ${reason} (protected/unproven, high risk)` : item.backup ? "surplus, move to Trash only (no immediate recovery)" : "verified rebuildable, high confidence, low risk"}`,
    );
  }
  reviewSummary(plan);
  if (!plan.some((i) => !i.reason && i.files?.length))
    console.log("No verified compiler files eligible for this selection. Keep the current caches.");
  console.log(
    `Projected recovery ${format(total)} (private bytes where available; otherwise allocation upper bound). Preserved: source, user data, releases, backups and main targets.`,
  );
}
export async function runClean({ root, args, stage }) {
  stage("Read-only storage review");
  const items = inventory(root);
  const plan = planCleanup(items, args.includes("--deep"));
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  if (!args.length && interactive) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const choice = await rl.question(
        "Review [Enter] recommendations, [a]ll paths or [d]eep preview: ",
      );
      check(["", "a", "d"].includes(choice), "No changes made.", 2);
      if (choice === "d") return report(planCleanup(items, true));
      if (!choice) {
        const recommended = plan.filter((i) => !i.reason);
        report(recommended);
        reviewSummary(plan);
        console.log(
          `${plan.length - recommended.length} protected or unverified paths omitted. ${recommended.length ? "Use kleio clean --apply to select rows." : "No removal recommended."} See kleio clean --dry-run for all paths.`,
        );
        return;
      }
    } finally {
      rl.close();
    }
  }
  report(plan);
  if (args.includes("--apply")) {
    check(process.stdin.isTTY && process.stdout.isTTY, "Use an interactive terminal.");
    check(
      plan.some((i) => !i.reason),
      "Nothing eligible. No changes made.",
    );
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let selection;
    try {
      selection = await rl.question("Exact row numbers, comma-separated: ");
    } finally {
      rl.close();
    }
    const before = available(root);
    try {
      await applyPlan(plan, selection, args.includes("--deep"));
    } finally {
      const after = available(root);
      console.log(
        `Available: ${format(before)} before → ${format(after)} after · net ${format(after - before)}`,
      );
    }
  }
}
export async function applyPlan(plan, selection, deep, ask = confirm, probe = activity) {
  const ids = selection.split(",");
  check(
    /^[1-9]\d*(,[1-9]\d*)*$/.test(selection) && new Set(ids).size === ids.length,
    "Invalid selection.",
  );
  const rows = ids.map((id) => plan.find((row) => row.id === Number(id)));
  check(
    rows.every((i) => i && !i.reviewOnly && !i.reason && (!i.deep || deep)),
    "Protected or unknown selection.",
  );
  await ask(`remove ${selection}`);
  if (deep) await ask(`deep remove ${selection}`);
  for (const row of rows) {
    const before = available(row.scope);
    check(Number.isSafeInteger(before), "Unknown capacity.");
    try {
      if (row.backup) {
        check(deep && row.path === dirname(row.backup.path), "Unexpected rollback path.");
        await withLease(support, () => moveSurplus(row.backup));
      } else removeVerified(row, probe);
    } catch {
      check(false, `Stopped at ${row.path}; retained remaining files. Review again.`);
    } finally {
      console.log(
        `${row.path}: net free change ${available(row.backup ? support : row.scope) - before} bytes`,
      );
    }
  }
}
