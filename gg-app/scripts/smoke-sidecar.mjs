// Cross-OS distribution smoke test: spawn the BUNDLED node runtime running the
// BUNDLED daemon, wait for the GG_APP_LISTENING handshake, create a session
// (POST /session), hit /state for that session, then terminate and assert a
// clean shutdown. Proves the per-platform runtime + single-file bundle + copied
// native deps (sharp, and dictation's speech engine) actually load on this OS,
// bundled default skills are present, the shared-daemon session protocol works
// in the bundle, and GET /dictation answers without downloading anything.
//
// Run AFTER `stage:node` + `bundle:sidecar`. Exits non-zero on any failure so
// it can gate CI.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { stageRoot } from "./kleio/stage.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [layout, path, ...extra] = process.argv.slice(2);
const folder = path && resolve(path);
if (
  layout &&
  (!["--mac-contents", "--host-code"].includes(layout) ||
    process.platform !== "darwin" ||
    !folder ||
    extra.length)
) {
  fail("expected --mac-contents <Contents> or --host-code <directory>");
}
if (layout) {
  // A relocated smoke must never inherit a real profile, login settings or a developer PATH.
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "kleio-packaged-")));
  if (scratch.startsWith(`${userInfo().homedir}/`))
    fail("use a disposable TMPDIR outside the login home");
  process.chdir(scratch);
  process.env = {
    HOME: scratch,
    USERPROFILE: scratch,
    CFFIXED_USER_HOME: scratch,
    TMPDIR: scratch,
    KLEIO_DEV_SESSION: "1",
    KLEIO_HOST_HOME: join(scratch, "host"),
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: "en_US.UTF-8",
    npm_config_offline: "true",
    HF_HUB_OFFLINE: "1",
  };
}
const contents = layout === "--mac-contents";
const srcTauri = layout
  ? resolve(folder, contents ? "Resources" : ".")
  : stageRoot(join(here, "..", "src-tauri"));
const binDir = join(srcTauri, "binaries");
const sidecar = join(srcTauri, "sidecar", "app-sidecar.mjs");
const complianceSkill = join(srcTauri, "sidecar", "skills", "compliance-guard", "SKILL.md");

function fail(msg) {
  console.error(`SMOKE FAIL: ${msg}`);
  process.exit(1);
}

/** Locate the staged ggnode binary (named with the host target triple). */
function nodeBin() {
  if (layout) {
    const packaged = resolve(folder, contents ? "MacOS" : "bin", "ggnode");
    if (!existsSync(packaged)) fail("packaged ggnode missing");
    return packaged;
  }
  const triple = execFileSync("rustc", ["--print", "host-tuple"], {
    encoding: "utf8",
  }).trim();
  const ext = process.platform === "win32" ? ".exe" : "";
  const expected = join(binDir, `ggnode-${triple}${ext}`);
  if (existsSync(expected)) return expected;
  // Fallback: any ggnode-* in the binaries dir.
  const found = existsSync(binDir)
    ? readdirSync(binDir).find((f) => f.startsWith("ggnode-"))
    : undefined;
  if (found) return join(binDir, found);
  fail(`staged node not found (looked for ${expected})`);
  return "";
}

/**
 * TS/JS diagnostics resolve these packages by physical path and spawn the
 * language server with the bundled Node runtime. A bundle-load smoke cannot
 * detect their absence because neither package is imported by the sidecar.
 */
function smokeTypescriptLanguageServer(node) {
  const languageServer = join(
    srcTauri,
    "sidecar",
    "node_modules",
    "typescript-language-server",
    "lib",
    "cli.mjs",
  );
  const tsserver = join(srcTauri, "sidecar", "node_modules", "typescript", "lib", "tsserver.js");
  if (!existsSync(languageServer))
    fail(`bundled TypeScript language server missing: ${languageServer}`);
  if (!existsSync(tsserver)) fail(`bundled tsserver missing: ${tsserver}`);

  const version = execFileSync(node, [languageServer, "--version"], { encoding: "utf8" }).trim();
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    fail(`bundled TypeScript language server returned invalid version: ${version}`);
  }
  console.log(`smoke: bundled TypeScript language server starts cleanly (${version})`);
}

