import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { isolatedEnvironment } from "./consumer-contract.mjs";
import { CANONICAL_PACKAGES } from "./identity-audit.mjs";

const WORKFLOW = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

// The test job skips macOS on pull requests and the verify job has none, since
// the macOS runner shortage that began on 30 November 2026.
const OS_MATRICES = [
  `\${{ fromJSON(github.event_name == 'pull_request' && '["ubuntu-latest", "windows-latest"]' || '["ubuntu-latest", "macos-latest", "windows-latest"]') }}`,
  "[ubuntu-latest, windows-latest]",
  "[ubuntu-latest, macos-latest, windows-latest]",
];

// Focused source invariants, deliberately not presented as full YAML/schema validation.
function workflowInvariants(source) {
  const code = source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  assert.doesNotMatch(
    code,
    /continue-on-error|secrets:|write-all|:\s*write\b|self-hosted|pull_request_target|workflow_run|upload-artifact|environment:|\btoken\s*:|exclude:|include:|uses:.*(?:actions\/cache@|\/ci\.yml)/,
  );
  assert.doesNotMatch(code, /\|\|\s*true|^ {4}if:/m, "no-masked-or-skipped-required-jobs");
  assert.match(code, /permissions:\n {2}contents: read\n/);
  assert.equal((code.match(/permissions:/g) ?? []).length, 1);
  assert.match(code, /push:\n {4}branches: \[main\]\n {2}pull_request:\n {4}branches: \[main\]/);
  assert.match(
    code,
    /\n {2}workflow_dispatch:\n {2}schedule:\n {4}- cron: "17 6 \* \* \*"\n/,
    "daily-run",
  );
  assert.match(
    code,
    /group: \$\{\{ github.workflow \}\}-\$\{\{ github.head_ref \|\| github.run_id \}\}/,
  );
  assert.match(code, /cancel-in-progress: true/);
  assert.doesNotMatch(code, /workflow_call:|inputs/, "no-reusable-inputs");
  const jobs = code.slice(code.indexOf("\njobs:\n") + 7);
  assert.deepEqual(
    [...jobs.matchAll(/^ {2}([\w-]+):$/gm)].map((match) => match[1]),
    ["test", "verify", "app"],
    "three-blocking-jobs-only",
  );
  const sections = [
    jobs.slice(0, jobs.indexOf("\n  verify:")),
    jobs.slice(jobs.indexOf("\n  verify:"), jobs.indexOf("\n  app:")),
    jobs.slice(jobs.indexOf("\n  app:")),
  ];
  const trustedTests =
    'node --test "$KLEIO_CONTROL_ROOT/scripts/identity-audit.test.mjs" "$KLEIO_CONTROL_ROOT/scripts/consumer-contract.test.mjs" "$KLEIO_CONTROL_ROOT/scripts/verify-ci-candidate.test.mjs"';
  // Both apt-get steps share this wrapper, so a slow mirror can't hold a job.
  const aptGet = [
    "apt_get() {",
    "limit=$1",
    "shift",
    "for try in 1 2 3; do",
    'if sudo timeout -k 20s "$limit" apt-get -o Acquire::Retries=3 \\',
    '-o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 "$@"; then',
    "return 0",
    "fi",
    'echo "::warning::apt-get $1 failed or ran past $limit (try $try of 3)"',
    "sudo dpkg --configure -a",
    "sleep 10",
    "done",
    "return 1",
    "}",
  ];
  const setup = [
    "node scripts/verify-ci-candidate.mjs materialize",
    "pnpm install --frozen-lockfile",
    "pnpm verify:versions\npnpm -r build",
  ];
  const runs = [
    [
      ...setup,
      [
        ...aptGet,
        "if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then",
        'case "$RUNNER_OS" in',
        "Linux)",
        "apt_get 2m update",
        "apt_get 4m install -y --no-install-recommends ffmpeg",
        ";;",
        "macOS) HOMEBREW_NO_AUTO_UPDATE=1 brew install ffmpeg ;;",
        "Windows) choco install ffmpeg --version=8.0.1 -y --no-progress ;;",
        '*) echo "Unsupported media-test runner: $RUNNER_OS" >&2; exit 1 ;;',
        "esac",
        "fi",
        "ffmpeg -version",
        "ffprobe -version",
      ].join("\n"),
      "pnpm -r --workspace-concurrency=1 test",
      "node packages/ggcoder/dist/cli.js --help\nnode packages/ggcoder/dist/cli.js --version",
    ],
    [
      ...setup,
      trustedTests,
      'node "$KLEIO_CONTROL_ROOT/scripts/consumer-contract.mjs" --sha "$KLEIO_CI_SHA" --root . --registry-read',
      "node bench/size-gate.mjs --only dist:ggcoder\nnode bench/startup-gate.mjs",
      "pnpm -r check",
      "pnpm audit:identity\npnpm audit:identity:packed\npnpm lint\npnpm format:check",
    ],
    [
      "node scripts/verify-ci-candidate.mjs materialize",
      "node --test scripts/check-link-locks.test.mjs\nnode scripts/check-link-locks.mjs",
      "cargo fmt --check\ncargo clippy --locked --all-targets --features host -- -D warnings\ncargo test --locked --features host",
      [
        ...aptGet,
        "apt_get 2m update",
        "apt_get 4m install -y libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev patchelf libayatana-appindicator3-dev",
      ].join("\n"),
      "pnpm install --frozen-lockfile",
      "pnpm --filter @kleio/coder... build",
      "pnpm --filter @kleio/host build\ncargo test --locked --features host --manifest-path packages/kleio-link/Cargo.toml --test end_to_end -- --ignored",
      "pnpm --filter gg-app stage:node\npnpm --filter gg-app bundle:sidecar",
      "node gg-app/scripts/smoke-sidecar.mjs",
      "node bench/size-gate.mjs --only sidecar",
      "pnpm --filter gg-app build\nnode bench/size-gate.mjs --only frontend:initial",
      "pnpm --filter gg-app test",
      "node gg-app/scripts/stage-host.mjs --link-bin packages/kleio-link/target/debug/kleio-link-host --no-capture",
      "cargo test",
      "pnpm smoke:packaged",
    ],
  ];
  sections.forEach((section, index) => {
    const isApp = index === 2;
    // The test and verify jobs budget 30 minutes: on a slow Windows runner test
    // takes ~15 min and verify ~18 min (as one job they reached ~29.5). The app
    // jobs budget 45: the Windows leg builds an MSI, and a cold Rust cache took
    // it past 30.
    assert.ok(section.includes(`timeout-minutes: ${[30, 30, 45][index]}`), "existing-budget");
    assert.match(section, /runs-on: \$\{\{ matrix.os \}\}/);
    assert.match(section, /fail-fast: false/);
    assert.deepEqual(
      [...section.matchAll(/^ {8}os: (.+)$/gm)].map((m) => m[1]),
      [OS_MATRICES[index]],
      "os-matrix",
    );
    assert.ok(
      section.includes(
        'shell: node "${{ github.workspace }}/control/scripts/verify-ci-candidate.mjs" shell bash {0}',
      ),
      "trusted-bash-wrapper",
    );
    assert.ok(
      section.includes(
        "ref: ${{ github.sha }}\n          persist-credentials: false\n          fetch-depth: 0\n          path: control",
      ),
      "pinned-credential-free-control",
    );
    assert.ok(section.includes("cache: pnpm\n"), "pnpm-store-cache");
    assert.match(section, /cache-dependency-path: subject\/pnpm-lock.yaml/);
    assert.ok(
      section.includes(
        "package_json_file: subject/package.json\n          cache: false\n          cache_dependency_path: subject/pnpm-lock.yaml",
      ),
      "pnpm-setup-cache-and-subject",
    );
    assert.deepEqual(
      [...section.matchAll(/working-directory: (.+)/g)].map((m) => m[1]),
      isApp
        ? [
            "subject",
            "control",
            "subject/packages/kleio-link",
            "subject/gg-app/src-tauri",
            "subject/gg-app",
          ]
        : ["subject", "control"],
      "subject-working-directories",
    );
    assert.deepEqual(
      [...section.matchAll(/^ {8}if: (.+)/gm)].map((m) => m[1]),
      isApp ? ["runner.os == 'Linux'", "runner.os == 'Windows'"] : [],
      "no-skipped-checks",
    );
    const actual = [...section.matchAll(/^ {8}run: (.+)(?:\n((?: {10}.*(?:\n|$))*))?/gm)].map(
      (m) =>
        m[1] === "|"
          ? m[2]
              .trim()
              .split("\n")
              .map((line) => line.trim())
              .join("\n")
          : m[1],
    );
    assert.deepEqual(actual, runs[index], "all-existing-commands-and-new-gates");
    assert.equal((section.match(/^ {8}shell: /gm) ?? []).length, 2, "no-wrapper-bypass");
    assert.ok(
      section.indexOf("materialize") < section.indexOf("pnpm/action-setup"),
      "verify-before-install",
    );
    assert.ok(
      isApp
        ? section.includes("node-version: 22.x")
        : section.includes("node: [22.x]") && section.includes("node-version: ${{ matrix.node }}"),
      "node-22",
    );
  });
  assert.ok(sections[0].includes("name: ${{ matrix.os }} · node ${{ matrix.node }}"));
  assert.ok(sections[1].includes("name: verify · ${{ matrix.os }} · node ${{ matrix.node }}"));
  assert.ok(sections[2].includes("name: app · ${{ matrix.os }}"));
  assert.ok(
    sections[2].includes(
      "workspaces: |\n            subject/gg-app/src-tauri\n            subject/packages/kleio-link\n",
    ),
    "rust-cache-workspaces",
  );
}

