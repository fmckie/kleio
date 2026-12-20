import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { parseCodesignDetails, parseSpctl, verifyNested } from "../macos-release-checks.mjs";
import {
  check,
  confirm,
  home,
  json,
  owned,
  privateDir,
  save,
  stat,
  support,
  systemPath,
} from "./common.mjs";
import { activity, measure } from "./safety.mjs";
import { GB, preflight } from "./build.mjs";

const env = { HOME: home, PATH: systemPath, LANG: "en_US.UTF-8" };
const run = (file, args) =>
  execFileSync(file, args, {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120000,
  }).trim();
const appId = "com.kleio.app";
export const live = "/Applications/Kleio.app";
const backups = join(support, "backups");
const journal = join(support, "recovery.json");
const slotId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function slotPath(id) {
  check(slotId.test(id), "Invalid backup ID.");
  return join(backups, id, "Kleio.app");
}

export function requireNoLocalHost(
  user = home,
  processes = () => run("/bin/ps", ["-axww", "-o", "command="]),
  agents = [join(user, "Library/LaunchAgents"), "/Library/LaunchAgents", "/Library/LaunchDaemons"],
) {
  const unsafe =
    stat(join(user, "Library/Application Support/Kleio/host-code/current")) ||
    agents.some(
      (dir) =>
        stat(dir) && readdirSync(dir).some((name) => /^com\.kleio\.(host|desktop-host)/.test(name)),
    ) ||
    processes()
      .split("\n")
      .some((line) => {
        const gg =
          "/Applications/GG Coder.app/Contents/MacOS/ggnode /Applications/GG Coder.app/Contents/Resources/sidecar/app-sidecar.mjs";
        const command = line.trimStart();
        const rest =
          command === gg || command.startsWith(gg + " ") ? command.slice(gg.length) : command;
        return /(?:kleio-host|kleio-link-host|app-sidecar\.mjs)(?:\s|\/|$)|host-code\/|host\/dist\/cli\.js(?:\s|$)/m.test(
          rest,
        );
      });
  check(
    !unsafe,
    "A local host may share the real home. Install/relaunch refused pending a separate migration decision.",
  );
}
export function verifyIdentity(info, team) {
  check(info.id === appId && info.exe === "gg-app", "Not the expected Kleio app.");
  check(
    info.signed &&
      !info.adhoc &&
      info.runtime &&
      info.timestamp &&
      /^[A-Z0-9]{10}$/.test(info.teamId) &&
      (!team || team === info.teamId) &&
      info.authorities[0]?.startsWith("Developer ID Application: "),
    "Missing or mismatched Developer ID signing team.",
  );
}
function verify(path, team) {
  const s = stat(path);
  check(
    s?.isDirectory() &&
      realpathSync(path) === path &&
      [0, process.getuid()].includes(s.uid) &&
      !(s.mode & 0o022),
    "Unsafe or missing Kleio bundle.",
  );
  const plist = join(path, "Contents/Info.plist");
  const read = (key) => run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", plist]);
  const id = read("CFBundleIdentifier"),
    exe = read("CFBundleExecutable");
  const details = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=4", path], {
    env,
    encoding: "utf8",
  });
  const info = { ...parseCodesignDetails(details.stderr), id, exe };
  verifyIdentity(info, team);
  const cd = details.stderr.match(/^CDHash=([0-9a-f]{40,64})$/m)?.[1];
  check(
    cd && /^Identifier=com\.kleio\.app$/m.test(details.stderr),
    "Invalid signed bundle identity.",
  );
  for (const file of [
    "Info.plist",
    "MacOS/gg-app",
    "MacOS/ggnode",
    "Resources/sidecar/app-sidecar.mjs",
    "Resources/host/VERSION",
    "Resources/host/dist/cli.js",
    "Resources/host/dist/bin/kleio-capture",
    "Resources/host/bin/kleio-link-host",
  ]) {
    const filePath = join(path, "Contents", file);
    check(
      stat(filePath)?.isFile() && realpathSync(filePath) === filePath,
      `Missing or linked resource: ${file}`,
    );
  }
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", path]);
  const nested = verifyNested(path, info.teamId, (args) => {
    const result = spawnSync("/usr/bin/codesign", args, { env, encoding: "utf8" });
    return {
      status: result.status,
      stdout: result.stdout,
      text: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
  });
  check(!nested.failures.length, "Bad nested signatures or entitlements.");
  const file = join(path, "Contents/Resources/host/LOCAL_BUILD");
  const build = stat(file) ? readFileSync(file, "utf8").trim() : null;
  check(build === null || /^[a-f0-9]{64}$/.test(build), "Invalid local build fingerprint.");
  return { team: info.teamId, cd, build };
}
function policy(path) {
  const result = spawnSync("/usr/sbin/spctl", ["-a", "-vv", "-t", "execute", path], {
    env,
    encoding: "utf8",
  });
  const verdict = parseSpctl(result.stderr + result.stdout);
  check(
    verdict.notarized || verdict.source === "Unnotarized Developer ID",
    "Cannot establish the installed notarization policy.",
  );
  return verdict.notarized;
}
export function backupList() {
  if (!stat(backups)) return [];
  owned(backups);
  return readdirSync(backups)
    .filter((id) => slotId.test(id))
    .map((id) => {
      const path = slotPath(id),
        folder = dirname(path);
      owned(folder);
      const file = join(folder, "manifest.json");
      owned(file, false);
      const record = json(file);
      check(
        record.id === id && record.app === appId && record.cd === verify(path, record.team).cd,
        "Backup no longer matches its manifest.",
      );
      return { ...record, path };
    })
    .sort((a, b) => b.time - a.time);
}
export function rotationCandidate(records) {
  check(records.length <= 3, "Too many backup slots. Review manually.");
  return records.length === 3 ? records[2] : null;
}
async function rotate() {
  const oldest = rotationCandidate(backupList());
  if (!oldest) return;
  console.log(`Two newer verified backups retained. Surplus: ${oldest.path}`);
  await confirm(`move ${oldest.id} to Trash`);
  moveSurplus(oldest);
}
export function moveSurplus(oldest) {
  const now = rotationCandidate(backupList());
  check(
    !stat(journal) &&
      now?.id === oldest.id &&
      now.cd === oldest.cd &&
      now.path === oldest.path &&
      activity()(dirname(oldest.path)) === "idle",
    "Backup changed or in use.",
  );
  const trash = join(home, ".Trash");
  owned(trash);
  const dst = join(trash, `Kleio-backup-${oldest.id}`);
  check(!stat(dst), "Trash destination exists.");
  renameSync(dirname(oldest.path), dst);
}
// NSRunningApplication checks both URLs again inside the same process that requests termination.
export const runningScript = `ObjC.import('AppKit');
function run(args){const apps=$.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.kleio.app');
const count=Number(apps.count);if(count===0)return 'null';if(count!==1)throw Error('multiple');
const app=apps.objectAtIndex(0);if(ObjC.unwrap(app.bundleURL.path)!=='/Applications/Kleio.app'||ObjC.unwrap(app.executableURL.path)!=='/Applications/Kleio.app/Contents/MacOS/gg-app')throw Error('wrong app');
const pid=app.processIdentifier;if(args.length && (Number(args[0])!==pid || !app.terminate))throw Error('quit refused');
return JSON.stringify({pid,ready:Boolean(app.isFinishedLaunching || app.finishedLaunching)});}`;
function running(...args) {
  try {
    return JSON.parse(
      run("/usr/bin/osascript", ["-l", "JavaScript", "-e", runningScript, ...args]),
    );
  } catch {
    check(
      false,
      args.length
        ? "Kleio declined to quit or changed identity."
        : "Cannot identify a single production Kleio at /Applications/Kleio.app.",
    );
  }
}
async function quit() {
  const app = running();
  if (!app) return;
  check(app.pid > 1, "Invalid PID.");
  running(String(app.pid));
  for (let i = 0; i < 60; i++) {
    const now = running();
    if (!now) return app.pid;
    check(now.pid === app.pid, "App changed while quitting.");
    await wait(500);
  }
  check(
    false,
    "Kleio did not quit gracefully. Resolve any open dialogs; no force quit was requested.",
  );
}
async function launch(info, previous) {
  requireNoLocalHost();
  check(!running(), "Kleio is already running.");
  const nonce = randomUUID(),
    file = join(support, nonce);
  run("/usr/bin/open", ["-n", live, "--args", `--kleio-check=${nonce}`]);
  let pid, readySince;
  for (let i = 0; i < 90; i++) {
    await wait(500);
    const app = running();
    if (!app && !pid) continue;
    check(
      app?.pid && app.pid !== previous && (!pid || pid === app.pid),
      "Kleio exited or changed PID.",
    );
    pid = app.pid;
    if (
      !app.ready ||
      (info.build && (!stat(file) || readFileSync(file, "utf8") !== `${pid}:${info.build}`))
    )
      continue;
    readySince ??= Date.now();
    if (Date.now() - readySince >= 8000) {
      if (stat(file)) unlinkSync(file);
      return;
    }
  }
  check(false, "Kleio launch or webview readiness timed out.");
}
export function exchange(a, b) {
  check(stat(a).dev === stat(b).dev, "Rollback must be on the same volume.");
  const code = `import ctypes,os,sys
lib=ctypes.CDLL(None,use_errno=True)
if lib.renamex_np(os.fsencode(sys.argv[1]),os.fsencode(sys.argv[2]),2)!=0: raise OSError(ctypes.get_errno(),'swap failed')`;
  run("/usr/bin/python3", ["-I", "-B", "-c", code, a, b]);
}
export async function swapAndVerify(tx, ops) {
  const { current, slot, prior, next } = tx;
  const pair = () => [ops.inspect(current).cd, ops.inspect(slot).cd];
  const matches = (a, b) => {
    const [x, y] = pair();
    return x === a.cd && y === b.cd;
  };
  check(matches(prior, next) && prior.cd !== next.cd, "Wrong staged or installed build.");
  ops.record("prepared");
  try {
    const pid = await ops.quit();
    check(matches(prior, next), "Bundle changed during quit.");
    ops.exchange(current, slot);
    ops.record("swapped");
    check(matches(next, prior), "Exchange verification failed.");
    await ops.launch(next, pid);
    check(matches(next, prior), "Bundle changed during launch.");
  } catch (error) {
    await restore(tx, ops);
    throw error;
  }
  ops.commit(prior);
}
export async function restore({ current, slot, prior, next }, ops) {
  const currentId = ops.inspect(current).cd,
    slotId = ops.inspect(slot).cd;
  if (currentId === next.cd && slotId === prior.cd) {
    await ops.quit();
    check(
      ops.inspect(current).cd === next.cd && ops.inspect(slot).cd === prior.cd,
      "Changed during recovery.",
    );
    ops.exchange(current, slot);
  }
  check(
    ops.inspect(current).cd === prior.cd && ops.inspect(slot).cd === next.cd,
    "Unknown recovery state. Keep both copies and review the journal.",
  );
  await ops.resume(prior);
  ops.record("cancelling");
  ops.cancel();
}
export function stagePromotion(tx, ops, copy, base = support) {
  const dir = join(base, `staging-${tx.id}`);
  const bundle = join(dir, "Kleio.app");
  check(!stat(dir) && !stat(dirname(tx.slot)), "Staging or backup slot exists.");
  privateDir(dir);
  copy(bundle);
  check(ops.inspect(bundle).cd === tx.next.cd, "Staging copy failed verification.");
  privateDir(dirname(dirname(tx.slot)));
  ops.record("staged");
  check(!stat(dirname(tx.slot)), "Backup slot changed.");
  renameSync(dir, dirname(tx.slot));
}