/** The engine loads TypeScript on first use, so a broken copy no longer stops it starting. */
function smokeTypescriptOnDemand(node) {
  const atLaunch = /(?:\bfrom|\bimport)\s*["']typescript["']/;
  if (atLaunch.test(readFileSync(sidecar, "utf8")))
    fail("the sidecar imports TypeScript at launch");
  const probe = `
    const require = process.getBuiltinModule("module").createRequire(${JSON.stringify(sidecar)});
    const { config } = require("typescript").parseConfigFileTextToJson("tsconfig.json", "{/**/}");
    console.log(JSON.stringify([config, require.resolve("typescript")]));`;
  const [config, from] = JSON.parse(execFileSync(node, ["-e", probe], { encoding: "utf8" }));
  const bundled = realpathSync(join(srcTauri, "sidecar", "node_modules", "typescript")) + sep;
  if (!config || !from.startsWith(bundled))
    fail(`TypeScript did not load from the bundle: ${from}`);
  console.log("smoke: bundled TypeScript loads on demand, not at launch");
}

/** source_path also spawns a copied CLI that esbuild cannot discover. */
function smokeOpenSrc(node) {
  const bin = join(srcTauri, "sidecar", "node_modules", "opensrc", "bin", "opensrc.js");
  if (!existsSync(bin)) fail(`bundled opensrc missing: ${bin}`);
  const help = execFileSync(node, [bin, "--help"], { encoding: "utf8" });
  if (!help.includes("Fetch source code for packages")) {
    fail("bundled opensrc did not return its CLI help");
  }
  console.log("smoke: bundled opensrc starts cleanly");
}

/**
 * Motion mode runs HyperFrames through its own launcher, which resolves the
 * copied CLI from the sidecar's node_modules. Neither is imported by the
 * bundle, so a packaging slip would only surface when a user starts a video.
 */
function smokeMotionBundle(node) {
  const motion = join(srcTauri, "sidecar", "motion");
  for (const rel of [
    "plugin.json",
    join("skills", "motion", "SKILL.md"),
    join("skills", "brand-kit", "SKILL.md"),
    join("skills", "source-ingest", "SKILL.md"),
    join("references", "runtime", "minimal-composition.md"),
    join("references", "build-sheet.md"),
    join("assets", "sfx", "sfx-analysis.md"),
  ]) {
    if (!existsSync(join(motion, rel))) fail(`bundled Motion file missing: ${rel}`);
  }
  const skillNames = readdirSync(join(motion, "skills")).sort();
  if (
    JSON.stringify(skillNames) !==
    JSON.stringify([
      "app-walkthrough",
      "before-after",
      "brand-kit",
      "dev-tool-video",
      "launch-video",
      "match-reference",
      "motion",
      "source-ingest",
      "website-video",
    ])
  ) {
    fail(`unexpected Motion skill catalog: ${skillNames.join(", ")}`);
  }
  if (existsSync(join(motion, "guidance")) || existsSync(join(motion, "references", "authoring"))) {
    fail("obsolete guidance or After Effects authoring material leaked into the runtime bundle");
  }
  const music = join(motion, "assets", "music");
  const tracks = readdirSync(music).filter((name) => name.endsWith(".mp3"));
  if (tracks.length === 0) fail("shared Motion music is missing");
  for (const track of tracks) {
    if (!existsSync(join(music, "cues", track.replace(/\.mp3$/, ".music-cues.json"))))
      fail(`missing music cue map: ${track}`);
  }
  const { version } = JSON.parse(readFileSync(join(motion, "plugin.json"), "utf8"));
  const launcher = join(motion, "bin", "hyperframes.mjs");
  const reported = execFileSync(node, [launcher, "--version"], { encoding: "utf8" }).trim();
  if (reported !== version) {
    fail(`bundled HyperFrames CLI reports ${reported}, Motion skills expect ${version}`);
  }
  console.log(`smoke: bundled HyperFrames ${reported} starts through the Motion launcher`);

  const motionGate = spawnSync(node, [join(motion, "bin", "motion-check.mjs")], {
    encoding: "utf8",
    timeout: 10_000,
  });
  if (motionGate.status !== 1 || !motionGate.stderr?.includes("usage: motion-check.mjs")) {
    fail("bundled motion verification gate failed to load or accepted missing evidence");
  }
  console.log("smoke: bundled motion verification gate rejects missing evidence");

  const blurStep = spawnSync(node, [join(motion, "bin", "motion-blur.mjs")], {
    encoding: "utf8",
    timeout: 10_000,
  });
  if (blurStep.status !== 1 || !blurStep.stderr?.includes("usage: motion-blur.mjs")) {
    fail("bundled motion-blur render step failed to load");
  }
  console.log("smoke: bundled motion-blur render step loads");

  for (const [script, usage] of [
    ["cues.mjs", "usage: cues.mjs"],
    ["reference-study.mjs", "usage: reference-study.mjs"],
    ["music-fit.mjs", "usage: music-fit.mjs"],
    ["flash-check.mjs", "usage: flash-check.mjs"],
  ]) {
    const helper = spawnSync(node, [join(motion, "bin", script)], {
      encoding: "utf8",
      timeout: 10_000,
    });
    // Some helpers print their usage as a JSON error on stdout, others on stderr.
    if (helper.status !== 1 || !`${helper.stdout}${helper.stderr}`.includes(usage)) {
      fail(`bundled ${script} failed to load`);
    }
  }
  console.log("smoke: bundled sound-cue export, reference study, music fit and flash check load");

  // The font library ships as plain files; a packaging filter dropping woff2
  // would silently fall back to generic fonts in every video.
  const fonts = JSON.parse(
    execFileSync(node, [join(motion, "bin", "fonts.mjs"), "list"], { encoding: "utf8" }),
  );
  const manifest = JSON.parse(readFileSync(join(motion, "fonts", "fonts.json"), "utf8"));
  for (const entry of manifest) {
    for (const file of entry.files) {
      if (!existsSync(join(motion, "fonts", entry.dir, file.file))) {
        fail(`bundled Motion font missing: ${entry.dir}/${file.file}`);
      }
    }
  }
  console.log(`smoke: ${fonts.families.length} bundled Motion font families present`);

  // 3D shots import this vendored Three.js through an importmap; a missing
  // addon would only surface as a blank canvas mid-render.
  const three = JSON.parse(readFileSync(join(motion, "vendor", "three", "three.json"), "utf8"));
  for (const rel of ["build/three.module.min.js", "build/three.core.min.js"]) {
    if (!existsSync(join(motion, "vendor", "three", rel))) fail(`bundled Three.js missing: ${rel}`);
  }
  for (const addon of three.addons) {
    if (!existsSync(join(motion, "vendor", "three", "addons", addon))) {
      fail(`bundled Three.js addon missing: ${addon}`);
    }
  }
  console.log(`smoke: bundled Three.js ${three.version} with ${three.addons.length} addon files`);

  // The style library is plain files the agent reads by path; check the
  // helper lists it and every entry it names actually shipped.
  const library = JSON.parse(
    execFileSync(node, [join(motion, "bin", "library.mjs"), "list"], { encoding: "utf8" }),
  );
  if (!library.ok) fail(`Motion style library failed to list: ${library.error}`);
  for (const entry of [...library.looks, ...library.pieces]) {
    if (!existsSync(entry.preview)) fail(`style library preview missing: ${entry.id}`);
  }
  for (const piece of library.pieces) {
    const source = join(motion, "library", "pieces", piece.id, "piece.html");
    if (!existsSync(source)) fail(`style library piece missing: ${piece.id}`);
  }
  // Kit pieces call the move kit, which `library.mjs add` copies from here.
  if (!existsSync(join(motion, "library", "kit", "moves.js"))) {
    fail("bundled Motion move kit missing: library/kit/moves.js");
  }
  console.log(
    `smoke: style library with ${library.looks.length} looks, ${library.pieces.length} pieces and the move kit`,
  );
}

/** Bash executes through SRT's copied physical CLI; bundling it is load-bearing. */
function smokeSandboxRuntime(node) {
  const bin = join(
    srcTauri,
    "sidecar",
    "node_modules",
    "@anthropic-ai",
    "sandbox-runtime",
    "dist",
    "cli.js",
  );
  if (!existsSync(bin)) fail(`bundled sandbox runtime missing: ${bin}`);
  const help = execFileSync(node, [bin, "--help"], { encoding: "utf8" });
  if (!help.includes("sandbox")) fail("bundled sandbox runtime did not return its CLI help");
  console.log("smoke: bundled sandbox runtime starts cleanly");
}

/**
 * Dictation's speech engine: transformers.js and onnxruntime-node, imported by
 * the bundled node from the bundle's own node_modules, as the sidecar does for
 * the first recording. onnxruntime-node loads its native library at import, so
 * a missing or wrong-platform binary fails here rather than on a user's first
 * clip. (onnxruntime-node has no build for macOS on Intel; such a leg would
 * fail here, and that is reported, not skipped.)
 */
function smokeSpeechEngine(node) {
  const sidecarDir = join(srcTauri, "sidecar");
  const probe = [
    "const t = await import('@huggingface/transformers');",
    "const ort = await import('onnxruntime-node');",
    "console.log(JSON.stringify({",
    "  pipeline: typeof t.pipeline,",
    "  session: typeof ort.InferenceSession?.create,",
    "  from: [import.meta.resolve('@huggingface/transformers'), import.meta.resolve('onnxruntime-node')],",
    "}));",
  ].join("\n");
  const run = spawnSync(node, ["--input-type=module", "-e", probe], {
    cwd: sidecarDir,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (run.status !== 0) {
    fail(
      `bundled speech engine did not load: ${(run.stderr || run.error?.message || "").trim().slice(0, 600)}`,
    );
  }
  let seen;
  try {
    seen = JSON.parse(run.stdout.trim().split("\n").pop() ?? "");
  } catch {
    fail(`bundled speech engine probe printed no result: ${run.stdout.slice(0, 300)}`);
  }
  if (seen.pipeline !== "function" || seen.session !== "function") {
    fail(`bundled speech engine is incomplete: ${JSON.stringify(seen)}`);
  }
  // Loaded from the bundle, not a node_modules further up (a dev checkout has one).
  const bundled = `${pathToFileURL(join(sidecarDir, "node_modules")).href}/`;
  const outside = seen.from.filter((url) => !url.toLowerCase().startsWith(bundled.toLowerCase()));
  if (outside.length > 0) fail(`speech engine resolved outside the bundle: ${outside.join(", ")}`);
  console.log("smoke: bundled speech engine (transformers.js + onnxruntime-node) loads");
}

/**
 * Payload gate: bundle-sidecar strips dev-only weight after copying the
 * dependency tree (source maps; onnxruntime-web's browser wasm/webgl/webgpu
 * payloads, which the Node exports map never resolves). If either returns,
 * ~120 MB of dead files ships in every desktop build unnoticed.
 */
function smokeLeanPayload() {
  const nodeModules = join(srcTauri, "sidecar", "node_modules");
  const files = existsSync(nodeModules)
    ? readdirSync(nodeModules, { recursive: true }).filter((f) => {
        const base = basename(String(f));
        return (
          base.endsWith(".map") || (String(f).includes("onnxruntime-web") && base.endsWith(".wasm"))
        );
      })
    : [];
  if (files.length > 0) {
    fail(`bundled payload carries pruned file types (first 3: ${files.slice(0, 3).join(", ")})`);
  }
  console.log("smoke: bundled payload is lean (no source maps, no browser onnx wasm)");
}

function smokeMacLayout(node) {
  const dir = dirname(sidecar);
  const run = (args) =>
    execFileSync(node, args, { cwd: dir, encoding: "utf8", timeout: 30_000 }).trim();
  const probe = `
    import sharp from "sharp";
    const png = await sharp({create:{width:1,height:1,channels:3,background:"red"}}).png().toBuffer();
    if ((await sharp(png).metadata()).format !== "png") throw Error("sharp round trip failed");
    if (process.versions.modules !== "127") throw Error("unexpected Node ABI");
    console.log(import.meta.resolve("sharp"));`;
  if (
    !run(["--input-type=module", "-e", probe]).startsWith(
      pathToFileURL(join(dir, "node_modules") + "/").href,
    )
  )
    fail("sharp was loaded outside the sidecar");
  const cli = join(srcTauri, contents ? "host" : ".", "dist/cli.js");
  if (run([cli, "schema"]) !== "authority-v2") fail("unexpected packaged host schema");
  console.log("smoke: packaged host schema, Node ABI and local sharp round trip passed");
}

async function main() {
  if (!existsSync(sidecar)) fail(`bundled sidecar missing: ${sidecar}`);
  if (!existsSync(complianceSkill))
    fail(`bundled compliance-guard skill missing: ${complianceSkill}`);
  const node = nodeBin();
  console.log(`smoke: ${node} ${sidecar}`);

  if (layout) smokeMacLayout(node);
  smokeTypescriptLanguageServer(node);
  smokeTypescriptOnDemand(node);
  smokeOpenSrc(node);
  smokeSandboxRuntime(node);
  smokeMotionBundle(node);
  smokeSpeechEngine(node);
  smokeLeanPayload();

  const child = spawn(node, [sidecar], {
    env: { ...process.env, GG_APP_PORT: "0", GG_APP_CWD: process.cwd() },
    stdio: ["ignore", "pipe", "pipe"],
  });

  // The sidecar is boot-tolerant: with no credentials it no longer fatals, it
  // boots logged-out and binds a port so the login endpoints are reachable. So
  // on credential-less CI we now reach the GG_APP_LISTENING handshake and
  // exercise /state below — proving the bundled runtime + single-file bundle +
  // native deps (sharp) loaded on this OS. (Older bundles fataled with "Not
  // logged in" instead; that's still accepted as a legacy pass.)
  //
  // Timeout is generous (120s): session.initialize() may connect user MCP
  // servers via `npx -y …` with a 30s connect timeout, and a cold npx cache on
  // a fresh CI runner can take the full 30s before MCP fails gracefully and
  // boot continues to server.listen(). 120s clears it with margin.
  const LOADED_BUT_UNAUTHED = Symbol("loaded-but-unauthed");

  const handshake = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for GG_APP_LISTENING")),
      120000,
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d.toString();
      const m = out.match(/GG_APP_LISTENING (\d+) (\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ port: Number(m[1]), token: m[2] });
      }
    });
    child.stderr.on("data", (d) => {
      err += d.toString();
      process.stderr.write(d);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (/Not logged in to any provider/.test(err)) {
        resolve(LOADED_BUT_UNAUTHED);
      } else {
        reject(new Error(`sidecar exited early (code ${code})`));
      }
    });
  }).catch((err) => {
    child.kill("SIGKILL");
    fail(err.message);
  });

  if (handshake === LOADED_BUT_UNAUTHED) {
    if (layout) fail("packaged daemon did not reach the session protocol");
    console.log("smoke: bundle loaded cleanly (sidecar reached auth check; no credentials on CI)");
    console.log("SMOKE PASS");
    process.exit(0);
  }
  const { port, token } = handshake;

  // The daemon holds sessions as in-process objects keyed by id. Create one
  // (POST /session), then read its /state via the `x-gg-session` header — the
  // same protocol the Rust shell uses. This proves both the bundle loads AND
  // the session multiplexing works on this OS.
  let sessionId;
  try {
    const mk = await fetch(`http://127.0.0.1:${port}/session`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gg-token": token },
      body: JSON.stringify({ cwd: process.cwd() }),
    });
    if (mk.status !== 200) {
      child.kill("SIGKILL");
      fail(`POST /session returned ${mk.status}`);
    }
    sessionId = (await mk.json()).sessionId;
    if (!sessionId) {
      child.kill("SIGKILL");
      fail(`POST /session returned no sessionId`);
    }
  } catch (err) {
    child.kill("SIGKILL");
    fail(`POST /session failed: ${err.message}`);
  }

  // /state must answer 200 with a JSON body carrying a `ready` field.
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/state`, {
      headers: { "x-gg-session": sessionId, "x-gg-token": token },
    });
  } catch (err) {
    child.kill("SIGKILL");
    fail(`GET /state failed: ${err.message}`);
  }
  if (res.status !== 200) {
    child.kill("SIGKILL");
    fail(`GET /state returned ${res.status}`);
  }
  const body = await res.json();
  if (layout && body.ready !== true) {
    child.kill("SIGKILL");
    fail("packaged session not ready");
  }
  if (!("ready" in body)) {
    child.kill("SIGKILL");
    fail(`/state body missing "ready": ${JSON.stringify(body)}`);
  }
  console.log(`smoke: session ${sessionId.slice(0, 8)} /state 200 ready=${body.ready}`);

  // Dictation's speech model: a few file stats, never a download. A fresh
  // runner has no model (absent); a machine that already has it, ready.
  try {
    const r = await fetch(`http://127.0.0.1:${port}/dictation`, {
      headers: { "x-gg-token": token },
    });
    const d = await r.json().catch(() => ({}));
    const known = d.state === "absent" || d.state === "ready";
    if (r.status !== 200 || !known || !Number.isSafeInteger(d.bytes) || d.bytes <= 0) {
      child.kill("SIGKILL");
      fail(`GET /dictation returned ${r.status}: ${JSON.stringify(d)}`);
    }
    console.log(`smoke: GET /dictation ${d.state} (model ${Math.round(d.bytes / 1e6)} MB)`);
  } catch (err) {
    child.kill("SIGKILL");
    fail(`GET /dictation failed: ${err.message}`);
  }

  // A Motion session must build from the packaged bundle (skills + prompt).
  const motionCwd = mkdtempSync(join(tmpdir(), "gg-smoke-motion-"));
  try {
    const mk = await fetch(`http://127.0.0.1:${port}/session`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gg-token": token },
      body: JSON.stringify({ mode: "motion", cwd: join(motionCwd, "GG Motion") }),
    });
    const created = await mk.json().catch(() => ({}));
    if (mk.status !== 200 || !created.sessionId) {
      child.kill("SIGKILL");
      fail(`POST /session (motion) returned ${mk.status}: ${JSON.stringify(created)}`);
    }
    console.log(`smoke: motion session ${created.sessionId.slice(0, 8)} created`);
  } catch (err) {
    child.kill("SIGKILL");
    fail(`POST /session (motion) failed: ${err.message}`);
  }

  // Clean shutdown: SIGTERM (SIGKILL fallback on Windows) and wait for exit.
  const exited = new Promise((resolve) => child.on("exit", resolve));
  child.kill(process.platform === "win32" ? "SIGKILL" : "SIGTERM");
  const exitTimer = setTimeout(() => child.kill("SIGKILL"), 8000);
  const code = await exited;
  clearTimeout(exitTimer);
  // installTerminationHandlers exits with 128 + SIGTERM after teardown.
  if (layout && code !== 143) fail(`unexpected daemon shutdown (${code})`);

  console.log("SMOKE PASS");
  process.exit(0);
}

main().catch((err) => fail(err.message));
