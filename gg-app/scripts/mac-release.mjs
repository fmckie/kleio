// The parts of a Mac release that run on GitHub around publish-update.mjs
// (.github/workflows/mac-release.yml). Only Node built-ins, so nothing has to be
// installed in the job that can publish.
//
//   node gg-app/scripts/mac-release.mjs check [--dry-run]   stop early if this version is out
//   node gg-app/scripts/mac-release.mjs unlock              temporary keychain, GitHub's Macs only
//   node gg-app/scripts/mac-release.mjs lock                delete it again
//   node gg-app/scripts/mac-release.mjs publish <draft.json>
//
// `publish` takes the record `publish:update -- --draft` leaves. It builds and uploads
// nothing: it publishes those same files, or stops and leaves the draft as it was.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { tool } from "./macos-release-checks.mjs";

const appRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// The secrets live in the first environment; the second holds none and only asks for approval.
export const SIGNING_ENVIRONMENT = "mac-release";
export const PUBLISH_ENVIRONMENT = "mac-release-publish";
export const SECRETS = [
  "KLEIO_MAC_CERTIFICATE",
  "KLEIO_MAC_CERTIFICATE_PASSWORD",
  "KLEIO_UPDATER_PRIVATE_KEY",
  "KLEIO_UPDATER_KEY_PASSWORD",
  "KLEIO_NOTARY_APPLE_ID",
  "KLEIO_NOTARY_PASSWORD",
  "KLEIO_NOTARY_TEAM_ID",
];

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function updaterRepo(conf) {
  const endpoint = conf.plugins?.updater?.endpoints?.[0] ?? "";
  const repo = endpoint.match(
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/latest\/download\/latest\.json$/,
  )?.[1];
  if (!repo)
    throw new Error(`the updater endpoint is not a GitHub latest-release URL: ${endpoint}`);
  return repo;
}

export function readRelease(root = appRoot) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const conf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  return { version, tag: `kleio-v${version}`, repo: updaterRepo(conf), name: conf.productName };
}

export const releaseFiles = (name, version) => [
  `${name}_${version}_aarch64.dmg`,
  `${name}.app.tar.gz`,
  `${name}.app.tar.gz.sig`,
  "latest.json",
];

// A pull request's run doesn't count, even from a fork whose own branch is called main.
export function passedOnMain(runs, repo, commit) {
  return runs.find(
    (run) =>
      run.head_sha === commit &&
      run.head_branch === "main" &&
      run.head_repository?.full_name === repo &&
      ["push", "schedule", "workflow_dispatch"].includes(run.event) &&
      run.status === "completed" &&
      run.conclusion === "success",
  );
}

class Stop extends Error {}
const stop = (message) => {
  throw new Stop(message);
};
const onGitHub = process.env.GITHUB_ACTIONS === "true";
function say(level, message) {
  const line = onGitHub
    ? `::${level}::${message.replace(/%/g, "%25").replace(/\n/g, "%0A")}`
    : message;
  console.log(line);
}

// null means GitHub answered "not found"; anything else it refuses stops the release.
function api(path, args = []) {
  const result = tool("gh", ["api", path, ...args]);
  if (result.status === 0) return JSON.parse(result.stdout);
  if (/\(HTTP 404\)/.test(result.text)) return null;
  return stop(`GitHub did not answer ${path}:\n${result.text}`);
}