export async function recoverPromotion(tx, ops, base = support) {
  if (!tx.rollback && tx.phase === "staged") {
    const dir = join(base, `staging-${tx.id}`);
    if (stat(dir)) {
      owned(dir);
      check(
        !stat(dirname(tx.slot)) &&
          ops.inspect(tx.current).cd === tx.prior.cd &&
          ops.inspect(join(dir, "Kleio.app")).cd === tx.next.cd,
        "Unexpected interrupted stage.",
      );
      renameSync(dir, dirname(tx.slot));
    }
  }
  if (!tx.rollback && tx.phase === "cancelling" && !stat(dirname(tx.slot))) {
    const dir = join(base, `failed-${tx.id}`);
    owned(dir);
    check(
      ops.inspect(tx.current).cd === tx.prior.cd &&
        ops.inspect(join(dir, "Kleio.app")).cd === tx.next.cd,
      "Unexpected cancelled stage.",
    );
    ops.finish();
    return;
  }
  await restore(tx, ops);
}
function operations(tx) {
  const { prior, slot, id } = tx;
  return {
    inspect: (path) => verify(path, prior.team),
    exchange: (a, b) => {
      check(
        a === live && b === slot && !running(),
        "Kleio is still running. Review recovery before retrying.",
      );
      exchange(a, b);
    },
    quit,
    launch,
    resume: async (info) => {
      if (!running()) await launch(info);
    },
    record: (phase) => save(journal, { ...tx, phase }),
    commit: (info) => {
      save(join(dirname(slot), "manifest.json"), { id, app: appId, ...info, time: Date.now() });
      unlinkSync(journal);
    },
    finish: () => unlinkSync(journal),
    cancel: () => {
      if (!tx.rollback) {
        const failed = join(support, `failed-${id}`);
        check(!stat(failed), "Failed build location occupied. Keep the recovery journal.");
        renameSync(dirname(slot), failed);
      } else
        save(join(dirname(slot), "manifest.json"), {
          id,
          app: appId,
          ...tx.next,
          time: Date.now(),
        });
      unlinkSync(journal);
    },
  };
}
function inspectInstalled(rollback) {
  const prior = verify(live);
  const space = 15 * GB + 3 * measure(live);
  const volume = stat(support) ? support : home;
  if (volume === support) owned(support);
  preflight("/Applications", "install", space);
  preflight(volume, "install", space);
  check(stat(volume).dev === stat(live).dev, "Backup location must be on the Applications volume.");
  const notarized = policy(live);
  check(
    rollback || !notarized,
    "Installed app is notarized. A new build requires separate consent to submit to Apple. Nothing submitted.",
  );
  const identity = rollback
    ? null
    : [
        ...run("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]).matchAll(
          /"(Developer ID Application: [^"]+)"/g,
        ),
      ]
        .map((m) => m[1])
        .find((name) => name.endsWith(`(${prior.team})`));
  check(rollback || identity, "No matching Developer ID Application signing identity.");
  return { prior, space, notarized, identity };
}
export function checkInstallation() {
  check(
    !stat(join(support, ".lease")),
    "Kleio session active or interrupted. Check kleio status before installation.",
    4,
  );
  check(!stat(journal), "Unfinished recovery. Review kleio install --rollback.");
  requireNoLocalHost();
  check(realpathSync("/Applications") === "/Applications", "Unsafe Applications directory.");
  accessSync("/Applications", constants.W_OK);
  running();
  inspectInstalled(false);
  rotationCandidate(backupList());
}
export async function preparePromotion(rollback) {
  requireNoLocalHost();
  check(realpathSync("/Applications") === "/Applications", "Unsafe Applications directory.");
  accessSync("/Applications", constants.W_OK);
  running();
  if (stat(journal)) {
    check(rollback, "Interrupted install. Run kleio install --rollback first.");
    owned(journal, false);
    const tx = json(journal);
    check(tx.current === live && tx.slot === slotPath(tx.id), "Wrong recovery paths.");
    await confirm("recover previous Kleio");
    owned(backups);
    await recoverPromotion(tx, operations(tx));
    return;
  }
  const { prior, space, notarized, identity } = inspectInstalled(rollback);
  if (!rollback) await rotate();
  const records = backupList();
  const id = rollback ? records[0]?.id : randomUUID();
  check(id, "No verified previous Kleio bundle.");
  const slot = slotPath(id);
  return {
    identity,
    async promote(source, fingerprint, recheck = () => {}) {
      const input = source ?? slot;
      const next = verify(input, prior.team);
      check(rollback || next.build === fingerprint, "Missing or stale build fingerprint.");
      check(
        !notarized || policy(input),
        "Rollback would weaken the installed notarization policy.",
      );
      check(prior.cd !== next.cd, "That build is already installed.");
      await confirm(rollback ? "rollback Kleio" : "quit and replace Kleio");
      requireNoLocalHost();
      preflight(support, "install", space);
      recheck();
      const tx = { current: live, slot, prior, next, id, rollback };
      const ops = operations(tx);
      if (!rollback) stagePromotion(tx, ops, (dest) => run("/usr/bin/ditto", [input, dest]));
      const original = ops.quit;
      let first = true;
      ops.quit = async () => {
        if (first) {
          first = false;
          requireNoLocalHost();
          recheck();
        }
        return original();
      };
      const swap = ops.exchange;
      ops.exchange = (a, b) => {
        if (!first && ops.inspect(a).cd === prior.cd) recheck();
        swap(a, b);
      };
      await swapAndVerify(tx, ops);
      if (backupList().length === 3) {
        try {
          await rotate();
        } catch {
          console.warn(
            "Promotion succeeded. Surplus backup retained; another install requires rotation.",
          );
        }
      }
    },
  };
}
