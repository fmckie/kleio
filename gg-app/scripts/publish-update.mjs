// Publish a Kleio update for the Mac. Installed copies check for one at launch
// and every hour (src/update.ts); when this one appears, the banner along the
// bottom of the app says "Kleio just got an update!", and a click downloads it,
// installs it and restarts Kleio.
//
//   pnpm --filter gg-app bump patch              # every version field, Mac + iPhone
//   git commit + push
//   pnpm --filter gg-app run publish:update      # build, sign, verify, publish
//
// It builds the signed Mac app for the version in package.json with its update
// bundle (Kleio.app.tar.gz + .sig, signed with the updater key) and a .dmg for
// fresh downloads. Tauri notarizes and staples the app before it packs the
// update bundle and the DMG from it; this script then notarizes and staples the
// DMG. It checks that the update's signature verifies against the public key
// the app trusts (plugins.updater.pubkey in src-tauri/tauri.conf.json), that
// Gatekeeper accepts the app, the update bundle's app and the DMG as notarized
// (macos-release-checks.mjs), writes latest.json and publishes the four as the
// GitHub release kleio-v<version> on the repo the updater polls.
//
// The updater key is ~/.tauri/kleio-updater.key (or $KLEIO_UPDATER_KEY), its
// password in the login keychain under the service "kleio-updater" (or
// $KLEIO_UPDATER_KEY_PASSWORD). Keep a backup of both: without them no update
// can be signed, and every installed copy would have to be reinstalled by hand.
//
// Notarization uses an Apple ID of team 35MTH2SNXQ and an app-specific password,
// in the login keychain under the service "kleio-notary" (account: the Apple ID,
// secret: the password), and the team ID under "kleio-notary-team"
// (DISTRIBUTION.md has the commands).
//
// The iPhone can't update itself like this (an iOS app only updates through the
// App Store or TestFlight); it is installed from Xcode as before.
//
// --draft: everything a release does, but stop once the four files are on a draft
// release nobody else can see, and write their SHA-256 to bundle/draft.json.
// mac-release.mjs publishes that draft without rebuilding it. The GitHub workflow
// (.github/workflows/mac-release.yml) releases this way; there the notary
// credentials come from $KLEIO_NOTARY_APPLE_ID, _PASSWORD and _TEAM_ID.
// --dry-run: build, notarize, verify and write latest.json, but publish nothing.
// --dry-run --skip-notarize: build and sign without the notary credentials. It
// skips notarization and the Gatekeeper checks, and the build can't be published.
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { checkBuildPaths, portableRustEnv } from "./macos-portability.mjs";
import { missingArt, parseSpctl, tool, verifyNested } from "./macos-release-checks.mjs";
import { sha256, updaterRepo } from "./mac-release.mjs";

const appRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(appRoot, "..");
const args = process.argv.slice(2).filter((arg) => arg !== "--");
const dryRun = args.includes("--dry-run");
const draftOnly = args.includes("--draft");
const skipNotarize = args.includes("--skip-notarize");

// Kept out of everything this script prints: the app-specific password and, on
// GitHub, where the log is public, the Apple ID.
const hidden = [];
const redact = (text) =>
  hidden.reduce((shown, secret) => shown.split(secret).join("****"), String(text));
function fail(message) {
  console.error(`publish-update: ${redact(message)}`);
  process.exit(1);
}
// fail() exits at once, skipping finally blocks: temp folders and the mounted
// DMG are cleaned up on exit instead.
const cleanups = new Set();
process.on("exit", () => {
  for (const cleanup of cleanups) cleanup();
});
function withCleanup(cleanup, body) {
  cleanups.add(cleanup);
  try {
    body();
  } finally {
    cleanups.delete(cleanup);
    cleanup();
  }
}
// A mistyped --draft would otherwise publish.
const unknown = args.filter((arg) => !["--dry-run", "--draft", "--skip-notarize"].includes(arg));
if (unknown.length) fail(`unknown option ${unknown.join(" ")}`);
if (draftOnly && dryRun) fail("--draft uploads a draft and --dry-run uploads nothing: pick one");
if (skipNotarize && !dryRun)
  fail("--skip-notarize is only for --dry-run: a published build must be notarized");
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });
const output = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();

