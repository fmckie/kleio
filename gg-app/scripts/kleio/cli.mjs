#!/usr/bin/env node
import { realpathSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changes, check, checkout, entry, fail, home, owned, stat, support } from "./common.mjs";
import { preflight } from "./build.mjs";

export const pinFile = join(support, "checkout");
export function resolveCheckout(script = fileURLToPath(import.meta.url)) {
  const target = realpathSync(script),
    root = resolve(dirname(target), "../../..");
  check(
    target === join(root, "gg-app/scripts/kleio/cli.mjs") && root === join(home, "kleio"),
    "Not the pinned ~/kleio entrypoint.",
  );
  owned(target, false);
  const id = checkout(root, join(home, "kleio"));
  if (stat(pinFile)) {
    owned(pinFile, false);
    check(
      JSON.parse(readFileSync(pinFile, "utf8")) === id,
      "Checkout identity changed. Review the setup pin.",
    );
  } else
    check(
      !stat(join(home, ".local/bin/kleio"))?.isSymbolicLink(),
      "Missing checkout pin. Inspect the existing link.",
    );
  return root;
}
const commands = {
  dev: {
    flags: ["--onboarding", "--resume"],
    summary: "Run one isolated Kleio Dev session",
    detail:
      "Leave it open for Vite HMR, incremental Rust rebuilds and backend reloads.\nSign in separately. Quit Kleio Dev or press Ctrl-C to stop this session.\n--onboarding           Start offline at Welcome, without a host or accounts.\n--onboarding --resume  Resume the last simulated setup.",
  },
  status: {
    flags: [],
    summary: "Show apps, servers, checkout, disk and reclaimable storage",
    detail: "Read-only. Checks local process ownership, not credentials or production APIs.",
  },
  install: {
    flags: ["--check", "--rollback"],
    summary: "Build and promote this checkout locally, never publish",
    detail:
      "--check     Read-only source, disk, signing and installation checks. No build or quit.\n--rollback  Recover an interrupted install or restore a verified previous bundle.\nWithout flags, review changes and confirm before replacing /Applications/Kleio.app.",
  },
  clean: {
    flags: ["--dry-run", "--apply", "--deep"],
    summary: "Review development storage; no automatic deletion",
    detail:
      "--dry-run   Print the audit without prompting.\n--apply     Select eligible rows and confirm explicitly in a terminal.\n--deep      Include warm verification outputs; applying requires a second confirmation.",
  },
};
const help = [
  "Usage: kleio <command> [options]",
  ...Object.entries(commands).map(([cmd, c]) => `  ${cmd.padEnd(10)}${c.summary}`),
  "Use kleio <command> --help for details.",
].join("\n");
export async function main([cmd, ...args] = process.argv.slice(2)) {
  if (!cmd || (["-h", "--help", "help"].includes(cmd) && !args.length)) return console.log(help);
  if (cmd === "help" && args.length === 1 && Object.hasOwn(commands, args[0]))
    return main([args[0], "--help"]);
  check(Object.hasOwn(commands, cmd), help, 2);
  const { flags, summary, detail } = commands[cmd];
  if (args.length === 1 && ["-h", "--help"].includes(args[0])) {
    const options =
      cmd === "dev"
        ? " [--onboarding [--resume]]"
        : flags.length
          ? ` [${flags.filter((f) => f !== "--deep").join(" | ")}]`
          : "";
    return console.log(
      `Usage: kleio ${cmd}${options}${cmd === "clean" ? " [--deep]" : ""}\n${summary}\n${detail}`,
    );
  }
  check(
    new Set(args).size === args.length &&
      args.every((a) => flags.includes(a)) &&
      (cmd !== "install" || args.length <= 1) &&
      (!args.includes("--resume") || args.includes("--onboarding")) &&
      !(args.includes("--apply") && args.includes("--dry-run")),
    help,
    2,
  );
  check(process.platform === "darwin", "Kleio tools require macOS.");
  const start = Date.now();
  let n = 0;
  const stage = (msg) =>
    console.log(`[${++n}] +${((Date.now() - start) / 1000).toFixed(1)}s ${msg}`);
  const root = resolveCheckout(),
    status = changes(root);
  stage(
    `${root} · ${JSON.stringify(status.branch)} @ ${status.head.slice(0, 12)} · ${status.rows.length} changes (${status.untracked} untracked)`,
  );
  if (cmd === "clean" || cmd === "status") preflight(root, "audit");
  const ctx = { root, stage, args };
  if (cmd === "status") (await import("./status.mjs")).runStatus(ctx);
  if (cmd === "clean") await (await import("./clean.mjs")).runClean(ctx);
  if (cmd === "dev") await (await import("./dev.mjs")).runDev(ctx);
  if (cmd === "install") await (await import("./install.mjs")).installLocal(ctx);
  stage("Done");
}
if (entry(import.meta.url)) main().catch(fail);
