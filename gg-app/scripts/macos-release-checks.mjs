// The checks publish-update.mjs runs on a Mac release before anything is
// uploaded: every Mach-O in Kleio.app signed with hardened runtime, a secure
// timestamp and our team, the Node entitlements on the two executables, and
// Gatekeeper's verdict. The parsers are pure (tested on every OS); only
// tool() and verifyNested()'s default codesign runner need a Mac.
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from "node:fs";
import { join, relative, sep } from "node:path";

// Without these a hardened-runtime Node crashes at launch (src-tauri/entitlements.plist).
export const NODE_ENTITLEMENTS = [
  "com.apple.security.cs.allow-jit",
  "com.apple.security.cs.allow-unsigned-executable-memory",
  "com.apple.security.cs.disable-library-validation",
];
export const ENTITLED_EXECUTABLES = ["Contents/MacOS/ggnode", "Contents/MacOS/gg-app"];

const THIN_MAGIC = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe]);
const FAT_MAGIC = new Set([0xcafebabe, 0xcafebabf]);

// The gods' pictures this Mac lacks. They're kept out of the repository, and
// without all of them the app draws plain figures (src/olympus/art.ts), as 2.4.0 did.
export function missingArt(appRoot) {
  const source = readFileSync(join(appRoot, "src", "olympus", "art.ts"), "utf8");
  return [
    ["cameos", "CAMEO_NAMES"],
    ["poses", "POSE_NAMES"],
  ].flatMap(([folder, list]) => {
    const names = source.match(new RegExp(`${list} = \\[([^\\]]*)\\]`))?.[1].match(/[a-z-]+/g);
    if (!names) throw new Error(`no ${list} in src/olympus/art.ts`);
    return names
      .map((name) => `private-art/olympus/${folder}/${name}.webp`)
      .filter((path) => !existsSync(join(appRoot, path)));
  });
}

export function isMachO(buffer) {
  if (!buffer || buffer.length < 4) return false;
  const magic = buffer.readUInt32BE(0);
  if (THIN_MAGIC.has(magic)) return true;
  if (!FAT_MAGIC.has(magic) || buffer.length < 8) return false;
  // Java class files share 0xcafebabe; there the next word is the class version (45+).
  const archs = buffer.readUInt32BE(4);
  return archs > 0 && archs < 30;
}

export function parseCodesignDetails(text) {
  const flags = text.match(/^CodeDirectory .*\bflags=(0x[0-9a-f]+)/im)?.[1];
  const team = text.match(/^TeamIdentifier=(.+)$/m)?.[1].trim();
  return {
    signed: /^CodeDirectory /m.test(text),
    adhoc: /^Signature=adhoc$/m.test(text),
    runtime: flags !== undefined && (Number.parseInt(flags, 16) & 0x10000) !== 0,
    timestamp: text.match(/^Timestamp=(.+)$/m)?.[1].trim() ?? null,
    teamId: team && team !== "not set" ? team : null,
    authorities: [...text.matchAll(/^Authority=(.+)$/gm)].map((m) => m[1].trim()),
  };
}

export function missingEntitlements(xml, required = NODE_ENTITLEMENTS) {
  const granted = new Set(
    [...(xml ?? "").matchAll(/<key>([^<]+)<\/key>\s*<true\s*\/>/g)].map((m) => m[1].trim()),
  );
  return required.filter((key) => !granted.has(key));
}

export function parseSpctl(text) {
  const source = text.match(/^source=(.+)$/m)?.[1].trim() ?? null;
  const accepted = /: accepted$/m.test(text);
  return { accepted, source, notarized: accepted && source === "Notarized Developer ID" };
}

// Runs a command and returns its exit status with stdout and stderr together
// (codesign, spctl and stapler report on stderr).
export function tool(cmd, args, env = process.env) {
  const result = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env });
  const text = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? String(result.error) : ""}`;
  return {
    status: result.error ? 1 : result.status,
    stdout: result.stdout ?? "",
    text: text.trim(),
  };
}

const macCodesign = (args) => tool("codesign", args);

function readHead(path) {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(8);
    return head.subarray(0, readSync(fd, head, 0, 8, 0));
  } finally {
    closeSync(fd);
  }
}

export function findMachO(root) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile() && stat.size >= 8 && isMachO(readHead(path))) found.push(path);
    }
  };
  walk(root);
  return found;
}

// Every failure in the app, not just the first, so one rebuild fixes them all.
export function verifyNested(appPath, teamId, codesign = macCodesign) {
  const failures = [];
  const files = findMachO(appPath);
  const rel = (path) => relative(appPath, path).split(sep).join("/");
  for (const entitled of ENTITLED_EXECUTABLES)
    if (!files.some((path) => rel(path) === entitled)) failures.push(`${entitled}: missing`);
  for (const path of files) {
    const name = rel(path);
    const details = codesign(["-dv", "--verbose=4", path]);
    const info = parseCodesignDetails(details.text);
    const problems = [];
    if (details.status !== 0 || !info.signed) problems.push("not signed");
    else {
      if (info.adhoc) problems.push("ad-hoc signature");
      if (!info.runtime) problems.push("no hardened runtime");
      if (!info.timestamp) problems.push("no secure timestamp");
      if (info.teamId !== teamId) problems.push(`team ${info.teamId ?? "not set"}, not ${teamId}`);
    }
    if (ENTITLED_EXECUTABLES.includes(name)) {
      const ents = codesign(["-d", "--entitlements", "-", "--xml", path]);
      const missing = missingEntitlements(ents.stdout);
      if (missing.length) problems.push(`missing entitlements ${missing.join(", ")}`);
    }
    if (problems.length) failures.push(`${name}: ${problems.join("; ")}`);
  }
  return { checked: files.length, failures };
}