// Secrets that arrive as environment variables come out of it at once, so the
// builds below, and every package script they run, never see them.
const takeEnv = (name) => {
  const value = process.env[name];
  delete process.env[name];
  return value;
};
const githubToken = takeEnv("GH_TOKEN");
const ghEnv = () => ({ ...process.env, ...(githubToken && { GH_TOKEN: githubToken }) });
const updaterPassword = takeEnv("KLEIO_UPDATER_KEY_PASSWORD");
const givenNotary = {
  KLEIO_NOTARY_APPLE_ID: takeEnv("KLEIO_NOTARY_APPLE_ID"),
  KLEIO_NOTARY_PASSWORD: takeEnv("KLEIO_NOTARY_PASSWORD"),
  KLEIO_NOTARY_TEAM_ID: takeEnv("KLEIO_NOTARY_TEAM_ID"),
};

if (process.platform !== "darwin") fail("run this on the Mac");
const platformKey = { arm64: "darwin-aarch64", x64: "darwin-x86_64" }[process.arch];
if (!platformKey) fail(`no updater platform for this Mac's ${process.arch} processor`);

const version = JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8")).version;
const conf = JSON.parse(readFileSync(join(appRoot, "src-tauri", "tauri.conf.json"), "utf8"));
let slug;
try {
  slug = updaterRepo(conf);
} catch (error) {
  fail(error.message);
}
const tag = `kleio-v${version}`;

// Every version field must agree, or the Mac and the iPhone drift apart again.
run("pnpm", ["exec", "vitest", "run", "scripts/version-alignment.test.mjs"], { cwd: appRoot });

// Git doesn't carry these, so a fresh clone or worktree has none of them.
const noArt = missingArt(appRoot);
if (noArt.length > 0)
  fail(`${noArt.length} of the gods' pictures aren't in this checkout (first: ${noArt[0]})`);

