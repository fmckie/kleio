// Runs the real release scripts, in a copy of the folders they expect, against stand-ins
// for GitHub, Apple, git and the keychain (fixtures/release-stand-ins.mjs).
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { PUBLISH_ENVIRONMENT, SECRETS, SIGNING_ENVIRONMENT } from "./mac-release.mjs";
import { missingArt } from "./macos-release-checks.mjs";

const COMMIT = "a".repeat(40);
const REPO = "fmckie/kleio";
const TAG = "kleio-v9.9.9";
const PASSWORDS = {
  updater: "updater-password-1",
  notary: "notary-password-2",
  appleId: "someone@example.test",
  p12: "certificate-password-3",
};
const GREEN = {
  head_sha: COMMIT,
  head_branch: "main",
  head_repository: { full_name: REPO },
  event: "push",
  status: "completed",
  conclusion: "success",
  html_url: "https://example.test/ci",
};
const FILES = [
  "Kleio.app.tar.gz",
  "Kleio.app.tar.gz.sig",
  "Kleio_9.9.9_aarch64.dmg",
  "latest.json",
];

const temps = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function release(world = {}) {
  const root = mkdtempSync(join(tmpdir(), "mac release "));
  temps.push(root);
  const app = join(root, "gg-app");
  const state = join(root, "state");
  const temp = join(root, "temp");
  const bundle = join(app, "src-tauri", "target", "release", "bundle");
  for (const dir of [
    state,
    temp,
    join(app, "scripts"),
    join(app, "src-tauri", "sidecar"),
    join(app, "src-tauri", "host"),
    join(app, "src", "olympus"),
    join(app, "private-art", "olympus", "cameos"),
    join(app, "private-art", "olympus", "poses"),
  ])
    mkdirSync(dir, { recursive: true });
  copyFileSync(
    new URL("../src/olympus/art.ts", import.meta.url),
    join(app, "src", "olympus", "art.ts"),
  );
  for (const path of missingArt(app)) writeFileSync(join(app, path), "");
  for (const name of [
    "mac-release.mjs",
    "macos-portability.mjs",
    "macos-release-checks.mjs",
    "publish-update.mjs",
    "setup-mac-release.mjs",
  ])
    copyFileSync(new URL(name, import.meta.url), join(app, "scripts", name));

  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  const pubkey = Buffer.concat([Buffer.from("Ed"), Buffer.alloc(8, 7), raw]).toString("base64");
  const keyPath = join(root, "updater.key");
  writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
  writeFileSync(join(app, "package.json"), JSON.stringify({ version: "9.9.9" }));
  writeFileSync(
    join(app, "src-tauri", "tauri.conf.json"),
    JSON.stringify({
      productName: "Kleio",
      plugins: {
        updater: {
          endpoints: [`https://github.com/${REPO}/releases/latest/download/latest.json`],
          pubkey: Buffer.from(`untrusted comment: x\n${pubkey}\n`).toString("base64"),
        },
      },
    }),
  );
  const worldPath = join(state, "world.json");
  const read = () => JSON.parse(readFileSync(worldPath, "utf8"));
  const change = (next) => writeFileSync(worldPath, JSON.stringify({ ...read(), ...next }));
  writeFileSync(worldPath, JSON.stringify({ commit: COMMIT, runs: [GREEN], ...world }));

  const run = (script, args, { env = {}, input = "" } = {}) => {
    const log = join(state, "calls.jsonl");
    rmSync(log, { force: true });
    const kept = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !/^(GITHUB|RUNNER|KLEIO|APPLE|GH)_/.test(name),
      ),
    );
    const stands = new URL("fixtures/release-stand-ins.mjs", import.meta.url).href;
    const result = spawnSync(
      process.execPath,
      ["--import", stands, join(app, "scripts", script), ...args],
      {
        encoding: "utf8",
        input,
        env: { ...kept, KLEIO_STAND_INS: state, KLEIO_UPDATER_KEY: keyPath, ...env },
      },
    );
    const calls = existsSync(log)
      ? readFileSync(log, "utf8").trim().split("\n").map(JSON.parse)
      : [];
    return { code: result.status, text: `${result.stdout}${result.stderr}`, calls };
  };
  const draftPath = join(bundle, "draft.json");
  return {
    root,
    state,
    temp,
    draftPath,
    keyPath,
    world: read,
    change,
    run,
    build: (...args) =>
      run("publish-update.mjs", args, {
        env: {
          GH_TOKEN: "token-4",
          KLEIO_UPDATER_KEY_PASSWORD: PASSWORDS.updater,
          KLEIO_NOTARY_APPLE_ID: PASSWORDS.appleId,
          KLEIO_NOTARY_PASSWORD: PASSWORDS.notary,
          KLEIO_NOTARY_TEAM_ID: "35MTH2SNXQ",
        },
      }),
    publish: () => run("mac-release.mjs", ["publish", draftPath]),
  };
}