const ciRuns = (repo, commit) =>
  api(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${commit}&branch=main&per_page=100`)
    ?.workflow_runs ?? [];

function headCommit() {
  const head = tool("git", ["-C", appRoot, "rev-parse", "HEAD"]);
  if (head.status !== 0) stop(`git did not name this commit:\n${head.text}`);
  return head.stdout.trim();
}

function check(dryRun) {
  const { version, tag, repo } = readRelease();
  if (onGitHub && process.env.GITHUB_REF !== "refs/heads/main")
    stop(`releases run on main only, not ${process.env.GITHUB_REF}`);
  if (onGitHub && process.env.GITHUB_REPOSITORY !== repo)
    stop(`installed copies update from ${repo}, not ${process.env.GITHUB_REPOSITORY}`);
  // A read-only token can't see drafts: publish-update.mjs looks for one before it builds.
  const taken = api(`repos/${repo}/releases/tags/${tag}`)
    ? `${tag} is already published`
    : api(`repos/${repo}/git/ref/tags/${tag}`) && `the tag ${tag} already exists`;
  if (taken && !dryRun)
    stop(`${taken}: bump the version first (pnpm --filter gg-app bump patch) and merge that`);
  if (taken) say("notice", `${taken}. A dry run can still build it; a release would stop here.`);
  const commit = headCommit();
  if (!passedOnMain(ciRuns(repo, commit), repo, commit))
    say("warning", `CI has not passed on ${commit} yet. Publishing waits for that.`);
  console.log(`Kleio ${version} from ${commit}: ${dryRun ? "dry run" : "release"}`);
}

function signingFolder() {
  if (!onGitHub || process.env.RUNNER_ENVIRONMENT !== "github-hosted" || !process.env.RUNNER_TEMP)
    stop("only for GitHub's own Macs: this changes which keychains the Mac searches");
  const dir = join(process.env.RUNNER_TEMP, "kleio-release");
  return { dir, keychain: join(dir, "release.keychain-db") };
}

// The arguments hold passwords, so a failure names the step and never the command.
function security(step, args) {
  const result = tool("security", args);
  if (result.status !== 0) stop(`the temporary keychain failed at "${step}":\n${result.text}`);
  return result.stdout;
}

function unlock() {
  const { dir, keychain } = signingFolder();
  const [certificate, certificatePassword, updaterKey] = SECRETS.slice(0, 3).map(
    (name) => process.env[name] || stop(`the secret ${name} is missing`),
  );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const password = randomBytes(24).toString("hex");
  security("create", ["create-keychain", "-p", password, keychain]);
  security("set its timeout", ["set-keychain-settings", "-lut", "21600", keychain]);
  security("unlock", ["unlock-keychain", "-p", password, keychain]);
  const p12 = join(dir, "certificate.p12");
  try {
    writeFileSync(p12, Buffer.from(certificate, "base64"), { mode: 0o600 });
    security("import the certificate", [
      "import",
      p12,
      "-k",
      keychain,
      "-f",
      "pkcs12",
      "-P",
      certificatePassword,
      "-T",
      "/usr/bin/codesign",
    ]);
  } finally {
    rmSync(p12, { force: true });
  }
  // Without this, codesign waits for someone to click Allow.
  security("allow codesign", [
    "set-key-partition-list",
    "-S",
    "apple-tool:,apple:",
    "-s",
    "-k",
    password,
    keychain,
  ]);
  const searched = [
    ...security("read the search list", ["list-keychains", "-d", "user"]).matchAll(/"([^"]+)"/g),
  ].map((match) => match[1]);
  security("search it", ["list-keychains", "-d", "user", "-s", keychain, ...searched]);
  const found = security("find the identity", [
    "find-identity",
    "-v",
    "-p",
    "codesigning",
    keychain,
  ]);
  if (found.match(/"Developer ID Application: /g)?.length !== 1)
    stop(
      "the certificate secret does not hold exactly one valid Developer ID Application identity",
    );
  const keyPath = join(dir, "updater.key");
  writeFileSync(keyPath, updaterKey, { mode: 0o600 });
  appendFileSync(process.env.GITHUB_ENV, `KLEIO_UPDATER_KEY=${keyPath}\n`);
  console.log("The temporary keychain is ready.");
}

function lock() {
  const { dir, keychain } = signingFolder();
  const removed = existsSync(keychain) ? tool("security", ["delete-keychain", keychain]) : null;
  rmSync(dir, { recursive: true, force: true });
  if (removed && removed.status !== 0)
    stop(`security did not delete the keychain:\n${removed.text}`);
  console.log("The temporary keychain and keys are gone.");
}

function hashAsset(repo, asset, dir) {
  const path = join(dir, String(asset.id));
  const file = openSync(path, "w");
  try {
    const got = spawnSync(
      "gh",
      [
        "api",
        `repos/${repo}/releases/assets/${asset.id}`,
        "-H",
        "Accept: application/octet-stream",
      ],
      { stdio: ["ignore", file, "pipe"], encoding: "utf8" },
    );
    if (got.status !== 0) stop(`${asset.name} did not download:\n${got.stderr ?? got.error}`);
  } finally {
    closeSync(file);
  }
  const digest = sha256(readFileSync(path));
  rmSync(path);
  return digest;
}

function checkDraft(repo, record, expected) {
  const draft = api(`repos/${repo}/releases/${record.release}`);
  if (!draft) stop("the draft is gone");
  if (!draft.draft) stop(`${record.tag} is already published`);
  if (draft.tag_name !== record.tag || draft.target_commitish !== record.commit)
    stop(`the draft now points at ${draft.tag_name} on ${draft.target_commitish}`);
  const names = draft.assets.map((asset) => asset.name).sort();
  if (names.join("\n") !== [...expected].sort().join("\n"))
    stop(`the draft holds ${names.join(", ") || "nothing"}, not the four files that were built`);
  const dir = mkdtempSync(join(tmpdir(), "kleio-draft-"));
  try {
    for (const asset of draft.assets) {
      if (asset.state !== "uploaded" || hashAsset(repo, asset, dir) !== record.files[asset.name])
        stop(`${asset.name} is not the file that was built`);
      console.log(`ok  ${record.files[asset.name]}  ${asset.name}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function publish(recordPath) {
  const { version, tag, repo, name } = readRelease();
  const record = JSON.parse(readFileSync(recordPath, "utf8"));
  const expected = releaseFiles(name, version);
  if (
    !Number.isInteger(record.release) ||
    Object.keys(record.files ?? {}).length !== expected.length ||
    expected.some((file) => !/^[0-9a-f]{64}$/.test(record.files[file] ?? ""))
  )
    stop(`${basename(recordPath)} is not a record of the four files`);
  const commit = headCommit();
  if (record.tag !== tag || record.commit !== commit)
    stop(`the draft is ${record.tag} from ${record.commit}, but this is ${tag} at ${commit}`);

  const main = api(`repos/${repo}/compare/${commit}...main`)?.status;
  if (main !== "ahead" && main !== "identical") stop(`${commit} is not on main`);
  const run = passedOnMain(ciRuns(repo, commit), repo, commit);
  if (!run)
    stop(
      `CI has not passed on main at ${commit}. Re-run its failed jobs ` +
        `(https://github.com/${repo}/actions/workflows/ci.yml?query=branch%3Amain), then re-run this one`,
    );
  console.log(`ok  CI passed on ${commit}: ${run.html_url}`);
  // A tag that already exists would win over the draft's commit.
  if (api(`repos/${repo}/git/ref/tags/${tag}`)) stop(`the tag ${tag} already exists`);
  checkDraft(repo, record, expected);

  const path = `repos/${repo}/releases/${record.release}`;
  const answer = tool("gh", [
    "api",
    "-X",
    "PATCH",
    path,
    "-F",
    "draft=false",
    "-f",
    "make_latest=true",
  ]);
  // Ask again rather than trust a lost answer: the release may be out.
  const after = answer.status === 0 ? JSON.parse(answer.stdout) : api(path);
  if (after?.draft !== false) stop(`GitHub did not publish it:\n${answer.text}`);
  console.log(`Published ${tag}: ${after.html_url}`);
}

function main([command, ...rest]) {
  if (command === "check" && rest.every((arg) => arg === "--dry-run"))
    return check(rest.length > 0);
  if (command === "unlock" && !rest.length) return unlock();
  if (command === "lock" && !rest.length) return lock();
  if (command === "publish" && rest.length === 1) return publish(rest[0]);
  return stop("use check [--dry-run], unlock, lock or publish <draft.json>");
}

// Through realpath: reached by a symlink, this would otherwise do nothing and exit 0.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    say("error", `mac-release: ${error.message}`);
    process.exit(1);
  }
}