const head = output("git", ["rev-parse", "HEAD"], { cwd: repoRoot });
if (!dryRun) {
  if (output("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: repoRoot }))
    fail("commit your changes first: the release must be built from a pushed commit");
  run("git", ["fetch", "--quiet", "origin"], { cwd: repoRoot });
  if (!output("git", ["branch", "-r", "--contains", head], { cwd: repoRoot }))
    fail("push this commit first: the release's tag points at it");
  if (draftOnly) {
    // mac-release.mjs only publishes a commit that is on main.
    const merged = tool("git", [
      "-C",
      repoRoot,
      "merge-base",
      "--is-ancestor",
      head,
      "origin/main",
    ]);
    if (merged.status !== 0) fail("--draft releases main: merge this commit first");
  }
  const existing = tool("gh", ["release", "view", tag, "-R", slug, "--json", "isDraft"], ghEnv());
  if (existing.status === 0 && JSON.parse(existing.stdout).isDraft)
    fail(
      `a draft of ${tag} already exists: publish it, or delete it and start again ` +
        `(gh release delete ${tag} -R ${slug})`,
    );
  if (existing.status === 0)
    fail(`${tag} is already published; bump the version first (pnpm --filter gg-app bump patch)`);
  if (!/release not found/i.test(existing.text))
    fail(`GitHub didn't say whether ${tag} exists:\n${existing.text}`);
}

const keyPath = process.env.KLEIO_UPDATER_KEY ?? join(homedir(), ".tauri", "kleio-updater.key");
if (!existsSync(keyPath)) fail(`no updater key at ${keyPath}`);
let password = updaterPassword;
if (password === undefined) {
  try {
    password = output("security", ["find-generic-password", "-s", "kleio-updater", "-w"]);
  } catch {
    fail('no updater key password: none in the keychain under "kleio-updater"');
  }
}
let identity = process.env.APPLE_SIGNING_IDENTITY;
if (!identity) {
  const identities = output("security", ["find-identity", "-v", "-p", "codesigning"]);
  identity = identities.match(/"(Developer ID Application: [^"]+)"/)?.[1];
  if (!identity) fail("no Developer ID Application signing identity in the keychain");
}
const teamId = identity.match(/\(([A-Z0-9]{10})\)\s*$/)?.[1];
if (!teamId) fail(`no team ID at the end of the signing identity "${identity}"`);

// Check the notary credentials now, so a bad password fails in seconds rather
// than after the build. notaryArgs holds the password: never print or log it.
let notaryArgs = null;
let notaryEnv = {};
if (!skipNotarize) {
  const missing =
    'no notarization credentials: store them with security add-generic-password -s kleio-notary -a "<Apple ID>" -w ' +
    "and security add-generic-password -s kleio-notary-team -a team -w <team ID> (see DISTRIBUTION.md)";
  let appleId = givenNotary.KLEIO_NOTARY_APPLE_ID;
  let notaryPassword = givenNotary.KLEIO_NOTARY_PASSWORD;
  let notaryTeam = givenNotary.KLEIO_NOTARY_TEAM_ID;
  if (Object.values(givenNotary).some((value) => value !== undefined)) {
    const empty = Object.keys(givenNotary).filter((name) => !givenNotary[name]);
    if (empty.length) fail(`no notarization credentials: ${empty.join(", ")} not set`);
    hidden.push(appleId);
  } else {
    try {
      const item = output("security", ["find-generic-password", "-s", "kleio-notary"]);
      appleId = item.match(/"acct"<blob>="([^"]+)"/)?.[1];
      notaryPassword = output("security", ["find-generic-password", "-s", "kleio-notary", "-w"]);
      notaryTeam = output("security", ["find-generic-password", "-s", "kleio-notary-team", "-w"]);
    } catch {
      fail(missing);
    }
  }
  if (!appleId || !notaryPassword || !notaryTeam) fail(missing);
  hidden.push(notaryPassword);
  if (notaryTeam !== teamId)
    fail(`the notarization team ${notaryTeam} is not the signing identity's team ${teamId}`);
  notaryArgs = ["--apple-id", appleId, "--password", notaryPassword, "--team-id", notaryTeam];
  notaryEnv = { APPLE_ID: appleId, APPLE_PASSWORD: notaryPassword, APPLE_TEAM_ID: notaryTeam };
  const history = tool("xcrun", [
    "notarytool",
    "history",
    ...notaryArgs,
    "--output-format",
    "json",
  ]);
  if (history.status !== 0)
    fail(`Apple refused the notarization credentials for ${appleId}:\n${history.text}`);
  console.error(redact(`publish-update: notarizing as ${appleId} (team ${notaryTeam})`));
}

// The sidecar the app ships: @kleio/coder and what it builds on, bundled with the
// Node runtime, smoke-tested, then signed so the app's signature holds. Then the
// host "On this Mac" installs (stage-host.mjs: kleio-host, its capture helper and
// kleio-link-host), signed with them.
run("pnpm", ["--filter", "@kleio/coder...", "build"], { cwd: repoRoot });
run("pnpm", ["stage:node"], { cwd: appRoot });
run("pnpm", ["bundle:sidecar"], { cwd: appRoot });
run("node", [join(appRoot, "scripts", "smoke-sidecar.mjs")]);
run("pnpm", ["stage:host"], { cwd: appRoot });
checkBuildPaths(join(appRoot, "src-tauri", "host"));
const upstreamBinaries = checkBuildPaths(join(appRoot, "src-tauri", "sidecar"));
run("bash", [
  join(appRoot, "scripts", "sign-nested-macos.sh"),
  identity,
  join(appRoot, "src-tauri", "binaries"),
  join(appRoot, "src-tauri", "sidecar"),
  join(appRoot, "src-tauri", "host"),
]);
// tauri.conf.json has bundle.createUpdaterArtifacts on: with the key in the
// environment, the build also writes the signed update bundle. With APPLE_ID,
// APPLE_PASSWORD and APPLE_TEAM_ID set, Tauri notarizes and staples the app
// before it makes the DMG and the update bundle from it. Inherited Apple
// variables are dropped so only this keychain's identity and credentials apply.
const buildEnv = portableRustEnv();
for (const name of Object.keys(buildEnv))
  if (/^APPLE_(ID|PASSWORD|TEAM_ID|CERTIFICATE.*|API_.*)$/.test(name)) delete buildEnv[name];