test("CI keeps its blocking executions (seven per PR, eight on main), a pinned checkout, budgets and caches", () =>
  workflowInvariants(WORKFLOW));
test("focused CI regression checks reject meaningful workflow mutations", () => {
  const consumerStep =
    '      - name: Packed public consumer contracts\n        run: node "$KLEIO_CONTROL_ROOT/scripts/consumer-contract.mjs" --sha "$KLEIO_CI_SHA" --root . --registry-read\n';
  const packagedStep =
    "      - name: Packaged app smoke (MSI build + launch)\n        if: runner.os == 'Windows'\n        working-directory: subject/gg-app\n        run: pnpm smoke:packaged\n";
  for (const [before, after] of [
    [consumerStep, ""],
    [
      "- name: Packed public consumer contracts",
      "- name: Packed public consumer contracts\n        if: false",
    ],
    ["--root . --registry-read", "--root . --registry-read || true"],
    [
      "- name: Packed public consumer contracts",
      "- name: Packed public consumer contracts\n        continue-on-error: true",
    ],
    ['--sha "$KLEIO_CI_SHA" --root', '--sha "$GITHUB_SHA" --root'],
    [packagedStep, ""],
    ["if: runner.os == 'Windows'", "if: runner.os == 'Windows' && false"],
    ["run: pnpm smoke:packaged", "run: pnpm smoke:packaged || true"],
    ["run: pnpm smoke:packaged", "continue-on-error: true\n        run: pnpm smoke:packaged"],
    ["  app:\n", "  app:\n    if: false\n"],
    ["  test:\n", "  test:\n    if: false\n"],
    ["  verify:\n", "  verify:\n    if: false\n"],
    ["ubuntu-latest, macos-latest, windows-latest", "ubuntu-latest, macos-latest"],
    ['    - cron: "17 6 * * *"\n', ""],
    ["os: [ubuntu-latest, windows-latest]", "os: [ubuntu-latest]"],
    ["os: [ubuntu-latest, windows-latest]", "os: [ubuntu-latest, macos-latest, windows-latest]"],
    [`'["ubuntu-latest", "windows-latest"]'`, `'["ubuntu-latest"]'`],
    [
      `'["ubuntu-latest", "macos-latest", "windows-latest"]'`,
      `'["ubuntu-latest", "windows-latest"]'`,
    ],
    ["github.event_name == 'pull_request'", "github.event_name == 'push'"],
    ["pnpm -r check", "echo removed"],
    ["pnpm -r check", "pnpm -r check || true"],
    ["pnpm -r --workspace-concurrency=1 test", "pnpm -r --workspace-concurrency=1 test || true"],
    ["pnpm -r --workspace-concurrency=1 test", "pnpm -r test"],
    ["timeout-minutes: 30", "timeout-minutes: 60"],
    ["timeout-minutes: 45", "timeout-minutes: 60"],
    ['sudo timeout -k 20s "$limit" apt-get', "sudo apt-get"],
    ["fail-fast: false", "fail-fast: true"],
    ["ref: ${{ github.sha }}", "ref: main"],
    ["persist-credentials: false", "persist-credentials: true"],
    ["contents: read", "contents: write"],
    ["  contents: read", "  contents: read\nsecrets: inherit"],
    ["cache: pnpm\n", "cache: ''\n"],
    ["            subject/packages/kleio-link\n", ""],
    ["    branches: [main]\n", "    branches: [main]\n  workflow_call:\n    inputs: {}\n"],
    ["working-directory: subject", "working-directory: control"],
    ["cache: false", "cache: true"],
    ["package_json_file: subject/package.json", "package_json_file: control/package.json"],
    ["run: cargo test", "continue-on-error: true\n        run: cargo test"],
  ]) {
    assert.ok(WORKFLOW.includes(before), before);
    assert.throws(() => workflowInvariants(WORKFLOW.replace(before, after)), undefined, before);
  }
  const noAppWindows = WORKFLOW.replace(
    /( {2}app:[\s\S]*?)ubuntu-latest, macos-latest, windows-latest/,
    "$1ubuntu-latest, macos-latest",
  );
  assert.notEqual(noAppWindows, WORKFLOW);
  assert.throws(() => workflowInvariants(noAppWindows));
  // Moving a gate back into `test` must fail too: the split keeps each job in budget.
  const consumerInTest = WORKFLOW.replace(consumerStep, "").replace(
    "      - name: Test framework packages\n",
    consumerStep + "\n      - name: Test framework packages\n",
  );
  assert.equal(consumerInTest.split(consumerStep).length, 2);
  assert.ok(consumerInTest.indexOf(consumerStep) < consumerInTest.indexOf("\n  verify:\n"));
  assert.throws(() => workflowInvariants(consumerInTest));
});
function checkout(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "kleio-ci-test-")));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const env = {
    ...isolatedEnvironment(join(home, "home")),
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@localhost",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@localhost",
    GIT_AUTHOR_DATE: "@1767225600 +0000",
    GIT_COMMITTER_DATE: "@1767225600 +0000",
  };
  const directory = join(home, "subject");
  const git = (args) => {
    const result = spawnSync(
      "git",
      ["-c", "core.hooksPath=" + join(home, "no-hooks"), "-C", directory, ...args],
      { env, encoding: "utf8", timeout: 30_000 },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const json = (value) => JSON.stringify(value, null, 2) + "\n";
  const files = new Map([
    ["package.json", json({ name: "fixture", scripts: { test: "node --test" } })],
  ]);
  for (const [path, name] of Object.entries(CANONICAL_PACKAGES))
    files.set(
      path + "/package.json",
      json({
        name,
        version: "5.66.2-kleio.1",
        exports: { ".": "./dist/index.js" },
        repository: { directory: path },
      }),
    );
  mkdirSync(directory);
  git(["init", "--quiet"]);
  for (const [path, content] of files) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), content);
  }
  git(["add", "--all"]);
  git(["commit", "--quiet", "-m", "fixture"]);
  return { home, env, directory, sha: git(["rev-parse", "HEAD"]) };
}

