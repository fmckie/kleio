// Loaded with --import before a release script: every command it runs is answered here,
// from files in $KLEIO_STAND_INS, so nothing reaches GitHub, Apple or a keychain. Works on
// every OS, and any command it doesn't know fails.
import childProcess from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, join } from "node:path";

const state = process.env.KLEIO_STAND_INS;
const file = (name) => join(state, name);
const world = () => JSON.parse(readFileSync(file("world.json"), "utf8"));
const save = (next) => writeFileSync(file("world.json"), JSON.stringify(next));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ok = (stdout = "", stderr = "") => ({ status: 0, stdout, stderr });
const no = (stderr = "", stdout = "") => ({ status: 1, stdout, stderr });
const notFound = () => no("gh: Not Found (HTTP 404)");

Object.defineProperty(process, "platform", { value: "darwin" });
Object.defineProperty(process, "arch", { value: "arm64" });

const IDENTITY = "Developer ID Application: Example (35MTH2SNXQ)";
const SIGNED = `CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+1 location=embedded
Timestamp=1 Jan 2026 at 00:00:00
TeamIdentifier=35MTH2SNXQ`;
const ENTITLEMENTS = ["allow-jit", "allow-unsigned-executable-memory", "disable-library-validation"]
  .map((name) => `<key>com.apple.security.cs.${name}</key><true/>`)
  .join("");

function buildApp(args, { cwd, env }) {
  const { version } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  const bundle = join(cwd, "src-tauri", "target", "release", "bundle");
  const app = join(bundle, "macos", "Kleio.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
  mkdirSync(join(bundle, "dmg"), { recursive: true });
  const machO = Buffer.from("cffaedfe0c00000100000000", "hex");
  for (const name of ["ggnode", "gg-app"]) writeFileSync(join(app, "Contents/MacOS", name), machO);
  cpSync(join(cwd, "src-tauri", "sidecar"), join(app, "Contents/Resources/sidecar"), {
    recursive: true,
  });
  const tar = Buffer.from(`update ${version}`);
  writeFileSync(`${app}.tar.gz`, tar);
  writeFileSync(join(bundle, "dmg", `Kleio_${version}_aarch64.dmg`), `disk image ${version}`);

  // A minisign signature, as Tauri makes it.
  const key = world().wrongKey
    ? generateKeyPairSync("ed25519").privateKey
    : { key: env.TAURI_SIGNING_PRIVATE_KEY, format: "pem" };
  const signature = sign(null, createHash("blake2b512").update(tar).digest(), key);
  const comment = "timestamp:1";
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), key);
  const body = Buffer.concat([Buffer.from("ED"), Buffer.alloc(8, 7), signature]);
  writeFileSync(
    `${app}.tar.gz.sig`,
    Buffer.from(
      `untrusted comment: x\n${body.toString("base64")}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`,
    ).toString("base64"),
  );
  return ok();
}

function pnpm(args, options) {
  if (args.includes("tauri")) return buildApp(args, options);
  if (args.includes("vitest")) return world().versionsDisagree ? no() : ok();
  return ok();
}

function git(args) {
  const { commit, dirty, pushed = true, onMain = true } = world();
  if (args.includes("rev-parse")) return ok(`${commit}\n`);
  if (args.includes("status")) return ok(dirty ? " M file\n" : "");
  if (args.includes("branch")) return ok(pushed ? "  origin/main\n" : "");
  if (args.includes("merge-base")) return onMain ? ok() : no();
  return args.includes("fetch") ? ok() : no(`git ${args.join(" ")}`);
}

function security(args) {
  const { keychain, identities = 1 } = world();
  const at = args.at(-1);
  if (args[0] === "find-identity")
    return ok(
      Array.from(
        { length: identities },
        (_, n) => `  ${n + 1}) ${"A".repeat(40)} "${IDENTITY}"\n`,
      ).join(""),
    );
  if (args[0] === "find-generic-password") {
    const item = keychain?.[args[args.indexOf("-s") + 1]];
    if (!item) return no("The specified item could not be found in the keychain.");
    return ok(args.includes("-w") ? `${item.secret}\n` : `    "acct"<blob>="${item.account}"\n`);
  }
  if (args[0] === world().keychainFails) return no("security: failed");
  if (args[0] === "create-keychain") writeFileSync(at, "");
  if (args[0] === "delete-keychain") rmSync(at);
  if (args[0] === "list-keychains" && !args.includes("-s")) return ok('    "/login.keychain-db"\n');
  return ok();
}

function xcrun(args) {
  const { appleRefuses, notarized = true } = world();
  if (args.includes("history")) return appleRefuses ? no("401") : ok("{}");
  if (args.includes("submit"))
    return ok(JSON.stringify({ id: "1", status: notarized ? "Accepted" : "Invalid" }));
  return ok();
}