const buildStart = Date.now();
const bundleRoot = join(appRoot, "src-tauri", "target", "release", "bundle");
const draftPath = join(bundleRoot, "draft.json");
rmSync(draftPath, { force: true });
try {
  const config = JSON.stringify({ bundle: { macOS: { minimumSystemVersion: "14.0" } } });
  run("pnpm", ["exec", "tauri", "build", "--bundles", "app,dmg", "--config", config], {
    cwd: appRoot,
    env: {
      ...buildEnv,
      ...notaryEnv,
      // With CI set, Tauri leaves out the DMG's background and icon layout.
      TAURI_BUNDLER_DMG_IGNORE_CI: "true",
      APPLE_SIGNING_IDENTITY: identity,
      TAURI_SIGNING_PRIVATE_KEY: readFileSync(keyPath, "utf8"),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
    },
  });
} catch {
  fail("tauri build failed (its output is above)");
}

const bundleDir = join(bundleRoot, "macos");
const appPath = join(bundleDir, `${conf.productName}.app`);
const tarPath = `${appPath}.tar.gz`;
const sigPath = `${tarPath}.sig`;
const latestPath = join(bundleDir, "latest.json");
const dmgArch = { arm64: "aarch64", x64: "x64" }[process.arch];
const dmgPath = join(bundleRoot, "dmg", `${conf.productName}_${version}_${dmgArch}.dmg`);
for (const path of [appPath, tarPath, sigPath, dmgPath])
  if (!existsSync(path)) fail(`the build left no ${basename(path)}`);
for (const path of [tarPath, sigPath, dmgPath])
  if (statSync(path).mtimeMs < buildStart - 1000)
    fail(`${basename(path)} is left from an earlier build`);

// Tauri only code-signs the DMG, so it is notarized and stapled here.
if (notaryArgs) {
  console.error(`publish-update: notarizing ${basename(dmgPath)} (this takes a few minutes)`);
  const submit = tool("xcrun", [
    "notarytool",
    "submit",
    dmgPath,
    ...notaryArgs,
    "--wait",
    "--output-format",
    "json",
  ]);
  let answer = {};
  try {
    answer = JSON.parse(submit.stdout);
  } catch {}
  if (submit.status !== 0 || answer.status !== "Accepted") {
    const log = answer.id
      ? tool("xcrun", ["notarytool", "log", answer.id, ...notaryArgs]).text
      : "";
    fail(
      `Apple did not notarize ${basename(dmgPath)} (${answer.status ?? "no answer"}, submission ${answer.id ?? "none"}):\n` +
        `${submit.text}\n${log}`,
    );
  }
  console.error(`publish-update: Apple accepted ${basename(dmgPath)} (submission ${answer.id})`);
  const staple = tool("xcrun", ["stapler", "staple", dmgPath]);
  if (staple.status !== 0) fail(`stapling ${basename(dmgPath)} failed:\n${staple.text}`);
}

// Gatekeeper's view of what people will download. Every check prints its
// output; any failure stops here, before anything is uploaded.
const notarized = notaryArgs !== null;
const indent = (text) => (text ? `${text.replace(/^/gm, "    ")}\n` : "");
function check(label, cmd, args, accept = (result) => result.status === 0) {
  const result = tool(cmd, args);
  const ok = accept(result);
  console.error(
    `publish-update: ${ok ? "ok" : "FAILED"}  ${label}\n${indent(redact(result.text))}`,
  );
  if (!ok) fail(`check failed: ${label}`);
}
function skipped(label) {
  console.error(`publish-update: skipped  ${label} (--skip-notarize)`);
}
const isNotarized = (result) => result.status === 0 && parseSpctl(result.text).notarized;
function checkStapledApp(where, path) {
  if (!notarized) return skipped(`stapler validate and spctl on ${where}`);
  check(`stapler validate ${where}`, "xcrun", ["stapler", "validate", path]);
  check(`spctl -t exec ${where}`, "spctl", ["-a", "-vv", "-t", "exec", path], isNotarized);
}

// 1-4: the built app.
const plist = join(appPath, "Contents", "Info.plist");
if (output("plutil", ["-extract", "LSMinimumSystemVersion", "raw", plist]) !== "14.0")
  fail("Kleio requires macOS 14 or later");
