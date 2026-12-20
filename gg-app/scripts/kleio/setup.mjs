import { execFileSync } from "node:child_process";
import { readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { isAbsolute, join } from "node:path";
import { pinFile, resolveCheckout } from "./cli.mjs";
import {
  check,
  checkout,
  confirm,
  entry,
  fail,
  home,
  owned,
  privateDir,
  stat,
  support,
  systemPath,
} from "./common.mjs";

export function checkNamespace(bin, paths, unlink = false) {
  owned(bin);
  check(
    paths.includes(bin) &&
      paths.every(
        (dir) => isAbsolute(dir) && ((unlink && dir === bin) || !stat(join(dir, "kleio"))),
      ),
    "Missing ~/.local/bin on PATH or another kleio is present. Existing commands and links will not be replaced.",
  );
}

function loginPaths() {
  const user = userInfo().username;
  try {
    // Probe aliases and functions in a new interactive login shell, not just this process's PATH.
    const result = execFileSync(
      "/bin/zsh",
      [
        "-lic",
        `
      if builtin whence -w kleio >/dev/null 2>&1; then exit 1; fi
      builtin whence -p node >/dev/null || exit 1
      builtin print -r -- "kleio-path:$PATH"
    `,
      ],
      {
        cwd: "/",
        env: {
          HOME: home,
          USER: user,
          LOGNAME: user,
          SHELL: "/bin/zsh",
          TERM: "dumb",
          PATH: systemPath,
        },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 20000,
      },
    );
    const paths = result.trimEnd().split("\n").at(-1);
    if (paths.startsWith("kleio-path:")) return paths.slice("kleio-path:".length).split(":");
  } catch {
    // Startup output can include private settings; never echo it.
  }
  check(
    false,
    "Fresh zsh has a kleio conflict, cannot find Node or did not finish startup. Check type -a kleio and type -a node.",
  );
}

export async function linkCommand(args = process.argv.slice(2)) {
  check(process.platform === "darwin", "Setup requires macOS.");
  check(
    !args.length || (args.length === 1 && args[0] === "--unlink"),
    "Use pnpm kleio:setup [--unlink].",
    2,
  );
  const root = resolveCheckout(),
    target = join(root, "gg-app/scripts/kleio/cli.mjs");
  const bin = join(home, ".local/bin"),
    link = join(bin, "kleio");
  checkNamespace(bin, process.env.PATH.split(":"), !!args.length);
  const matches = () => {
    const s = stat(link);
    return s?.isSymbolicLink() && s.uid === process.getuid() && readlinkSync(link) === target;
  };
  if (args.length) {
    check(matches(), "Not our link.");
    await confirm("unlink kleio");
    check(matches(), "Link changed.");
    unlinkSync(link);
    return;
  }
  checkNamespace(bin, loginPaths());
  privateDir(support);
  const id = checkout(root, join(home, "kleio"));
  if (!stat(pinFile))
    writeFileSync(pinFile, JSON.stringify(id), { flag: "wx", mode: 0o600, flush: true });
  check(resolveCheckout() === root, "Checkout changed during setup.");
  symlinkSync(target, link);
  console.log(`Linked ${link} → ${target}. Check type -a kleio in a fresh Terminal.`);
}
if (entry(import.meta.url)) linkCommand().catch(fail);