function gh(args, { input, stdio }) {
  const now = world();
  if (now.offline) return no("error connecting to api.github.com");
  const { release } = now;
  if (args[0] === "auth") return ok();
  if (args[0] === "secret" && args[1] === "set") {
    now.secrets = { ...now.secrets, [args[2]]: input };
    save(now);
    return ok();
  }
  if (args[0] === "secret")
    return ok(JSON.stringify(Object.keys(now.secrets ?? {}).map((name) => ({ name }))));
  if (args[0] === "release" && args[1] === "view") {
    if (!release) return no("release not found");
    const assets = release.assets.map(({ name, digest }) => ({ name, digest }));
    return ok(JSON.stringify({ databaseId: release.id, isDraft: release.draft, assets }));
  }
  if (args[0] === "release" && args[1] === "create") {
    if (now.createFails) return no("HTTP 500");
    const files = args.slice(args.indexOf("--notes") + 2).slice(now.uploadStops ? 1 : 0);
    now.release = {
      id: 77,
      draft: args.includes("--draft"),
      tag_name: args[2],
      target_commitish: args[args.indexOf("--target") + 1],
      html_url: "https://example.test/release",
      assets: files.map((path, n) => {
        const bytes = readFileSync(path);
        writeFileSync(file(`asset-${n}`), bytes);
        return { id: n, name: basename(path), state: "uploaded", digest: `sha256:${sha(bytes)}` };
      }),
    };
    save(now);
    return ok();
  }
  if (args[0] === "release" && args[1] === "edit") {
    release.draft = !args.includes("--draft=false");
    save(now);
    return ok();
  }
  if (args[0] !== "api") return no(`gh ${args.join(" ")}`);

  const path = args.find((arg) => /^(user|repos\/)/.test(arg));
  const method = args[args.indexOf("-X") + 1];
  const json = (value) => (value ? ok(JSON.stringify(value)) : notFound());
  if (path === "user") return json({ login: "owner", id: 1 });
  if (/^repos\/[^/]+\/[^/]+$/.test(path))
    return json({ permissions: { admin: now.admin ?? true } });
  if (path.includes("/environments/")) {
    const [, name, policies] = path.match(/environments\/([^/]+)(\/deployment-branch-policies)?$/);
    now.environments ??= {};
    const branches = (now.branches ??= {});
    if (method === "PUT") now.environments[name] = JSON.parse(input);
    if (method === "POST") branches[name] = [...(branches[name] ?? []), JSON.parse(input)];
    save(now);
    if (policies) return json({ branch_policies: branches[name] ?? [] });
    const { reviewers, ...rest } = now.environments[name];
    return json({
      ...rest,
      protection_rules: [
        {
          type: "required_reviewers",
          reviewers: reviewers.map(({ id }) => ({ reviewer: { id: now.reviewer ?? id } })),
        },
      ],
    });
  }
  if (path.includes("/releases/tags/")) return json(release && !release.draft && release);
  if (path.includes("/git/ref/tags/")) return json(now.gitTag && { object: { sha: now.gitTag } });
  if (path.includes("/compare/")) return json({ status: now.compare ?? "identical" });
  if (path.includes("/actions/workflows/ci.yml/runs"))
    return json({ workflow_runs: now.runs ?? [] });
  const asset = path.match(/\/releases\/assets\/(\d+)$/)?.[1];
  if (asset) {
    writeSync(stdio[1], readFileSync(file(`asset-${asset}`)));
    return ok();
  }
  if (!release || !path.endsWith(`/releases/${release.id}`)) return notFound();
  if (method === "PATCH") {
    if (!now.publishFails) release.draft = false;
    save(now);
    if (now.publishFails || now.answerLost) return no("gh: Server Error (HTTP 502)");
  }
  return json(release);
}

const commands = {
  gh,
  git,
  pnpm,
  security,
  xcrun,
  node: () => ok(),
  bash: () => ok(),
  plutil: () => ok("14.0\n"),
  codesign: (args) => (args.includes("--entitlements") ? ok(ENTITLEMENTS) : ok("", SIGNED)),
  spctl: (args) =>
    world().gatekeeperRefuses
      ? no(`${args.at(-1)}: rejected`)
      : ok("", `${args.at(-1)}: accepted\nsource=Notarized Developer ID`),
  tar: (args) => {
    const app = args[1].replace(/\.tar\.gz$/, "");
    cpSync(app, join(args[3], "Kleio.app"), { recursive: true });
    return ok();
  },
  hdiutil: (args) => {
    if (args[0] !== "attach") return ok();
    const mount = args[args.indexOf("-mountpoint") + 1];
    cpSync(join(args.at(-1), "../../macos/Kleio.app"), join(mount, "Kleio.app"), {
      recursive: true,
    });
    if (!world().plainDmg) writeFileSync(join(mount, ".DS_Store"), "");
    return ok();
  },
  "kleio-release-setup": (args, { input }) =>
    world().exportFails
      ? no("User canceled the operation.")
      : ok(Buffer.from(`certificate ${args[0]} ${input}`)),
};

function answer(cmd, args = [], options = {}) {
  const env = options.env ?? process.env;
  const secrets = Object.keys(env).filter((name) =>
    /^(GH_TOKEN|KLEIO_(NOTARY|MAC|UPDATER_KEY_PASSWORD|UPDATER_PRIVATE).*|APPLE_PASSWORD|TAURI_SIGNING.*)$/.test(
      name,
    ),
  );
  appendFileSync(file("calls.jsonl"), `${JSON.stringify({ cmd: basename(cmd), args, secrets })}\n`);
  const known = commands[basename(cmd)];
  return known ? known(args, options) : no(`no stand-in for ${cmd}`);
}

childProcess.spawnSync = (cmd, args, options) => {
  // As Node does it, so an encoding it would refuse fails here too.
  if (typeof options?.input === "string") Buffer.from(options.input, options.encoding);
  return answer(cmd, args, options);
};
childProcess.execFileSync = (cmd, args, options) => {
  const result = answer(cmd, args, options);
  if (result.status !== 0) throw new Error(`Command failed: ${cmd}\n${result.stderr}`);
  return result.stdout;
};
syncBuiltinESMExports();