const ran = (calls, cmd, ...words) =>
  calls.filter((call) => call.cmd === cmd && words.every((word) => call.args.includes(word)));
const built = (calls) => ran(calls, "pnpm", "tauri").length > 0;

describe("publish:update --draft", () => {
  it("leaves the four files on a draft and publishes nothing", () => {
    const mac = release();
    const { code, text, calls } = mac.build("--draft");
    expect(text).toContain(`draft of ${TAG} ready; nothing is published`);
    expect(code).toBe(0);
    const { release: draft } = mac.world();
    expect(draft).toMatchObject({ draft: true, tag_name: TAG, target_commitish: COMMIT });
    expect(draft.assets.map((asset) => asset.name).sort()).toEqual(FILES);
    expect(ran(calls, "gh", "edit")).toEqual([]);

    const record = JSON.parse(readFileSync(mac.draftPath, "utf8"));
    expect(record).toMatchObject({ tag: TAG, commit: COMMIT, release: draft.id });
    expect(record.files).toEqual(
      Object.fromEntries(
        draft.assets.map((asset) => [asset.name, asset.digest.replace("sha256:", "")]),
      ),
    );
  });

  it.each(["--draft", "--dry-run"])("builds nothing without the gods' pictures (%s)", (mode) => {
    const mac = release();
    rmSync(join(mac.root, "gg-app", "private-art"), { recursive: true });
    const { code, text, calls } = mac.build(mode);
    expect(code).toBe(1);
    expect(text).toContain("65 of the gods' pictures aren't in this checkout");
    expect(built(calls)).toBe(false);
    expect(mac.world().release).toBeUndefined();
  });

  it("keeps secrets out of its output and away from the build tools", () => {
    const { text, calls } = release().build("--draft");
    for (const secret of [...Object.values(PASSWORDS), "token-4"])
      expect(text).not.toContain(secret);
    for (const { cmd, args, secrets } of calls) {
      if (cmd === "gh") expect(secrets).toEqual(["GH_TOKEN"]);
      else if (cmd === "pnpm" && args.includes("tauri"))
        expect(secrets.sort()).toEqual([
          "APPLE_PASSWORD",
          "TAURI_SIGNING_PRIVATE_KEY",
          "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
        ]);
      else expect({ cmd, args, secrets }).toEqual({ cmd, args, secrets: [] });
    }
  });

  it.each([
    [
      "the version is published",
      { release: { id: 1, draft: false, assets: [] } },
      /already published/,
    ],
    [
      "a draft is left over",
      { release: { id: 1, draft: true, assets: [] } },
      /draft .* already exists/,
    ],
    ["GitHub can't be reached", { offline: true }, /didn't say whether/],
    ["there are uncommitted changes", { dirty: true }, /commit your changes first/],
    ["the commit isn't pushed", { pushed: false }, /push this commit first/],
    ["the commit isn't on main", { onMain: false }, /merge this commit first/],
    ["the version fields disagree", { versionsDisagree: true }, /Command failed: pnpm/],
    ["Apple refuses the password", { appleRefuses: true }, /refused the notarization credentials/],
  ])("stops before building when %s", (_, world, reason) => {
    const mac = release(world);
    const { code, text, calls } = mac.build("--draft");
    expect(text).toMatch(reason);
    expect(code).not.toBe(0);
    expect(built(calls)).toBe(false);
    expect(ran(calls, "gh", "create")).toEqual([]);
  });

  it.each([
    ["Apple rejects the DMG", { notarized: false }, /did not notarize/],
    ["Gatekeeper rejects the app", { gatekeeperRefuses: true }, /check failed: spctl/],
    ["the update has the wrong signature", { wrongKey: true }, /does not verify/],
    ["the DMG lost its layout", { plainDmg: true }, /no window layout/],
  ])("uploads nothing when %s", (_, world, reason) => {
    const mac = release(world);
    const { code, text, calls } = mac.build("--draft");
    expect(text).toMatch(reason);
    expect(code).toBe(1);
    expect(built(calls)).toBe(true);
    expect(ran(calls, "gh", "create")).toEqual([]);
    expect(existsSync(mac.draftPath)).toBe(false);
  });

  it.each([
    ["GitHub refuses the draft", { createFails: true }, /did not take the draft/],
    ["a file never arrives", { uploadStops: true }, /did not reach the draft intact/],
  ])("leaves no record to publish when %s", (_, world, reason) => {
    const mac = release(world);
    const { code, text, calls } = mac.build("--draft");
    expect(text).toMatch(reason);
    expect(code).toBe(1);
    expect(ran(calls, "gh", "edit")).toEqual([]);
    expect(existsSync(mac.draftPath)).toBe(false);
  });

  it("names a notarization credential that is missing", () => {
    const { code, text, calls } = release().run("publish-update.mjs", ["--draft"], {
      env: { KLEIO_UPDATER_KEY_PASSWORD: "x", KLEIO_NOTARY_APPLE_ID: PASSWORDS.appleId },
    });
    expect(text).toContain("KLEIO_NOTARY_PASSWORD, KLEIO_NOTARY_TEAM_ID not set");
    expect(code).toBe(1);
    expect(built(calls)).toBe(false);
  });

  it.each([
    [["--drfat"], /unknown option --drfat/],
    [["--draft", "--dry-run"], /pick one/],
    [["--draft", "--skip-notarize"], /only for --dry-run/],
  ])("refuses %j and runs nothing", (args, reason) => {
    const { code, text, calls } = release().build(...args);
    expect(text).toMatch(reason);
    expect(code).toBe(1);
    expect(calls).toEqual([]);
  });
});

describe("publish:update from this Mac", () => {
  const keychain = {
    "kleio-updater": { secret: PASSWORDS.updater },
    "kleio-notary": { secret: PASSWORDS.notary, account: PASSWORDS.appleId },
    "kleio-notary-team": { secret: "35MTH2SNXQ" },
  };

  it("still publishes, with the credentials in the keychain", () => {
    const mac = release({ keychain });
    const { code, text } = mac.run("publish-update.mjs", ["--"]);
    expect(text).toContain(`published ${TAG}`);
    expect(text).not.toContain(PASSWORDS.notary);
    expect(code).toBe(0);
    expect(mac.world().release.draft).toBe(false);
    expect(
      mac
        .world()
        .release.assets.map((asset) => asset.name)
        .sort(),
    ).toEqual(FILES);
  });

  it("still publishes nothing on a dry run, even of a published version", () => {
    const mac = release({ keychain, release: { id: 1, draft: false, assets: [] } });
    const { code, text, calls } = mac.run("publish-update.mjs", ["--dry-run"]);
    expect(text).toContain("built, signed, notarized and verified; nothing published");
    expect(code).toBe(0);
    expect(ran(calls, "gh")).toEqual([]);
  });
});

describe("mac-release publish", () => {
  const drafted = (world) => {
    const mac = release();
    expect(mac.build("--draft").code).toBe(0);
    mac.change(world ?? {});
    return mac;
  };

  it("publishes the draft's own files without building or uploading", () => {
    const mac = drafted();
    const before = mac.world().release;
    const { code, text, calls } = mac.publish();
    expect(text).toContain(`Published ${TAG}`);
    expect(code).toBe(0);
    expect(mac.world().release).toEqual({ ...before, draft: false });
    expect([...new Set(calls.map((call) => call.cmd))].sort()).toEqual(["gh", "git"]);
    expect(ran(calls, "gh", "release")).toEqual([]);
  });

  it.each([
    ["has not run", []],
    ["failed", [{ ...GREEN, conclusion: "failure" }]],
    ["was cancelled", [{ ...GREEN, conclusion: "cancelled" }]],
    ["is still running", [{ ...GREEN, status: "in_progress", conclusion: null }]],
    ["passed on another commit", [{ ...GREEN, head_sha: "b".repeat(40) }]],
    ["passed on a pull request only", [{ ...GREEN, event: "pull_request" }]],
    ["passed in a fork", [{ ...GREEN, head_repository: { full_name: "other/kleio" } }]],
  ])("leaves the draft when CI %s", (_, runs) => {
    const mac = drafted({ runs });
    const { code, text } = mac.publish();
    expect(text).toContain("CI has not passed on main");
    expect(code).toBe(1);
    expect(mac.world().release.draft).toBe(true);
  });

  it.each([
    ["the commit left main", { compare: "diverged" }, /is not on main/],
    ["the tag exists already", { gitTag: "b".repeat(40) }, /tag .* already exists/],
    ["the checkout is another commit", { commit: "b".repeat(40) }, /but this is/],
    ["GitHub can't be reached", { offline: true }, /did not answer/],
    ["GitHub refuses to publish", { publishFails: true }, /did not publish it/],
  ])("leaves the draft when %s", (_, world, reason) => {
    const mac = drafted(world);
    const { code, text } = mac.publish();
    expect(text).toMatch(reason);
    expect(code).toBe(1);
    expect(mac.world().release.draft).toBe(true);
  });

  it("notices a file swapped on the draft, whatever digest GitHub reports", () => {
    const mac = drafted();
    writeFileSync(join(mac.state, "asset-3"), "another disk image");
    const { code, text } = mac.publish();
    expect(text).toContain("is not the file that was built");
    expect(code).toBe(1);
    expect(mac.world().release.draft).toBe(true);
  });

  it.each([
    ["a missing file", (assets) => assets.slice(1), /not the four files/],
    [
      "an extra file",
      (assets) => [...assets, { ...assets[0], id: 9, name: "extra.dmg" }],
      /not the four files/,
    ],
    [
      "a half-uploaded file",
      (assets) => [{ ...assets[0], state: "starter" }, ...assets.slice(1)],
      /is not the file that was built/,
    ],
  ])("notices %s on the draft", (_, edit, reason) => {
    const mac = drafted();
    const { release: draft } = mac.world();
    mac.change({ release: { ...draft, assets: edit(draft.assets) } });
    const { code, text } = mac.publish();
    expect(text).toMatch(reason);
    expect(code).toBe(1);
    expect(mac.world().release.draft).toBe(true);
  });

  it("stops when the draft is gone, moved or already published", () => {
    const mac = drafted();
    const { release: draft } = mac.world();
    for (const [next, reason] of [
      [null, /the draft is gone/],
      [{ ...draft, target_commitish: "b".repeat(40) }, /now points at/],
      [{ ...draft, draft: false }, /already published/],
    ]) {
      mac.change({ release: next });
      const { code, text } = mac.publish();
      expect(text).toMatch(reason);
      expect(code).toBe(1);
    }
  });

  it("checks again when the answer to publishing is lost", () => {
    const mac = drafted({ answerLost: true });
    const { code, text } = mac.publish();
    expect(text).toContain(`Published ${TAG}`);
    expect(code).toBe(0);
  });

  it("refuses a record that isn't the four files", () => {
    const mac = drafted();
    writeFileSync(mac.draftPath, JSON.stringify({ tag: TAG, commit: COMMIT, release: 77 }));
    const { code, text } = mac.publish();
    expect(text).toContain("is not a record of the four files");
    expect(code).toBe(1);
  });
});

describe("mac-release check", () => {
  const actions = {
    GITHUB_ACTIONS: "true",
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: REPO,
  };
  const published = { release: { id: 1, draft: false } };

  it("lets a new version through and warns while CI is unfinished", () => {
    expect(release().run("mac-release.mjs", ["check"], { env: actions })).toMatchObject({
      code: 0,
      text: `Kleio 9.9.9 from ${COMMIT}: release\n`,
    });
    const waiting = release({ runs: [] }).run("mac-release.mjs", ["check"], { env: actions });
    expect(waiting.text).toContain("::warning::CI has not passed");
    expect(waiting.code).toBe(0);
  });

  it("stops a release that is already out, but not its dry run", () => {
    for (const world of [published, { gitTag: COMMIT }]) {
      const stopped = release(world).run("mac-release.mjs", ["check"], { env: actions });
      expect(stopped.text).toMatch(/::error::.*already/);
      expect(stopped.code).toBe(1);
      const dry = release(world).run("mac-release.mjs", ["check", "--dry-run"], { env: actions });
      expect(dry.text).toContain("::notice::");
      expect(dry.code).toBe(0);
    }
  });

  it.each([
    ["another branch", { GITHUB_REF: "refs/heads/feature" }],
    ["a tag called main", { GITHUB_REF: "refs/tags/main" }],
    ["another repository", { GITHUB_REPOSITORY: "other/kleio" }],
  ])("refuses %s", (_, env) => {
    const result = release().run("mac-release.mjs", ["check"], { env: { ...actions, ...env } });
    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
  });
});

describe("the temporary keychain", () => {
  function hosted(world) {
    const mac = release(world);
    const folder = join(mac.root, "kleio-release");
    const env = {
      GITHUB_ACTIONS: "true",
      RUNNER_ENVIRONMENT: "github-hosted",
      RUNNER_TEMP: mac.root,
      GITHUB_ENV: join(mac.root, "env"),
      KLEIO_MAC_CERTIFICATE: Buffer.from("p12").toString("base64"),
      KLEIO_MAC_CERTIFICATE_PASSWORD: PASSWORDS.p12,
      KLEIO_UPDATER_PRIVATE_KEY: "updater key",
    };
    return {
      ...mac,
      folder,
      unlock: (more) => mac.run("mac-release.mjs", ["unlock"], { env: { ...env, ...more } }),
      lock: () => mac.run("mac-release.mjs", ["lock"], { env }),
    };
  }

  it("holds the certificate and key until it is deleted", () => {
    const mac = hosted();
    const { code, text } = mac.unlock();
    expect(text).toBe("The temporary keychain is ready.\n");
    expect(code).toBe(0);
    expect(existsSync(join(mac.folder, "certificate.p12"))).toBe(false);
    const [, keyPath] = readFileSync(join(mac.root, "env"), "utf8").match(
      /^KLEIO_UPDATER_KEY=(.+)$/m,
    );
    expect(readFileSync(keyPath, "utf8")).toBe("updater key");
    const locked = mac.lock();
    expect(locked.code).toBe(0);
    expect(ran(locked.calls, "security", "delete-keychain")).toHaveLength(1);
    expect(existsSync(mac.folder)).toBe(false);
    expect(mac.lock().code).toBe(0);
  });

  it.each(["create-keychain", "import", "set-key-partition-list"])(
    "never prints a password when %s fails, and still cleans up",
    (keychainFails) => {
      const mac = hosted({ keychainFails });
      const { code, text, calls } = mac.unlock();
      expect(code).toBe(1);
      const passwords = calls.flatMap(({ args }) =>
        args.filter((_, n) => ["-p", "-P"].includes(args[n - 1]) || args[n - 1] === "-k"),
      );
      for (const secret of [PASSWORDS.p12, ...passwords]) expect(text).not.toContain(secret);
      expect(mac.lock().code).toBe(0);
      expect(existsSync(mac.folder)).toBe(false);
    },
  );

  it("wants exactly one identity and every secret", () => {
    for (const identities of [0, 2]) {
      const { code, text } = hosted({ identities }).unlock();
      expect(text).toContain("exactly one valid Developer ID");
      expect(code).toBe(1);
    }
    const { code, text, calls } = hosted().unlock({ KLEIO_MAC_CERTIFICATE_PASSWORD: "" });
    expect(text).toContain("KLEIO_MAC_CERTIFICATE_PASSWORD is missing");
    expect(code).toBe(1);
    expect(calls).toEqual([]);
  });

  it.each([{ RUNNER_ENVIRONMENT: "self-hosted" }, { GITHUB_ACTIONS: "" }])(
    "never touches a keychain with %j",
    (env) => {
      const { code, calls } = hosted().unlock(env);
      expect(code).toBe(1);
      expect(calls).toEqual([]);
    },
  );
});

describe("setup-mac-release", () => {
  const keychain = {
    "kleio-updater": { secret: PASSWORDS.updater },
    "kleio-notary": { secret: PASSWORDS.notary, account: PASSWORDS.appleId },
    "kleio-notary-team": { secret: "35MTH2SNXQ" },
  };
  const setup = (mac, input = "y\n") =>
    mac.run("setup-mac-release.mjs", [], {
      input,
      env: { TMPDIR: mac.temp, TEMP: mac.temp, TMP: mac.temp },
    });

  it("locks the environments to main and the owner, then sends seven secrets", () => {
    const mac = release({ keychain });
    const { code, text, calls } = setup(mac);
    expect(text).toContain("Done. All 7 secrets");
    expect(code).toBe(0);
    expect(readdirSync(mac.temp)).toEqual([]);
    const { secrets, environments, branches } = mac.world();
    expect(Object.keys(secrets)).toEqual(SECRETS);
    expect(secrets).toMatchObject({
      KLEIO_UPDATER_PRIVATE_KEY: readFileSync(mac.keyPath, "utf8").trim(),
      KLEIO_UPDATER_KEY_PASSWORD: PASSWORDS.updater,
      KLEIO_NOTARY_APPLE_ID: PASSWORDS.appleId,
      KLEIO_NOTARY_PASSWORD: PASSWORDS.notary,
      KLEIO_NOTARY_TEAM_ID: "35MTH2SNXQ",
    });
    for (const name of [SIGNING_ENVIRONMENT, PUBLISH_ENVIRONMENT]) {
      expect(environments[name]).toMatchObject({
        reviewers: [{ type: "User", id: 1 }],
        can_admins_bypass: false,
      });
      expect(branches[name]).toEqual([{ name: "main", type: "branch" }]);
    }
    const order = calls.map(({ args }) => args.join(" "));
    expect(order.findIndex((line) => line.startsWith("secret set"))).toBeGreaterThan(
      order.findLastIndex((line) => line.includes("/environments/")),
    );

    // Nothing secret is printed, or given to gh as an argument.
    const sent = Object.values(secrets).filter((value) => value !== "35MTH2SNXQ");
    const words = ran(calls, "gh").flatMap(({ args }) => args);
    for (const secret of sent) {
      expect(text).not.toContain(secret);
      expect(words.join("\n")).not.toContain(secret);
    }
  });

  it.each([
    ["you say no", {}, "n\n", /nothing was sent/],
    ["you aren't an admin", { admin: false }, "y\n", /not an admin/],
    ["a password is missing", { keychain: {} }, "y\n", /no updater key password/],
    ["Apple refuses the password", { appleRefuses: true }, "y\n", /Apple refused/],
    ["macOS refuses the certificate", { exportFails: true }, "y\n", /User canceled/],
  ])("changes nothing on GitHub when %s", (_, world, input, reason) => {
    const mac = release({ keychain, ...world });
    const { code, text } = setup(mac, input);
    expect(text).toMatch(reason);
    expect(code).toBe(1);
    expect(readdirSync(mac.temp)).toEqual([]);
    expect(mac.world()).not.toHaveProperty("environments");
    expect(mac.world()).not.toHaveProperty("secrets");
  });

  it.each([
    [
      "another branch is allowed",
      { branches: { [SIGNING_ENVIRONMENT]: [{ name: "main" }, { name: "*" }] } },
      /also allows/,
    ],
    ["someone else can approve", { reviewer: 2 }, /only your approval/],
  ])("sends nothing when %s", (_, world, reason) => {
    const mac = release({ keychain, ...world });
    const { code, text } = setup(mac);
    expect(text).toMatch(reason);
    expect(code).toBe(1);
    expect(mac.world()).not.toHaveProperty("secrets");
  });
});

describe("the release workflow", () => {
  const path = fileURLToPath(new URL("../../.github/workflows/mac-release.yml", import.meta.url));
  const workflow = readFileSync(path, "utf8");
  const job = (name) =>
    workflow.split(/^ {2}(?=\w+:$)/m).find((part) => part.startsWith(`${name}:`));

  it("starts by hand only, so a pull request can't reach the secrets", () => {
    const triggers = workflow.match(/^on:\n((?: +.*\n)+)/m)[1].match(/^ {2}\w+(?=:)/gm);
    expect(triggers).toEqual(["  workflow_dispatch"]);
    expect(job("check")).toContain("github.ref != 'refs/heads/main'");
  });

  it("gives secrets to one job, and no job more than it needs", () => {
    expect(workflow).toMatch(/^permissions: \{\}$/m);
    expect([...new Set(workflow.match(/(?<=secrets\.)\w+/g))].sort()).toEqual([...SECRETS].sort());
    for (const name of SECRETS)
      expect(job("build")).toContain(`secrets.${name} == '' && '${name}'`);
    expect(job("check")).not.toContain("secrets.");
    expect(job("publish")).not.toContain("secrets.");
    expect(job("check")).not.toContain("write");
    expect(job("build")).toContain(`environment: ${SIGNING_ENVIRONMENT}\n`);
    expect(job("publish")).toContain(`environment: ${PUBLISH_ENVIRONMENT}\n`);
  });

  it("pins every action, keeps no token on disk and always deletes the keychain", () => {
    const uses = workflow.match(/uses: .+/g);
    for (const line of uses) expect(line).toMatch(/^uses: [\w-]+\/[\w-]+@[0-9a-f]{40} # v[\d.]+$/);
    const checkouts = uses.filter((line) => line.includes("actions/checkout@")).length;
    expect(workflow.match(/persist-credentials: false/g)).toHaveLength(checkouts);
    expect(workflow).toMatch(
      /if: always\(\) && steps\.keychain\.outcome != 'skipped'\n +run: node gg-app\/scripts\/mac-release\.mjs lock\n/,
    );
    expect(workflow).not.toMatch(/self-hosted|cache: (?!false)/);
  });
});
