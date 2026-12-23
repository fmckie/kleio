// One-time setup for Mac releases on GitHub (.github/workflows/mac-release.yml).
// Run it yourself, on the Mac that releases Kleio today:
//
//   node gg-app/scripts/setup-mac-release.mjs
//
// It creates two GitHub environments that only main can use and only you can approve,
// then sends seven secrets from this Mac to the first one. GitHub encrypts them and
// never shows them again. Nothing secret is printed, or written to a file, on the way.
// Run it again to replace them, for example after renewing the certificate.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

import { PUBLISH_ENVIRONMENT, readRelease, SECRETS, SIGNING_ENVIRONMENT } from "./mac-release.mjs";

function stop(message) {
  console.error(`\nStopped: ${message}`);
  process.exit(1);
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", ...options });
  return { ok: result.status === 0, out: result.stdout ?? "", err: result.stderr ?? "" };
}

function api(what, args, body) {
  const input = body && JSON.stringify(body);
  const result = run("gh", ["api", ...args, ...(input ? ["--input", "-"] : [])], { input });
  if (!result.ok) stop(`GitHub refused to ${what}:\n${result.err}`);
  return JSON.parse(result.out);
}

const keychainItem = (service, what) => {
  const item = run("security", ["find-generic-password", "-s", service, "-w"]);
  const value = item.out.replace(/\n$/, "");
  return item.ok && value ? value : stop(`no ${what} in the keychain under "${service}"`);
};

// `security export` can only export every identity at once, so this takes the one by its
// fingerprint. The certificate goes from the keychain to this script through a pipe.
const EXPORT_IDENTITY = `
import CryptoKit
import Foundation
import Security

func stop(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\\n").utf8))
  exit(1)
}

let wanted = CommandLine.arguments[1].lowercased()
guard let password = readLine() else { stop("no password") }
let query: [CFString: Any] = [
  kSecClass: kSecClassIdentity, kSecMatchLimit: kSecMatchLimitAll, kSecReturnRef: true,
]
var found: CFTypeRef?
let status = SecItemCopyMatching(query as CFDictionary, &found)
guard status == errSecSuccess, let identities = found as? [SecIdentity] else {
  stop("could not read the keychain (\\(status))")
}
let match = identities.first { identity in
  var certificate: SecCertificate?
  guard SecIdentityCopyCertificate(identity, &certificate) == errSecSuccess, let certificate
  else { return false }
  let digest = Insecure.SHA1.hash(data: SecCertificateCopyData(certificate) as Data)
  return digest.map { String(format: "%02x", $0) }.joined() == wanted
}
guard let match else { stop("the certificate is not in the keychain") }
var parameters = SecItemImportExportKeyParameters()
parameters.version = UInt32(SEC_KEY_IMPORT_EXPORT_PARAMS_VERSION)
parameters.passphrase = Unmanaged.passRetained(password as CFString)
var exported: CFData?
let result = SecItemExport(match, .formatPKCS12, [], &parameters, &exported)
guard result == errSecSuccess, let exported else {
  stop(SecCopyErrorMessageString(result, nil) as String? ?? "error \\(result)")
}
FileHandle.standardOutput.write(exported as Data)
`;

function exportCertificate(fingerprint, password) {
  const dir = mkdtempSync(join(tmpdir(), "kleio-setup-"));
  // Not a finally block: stop() exits at once and would skip it.
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, "kleio-release-setup");
  writeFileSync(`${program}.swift`, EXPORT_IDENTITY);
  const built = run("xcrun", ["--sdk", "macosx", "swiftc", `${program}.swift`, "-o", program]);
  if (!built.ok) stop(`the certificate exporter did not build:\n${built.err}`);
  const exported = run(program, [fingerprint], {
    input: Buffer.from(`${password}\n`),
    encoding: "buffer",
  });
  if (!exported.ok || !exported.out.length)
    stop(`the certificate was not exported, and nothing was sent: ${String(exported.err).trim()}`);
  return exported.out.toString("base64");
}

function protect(repo, name, reviewer) {
  const path = `repos/${repo}/environments/${name}`;
  api(`create the environment ${name}`, ["-X", "PUT", path], {
    wait_timer: 0,
    prevent_self_review: false,
    can_admins_bypass: false,
    reviewers: [{ type: "User", id: reviewer.id }],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  });
  const policies = `${path}/deployment-branch-policies`;
  const read = () =>
    api(`list the branches ${name} allows`, [policies]).branch_policies.map(
      (policy) => `${policy.type ?? "branch"} ${policy.name}`,
    );
  if (!read().length)
    api(`limit ${name} to main`, ["-X", "POST", policies], { name: "main", type: "branch" });

  // Read it back: no secret is sent to an environment that isn't locked down.
  const branches = read();
  if (branches.join() !== "branch main") stop(`${name} also allows ${branches.join(", ")}`);
  const environment = api(`read the environment ${name}`, [path]);
  const reviewers = (environment.protection_rules ?? [])
    .filter((rule) => rule.type === "required_reviewers")
    .flatMap((rule) => rule.reviewers.map((entry) => entry.reviewer.id));
  if (reviewers.join() !== String(reviewer.id)) stop(`${name} does not need only your approval`);
  if (environment.can_admins_bypass !== false)
    console.log(
      `  ${name}: as an admin you can still skip its approval; its settings page can turn that off`,
    );
  console.log(`  ${name}: main only, approved by ${reviewer.login}`);
}