checkBuildPaths(appPath, process.env, {
  modules: "Contents/Resources/sidecar/node_modules",
  signed: upstreamBinaries,
});
check("codesign --verify Kleio.app", "codesign", [
  "--verify",
  "--deep",
  "--strict",
  "--verbose=2",
  appPath,
]);
const nested = verifyNested(appPath, teamId);
if (nested.failures.length)
  fail(
    `signatures inside Kleio.app that Apple won't notarize:\n${indent(nested.failures.join("\n"))}`,
  );
console.error(
  `publish-update: ok  ${nested.checked} Mach-O files in Kleio.app: hardened runtime, timestamp, team ${teamId}; ` +
    "ggnode and gg-app carry the Node entitlements",
);
checkStapledApp("Kleio.app", appPath);

// 5: the app inside the update bundle, which is what the updater installs.
const unpacked = mkdtempSync(join(tmpdir(), "kleio-update-"));
withCleanup(
  () => rmSync(unpacked, { recursive: true, force: true }),
  () => {
    run("tar", ["-xzf", tarPath, "-C", unpacked]);
    const updateApp = join(unpacked, `${conf.productName}.app`);
    check("codesign --verify the update's Kleio.app", "codesign", [
      "--verify",
      "--deep",
      "--strict",
      "--verbose=2",
      updateApp,
    ]);
    checkStapledApp("the update's Kleio.app", updateApp);
  },
);

// Check the update the way the installed app will (minisign over Ed25519), so
// a wrong key fails here rather than in everyone's banner.
const minisign = (b64) => Buffer.from(b64.trim(), "base64").toString("utf8").split("\n");
const pubLines = minisign(conf.plugins.updater.pubkey);
const sigText = readFileSync(sigPath, "utf8").trim();
const sigLines = minisign(sigText);
const pub = Buffer.from(pubLines[1] ?? "", "base64"); // "Ed", key id (8), key (32)
const sig = Buffer.from(sigLines[1] ?? "", "base64"); // "Ed"/"ED", key id (8), signature (64)
if (pub.length !== 42 || sig.length !== 74)
  fail("the update's signature or public key is malformed");
if (!sig.subarray(2, 10).equals(pub.subarray(2, 10)))
  fail("the update is signed with a different key than the one tauri.conf.json trusts");
const publicKey = createPublicKey({
  key: { kty: "OKP", crv: "Ed25519", x: pub.subarray(10).toString("base64url") },
  format: "jwk",
});
const data = readFileSync(tarPath);
const prehashed = sig.subarray(0, 2).toString("latin1") === "ED";
const signed = prehashed ? createHash("blake2b512").update(data).digest() : data;
const signature = sig.subarray(10);
const trusted = (sigLines[2] ?? "").replace(/^trusted comment: /, "");
const globalSignature = Buffer.from(sigLines[3] ?? "", "base64");
if (
  !verify(null, signed, publicKey, signature) ||
  !verify(null, Buffer.concat([signature, Buffer.from(trusted)]), publicKey, globalSignature)
)
  fail("the update's signature does not verify against the key tauri.conf.json trusts");
console.error(
  "publish-update: ok  the update's minisign signature verifies against tauri.conf.json's key",
);

// 6-8: the DMG, and the app inside it, which is what a fresh download installs.
check(`codesign --verify ${basename(dmgPath)}`, "codesign", [
  "--verify",
  "--strict",
  "--verbose=2",
  dmgPath,
]);
if (notarized) {
  check(`stapler validate ${basename(dmgPath)}`, "xcrun", ["stapler", "validate", dmgPath]);
  check(
    `spctl -t open ${basename(dmgPath)}`,
    "spctl",
    ["-a", "-vv", "-t", "open", "--context", "context:primary-signature", dmgPath],
    isNotarized,
  );
} else skipped(`stapler validate and spctl on ${basename(dmgPath)}`);
const mountPoint = mkdtempSync(join(tmpdir(), "kleio-dmg-"));
let mounted = false;
const unmount = () => {
  if (mounted) tool("hdiutil", ["detach", mountPoint]);
  mounted = false;
  rmSync(mountPoint, { recursive: true, force: true });
};
withCleanup(unmount, () => {
  run("hdiutil", [
    "attach",
    "-readonly",
    "-nobrowse",
    "-noautoopen",
    "-mountpoint",
    mountPoint,
    dmgPath,
  ]);
  mounted = true;
  if (!existsSync(join(mountPoint, ".DS_Store")))
    fail("the DMG has no window layout: its background and icon positions are missing");
  const dmgApp = join(mountPoint, `${conf.productName}.app`);
  check("codesign --verify the DMG's Kleio.app", "codesign", [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    dmgApp,
  ]);
  checkStapledApp("the DMG's Kleio.app", dmgApp);
});