test("trusted shell checks HEAD and the working directory and propagates pipeline failure", (t) => {
  const f = checkout(t);
  const script = join(f.home, "step.sh");
  const checker = fileURLToPath(new URL("./verify-ci-candidate.mjs", import.meta.url));
  const env = { ...f.env, KLEIO_CI_ROOT: f.directory, KLEIO_CI_SHA: f.sha };
  writeFileSync(script, "node -e 'console.log(JSON.stringify(process.env))'\n");
  const invoke = (overrides = {}) =>
    spawnSync(process.execPath, [checker, "shell", "bash", script], {
      cwd: f.directory,
      env: { ...env, ...overrides },
      encoding: "utf8",
      timeout: 30_000,
    });
  const positive = invoke();
  assert.equal(positive.status, 0, positive.stderr);
  const child = JSON.parse(positive.stdout);
  assert.equal(child.GITHUB_WORKSPACE, f.directory);
  assert.equal(child.KLEIO_CONTROL_ROOT, fileURLToPath(new URL("../", import.meta.url)));
  const missing = invoke({ KLEIO_CI_SHA: "" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /missing-verified-checkout/);
  assert.equal(missing.stdout, "");
  const wrong = invoke({ KLEIO_CI_SHA: "f".repeat(40) });
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stderr, /execution-head-mismatch/);
  assert.equal(wrong.stdout, "");
  const outside = spawnSync(process.execPath, [checker, "shell", "bash", script], {
    cwd: f.home,
    env,
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.notEqual(outside.status, 0);
  assert.match(outside.stderr, /execution-directory-mismatch/);
  assert.equal(outside.stdout, "");
  writeFileSync(script, "false | cat\nprintf 'must-not-run'\n");
  const failed = invoke();
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /ci-child-failed/);
  assert.doesNotMatch(failed.stdout, /must-not-run/);

  // Real consumer CLI: valid local packages but missing their built export targets.
  writeFileSync(join(f.directory, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n");
  writeFileSync(
    script,
    'node "$KLEIO_CONTROL_ROOT/scripts/consumer-contract.mjs" --sha "$KLEIO_CI_SHA" --root .\nprintf must-not-run > consumer-success-marker\n',
  );
  const consumerFailure = invoke();
  assert.equal(consumerFailure.error, undefined);
  assert.equal(consumerFailure.status, 1, consumerFailure.stderr);
  assert.equal(existsSync(join(f.directory, "consumer-success-marker")), false);
  const reports = consumerFailure.stderr
    .trim()
    .split(/\r?\n(?=\{)/)
    .map(JSON.parse);
  assert.equal(reports.length, 2);
  assert.equal(reports[0].candidateSha, f.sha);
  assert.equal(reports[0].status, "failed");
  assert.equal(reports[0].outcomes.at(-1).reason, "missing-packed-target: dist/index.js");
  assert.deepEqual(reports[0].stages, {
    pack: "passed",
    population: "not-run",
    install: "failed",
    runtime: "not-run",
    declarations: "not-run",
    identity: "not-run",
  });
  assert.deepEqual(reports[1], { status: "rejected", reason: "ci-child-failed" });
});

test("verifier git calls carry safe.directory so a dropped global config cannot reject the pinned checkout", () => {
  const source = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "verify-ci-candidate.mjs"),
    "utf8",
  );
  // Hosted Windows runners own the workspace as BUILTIN\\Administrators; the only
  // safe.directory entry lives in the global config that isolatedEnvironment drops.
  assert.match(source, /"safe\.directory=\*",?\n\];/);
  // Per-invocation only: the verifier never writes git config anywhere.
  assert.doesNotMatch(source, /["']config["'],\s*["']--(global|system)["']/);
});