if (process.platform !== "darwin") stop("run this on the Mac that releases Kleio");
const { repo } = readRelease();
if (!run("gh", ["auth", "status"]).ok) stop("sign in to GitHub first: gh auth login");
const me = api("say who you are", ["user"]);
if (!api("show the repository", [`repos/${repo}`]).permissions?.admin)
  stop(`${me.login} is not an admin of ${repo}`);

const keyPath = process.env.KLEIO_UPDATER_KEY ?? join(homedir(), ".tauri", "kleio-updater.key");
if (!existsSync(keyPath)) stop(`no updater key at ${keyPath}`);
const updaterKey = readFileSync(keyPath, "utf8").trim();
const updaterPassword =
  process.env.KLEIO_UPDATER_KEY_PASSWORD ?? keychainItem("kleio-updater", "updater key password");
const appleId = run("security", ["find-generic-password", "-s", "kleio-notary"]).out.match(
  /"acct"<blob>="([^"]+)"/,
)?.[1];
if (!appleId) stop('no Apple ID in the keychain under "kleio-notary"');
const notaryPassword = keychainItem("kleio-notary", "notarization password");
const team = keychainItem("kleio-notary-team", "notarization team");
const identities = run("security", ["find-identity", "-v", "-p", "codesigning"]).out;
const [, fingerprint, identity] =
  identities.match(/([0-9A-F]{40}) "(Developer ID Application: [^"]+)"/) ??
  stop("no Developer ID Application certificate in the keychain");
if (!identity.endsWith(`(${team})`)) stop(`the certificate is not from the team ${team}`);

console.log("Asking Apple whether the notarization password still works…");
const history = run("xcrun", [
  "notarytool",
  "history",
  "--apple-id",
  appleId,
  "--password",
  notaryPassword,
  "--team-id",
  team,
]);
if (!history.ok) stop("Apple refused the notarization password. Nothing was sent.");

console.log(`
This will, on github.com/${repo}:
  1. create the environments ${SIGNING_ENVIRONMENT} and ${PUBLISH_ENVIRONMENT}, for main only,
     each needing approval from ${me.login}
  2. send ${SECRETS.length} secrets to ${SIGNING_ENVIRONMENT}

macOS will ask to let "kleio-release-setup" export your Developer ID key. That is this
script: type your Mac password and click Allow (not Always Allow). It may ask twice.
`);
const prompt = createInterface({ input: process.stdin, output: process.stdout });
const answer = await prompt.question("Continue? (y/N) ");
prompt.close();
if (!/^y(es)?$/i.test(answer.trim())) stop("nothing was sent");

const certificatePassword = randomBytes(24).toString("hex");
const certificate = exportCertificate(fingerprint, certificatePassword);

console.log("\nEnvironments:");
protect(repo, SIGNING_ENVIRONMENT, me);
protect(repo, PUBLISH_ENVIRONMENT, me);

const values = {
  KLEIO_MAC_CERTIFICATE: certificate,
  KLEIO_MAC_CERTIFICATE_PASSWORD: certificatePassword,
  KLEIO_UPDATER_PRIVATE_KEY: updaterKey,
  KLEIO_UPDATER_KEY_PASSWORD: updaterPassword,
  KLEIO_NOTARY_APPLE_ID: appleId,
  KLEIO_NOTARY_PASSWORD: notaryPassword,
  KLEIO_NOTARY_TEAM_ID: team,
};
console.log("Secrets:");
const target = ["--env", SIGNING_ENVIRONMENT, "-R", repo];
for (const name of SECRETS) {
  // On stdin, never as an argument other programs on this Mac could read.
  const sent = run("gh", ["secret", "set", name, ...target], { input: values[name] });
  if (!sent.ok) stop(`GitHub did not take ${name}: run this again to send them all\n${sent.err}`);
  console.log(`  sent ${name}`);
}
const listed = run("gh", ["secret", "list", ...target, "--json", "name"]);
const stored = listed.ok ? JSON.parse(listed.out).map((secret) => secret.name) : [];
const absent = SECRETS.filter((name) => !stored.includes(name));
if (absent.length) stop(`GitHub does not list ${absent.join(", ")}: run this again`);

const sum = createHash("sha256").update(Buffer.from(certificate, "base64")).digest("hex");
console.log(`
Done. All ${SECRETS.length} secrets are on GitHub, and this Mac kept its own copies as they were.
(Certificate bundle ${sum.slice(0, 12)}, for your records.)

Next, a dry run: https://github.com/${repo}/actions/workflows/mac-release.yml
Click Run workflow, leave "Dry run" ticked, then approve ${SIGNING_ENVIRONMENT} when it asks.`);