const latest = {
  version,
  notes: `Kleio ${version}`,
  pub_date: new Date().toISOString(),
  platforms: {
    [platformKey]: {
      signature: sigText,
      url: `https://github.com/${slug}/releases/download/${tag}/${basename(tarPath)}`,
    },
  },
};
writeFileSync(latestPath, `${JSON.stringify(latest, null, 2)}\n`);

if (dryRun) {
  const files = `  ${appPath}\n  ${tarPath}\n  ${dmgPath}\n  ${latestPath}`;
  console.error(
    notarized
      ? `publish-update: dry run done. Kleio ${version} built, signed, notarized and verified; nothing published.\n${files}`
      : `publish-update: dry run done. Kleio ${version} built and signed; nothing published.\n${files}\n` +
          "publish-update: NOT notarized: this build cannot be published.",
  );
  process.exit(0);
}

// A draft first, so the release is only visible once all four files are up.
const files = [tarPath, sigPath, latestPath, dmgPath];
const created = tool(
  "gh",
  [
    "release",
    "create",
    tag,
    "-R",
    slug,
    "--draft",
    "--target",
    head,
    "--title",
    `Kleio ${version}`,
    "--notes",
    `Kleio ${version} for Apple silicon Macs running macOS 14 or later. ` +
      "Download the .dmg, open it and drag Kleio to Applications. Open it there while online. " +
      "Choose Get started on this Mac. After Kleio reopens, sign in with a supported AI account. " +
      "Optional: to work from a different Mac, leave the first Mac awake and connected, " +
      "then choose Connect to another Mac on the second one. " +
      "Update the host before pairing. Standard devices can only check status and disconnect. " +
      "For chat and Code, grant admin only to your own devices. They can run shell commands " +
      "and publish with the host’s GitHub account. Never reset an existing host to retry setup.",
    ...files,
  ],
  ghEnv(),
);
if (created.status !== 0) fail(`GitHub did not take the draft of ${tag}:\n${created.text}`);

if (draftOnly) {
  const view = tool(
    "gh",
    ["release", "view", tag, "-R", slug, "--json", "databaseId,isDraft,assets"],
    ghEnv(),
  );
  if (view.status !== 0) fail(`GitHub did not show the draft of ${tag}:\n${view.text}`);
  const draft = JSON.parse(view.stdout);
  const record = {
    tag,
    commit: head,
    release: draft.databaseId,
    files: Object.fromEntries(files.map((path) => [basename(path), sha256(readFileSync(path))])),
  };
  for (const [name, digest] of Object.entries(record.files)) {
    const uploaded = draft.assets.find((asset) => asset.name === name);
    // GitHub may still be working out the digest; publishing hashes the file itself.
    if (!uploaded || (uploaded.digest && uploaded.digest !== `sha256:${digest}`))
      fail(`${name} did not reach the draft intact`);
  }
  if (!draft.isDraft) fail(`${tag} is not a draft`);
  writeFileSync(draftPath, `${JSON.stringify(record)}\n`);
  console.error(
    `publish-update: draft of ${tag} ready; nothing is published. Publish these exact files with\n` +
      `  node gg-app/scripts/mac-release.mjs publish ${relative(repoRoot, draftPath)}\n` +
      Object.entries(record.files)
        .map(([name, digest]) => `  ${digest}  ${name}`)
        .join("\n"),
  );
  process.exit(0);
}

run("gh", ["release", "edit", tag, "-R", slug, "--draft=false", "--latest"], { env: ghEnv() });
console.error(
  `publish-update: published ${tag}. Installed copies of Kleio show the update banner ` +
    "at their next launch, or within the hour.",
);
