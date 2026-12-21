import {
  watch,
  symlinkSync,
  realpathSync,
  openSync,
  closeSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { join, dirname, relative } from "node:path";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { check, json, owned, privateDir, save, stat } from "./common.mjs";
import { execute } from "./build.mjs";

export const packages = ["gg-ai", "gg-agent", "gg-core", "ggcoder", "kleio-host"];
export function affected(files) {
  const result = new Set();
  for (const file of files) {
    const [, pkg, leaf] = file.match(/^packages\/([^/]+)\/(.*)$/) ?? [];
    if (["pnpm-lock.yaml", "tsconfig.json", "package.json", "pnpm-workspace.yaml"].includes(file))
      return packages;
    if (file === "gg-app/package.json") result.add("kleio-host");
    if (
      !packages.includes(pkg) ||
      !(
        /^(src|assets)\//.test(leaf) ||
        /^(package\.json|tsconfig.*\.json|tsup\.config\.ts|kleio-version\.ts)$/.test(leaf)
      )
    )
      continue;
    result.add(pkg);
    if (pkg === "gg-ai") {
      result.add("gg-agent");
      result.add("gg-core");
    }
    if (pkg !== "kleio-host") result.add("ggcoder");
  }
  return packages.filter((p) => result.has(p));
}
export function dependencies(root) {
  for (const pkg of packages) {
    const dir = join(root, "packages", pkg);
    check(
      stat(join(dir, "node_modules/.bin/tsc")),
      `Missing TypeScript for ${pkg}. Restore workspace dependencies first.`,
    );
    for (const name of Object.keys(json(join(dir, "package.json")).dependencies ?? {}))
      check(
        stat(join(dir, "node_modules", name)),
        `Missing ${name} in ${pkg}. Restore dependencies first.`,
      );
  }
  for (const bin of ["vite", "tauri", "esbuild"])
    check(
      stat(join(root, "gg-app/node_modules/.bin", bin)),
      `Missing ${bin}. Restore workspace dependencies first.`,
    );
}
function link(source, path) {
  privateDir(dirname(path));
  if (!stat(path)) symlinkSync(source, path, "dir");
  check(
    realpathSync(path) === realpathSync(source),
    "Dependency link changed. Review the dev cache.",
  );
}
function inputs(path, h = createHash("sha256")) {
  const s = stat(path);
  h.update(path);
  if (s?.isDirectory()) for (const name of readdirSync(path).sort()) inputs(join(path, name), h);
  else if (s?.isFile()) h.update(readFileSync(path));
  return h;
}
function emittedFiles(dist) {
  owned(dist);
  const files = [];
  for (const name of readdirSync(dist, { recursive: true }).sort()) {
    const path = join(dist, name);
    if (stat(path)?.isDirectory()) {
      owned(path);
      continue;
    }
    const info = owned(path, false);
    check(
      /\.(?:[cm]?js|d\.[cm]?ts|map|json)$/.test(name),
      "Unexpected compiler output. Review the dev cache.",
    );
    files.push({
      name,
      ino: info.ino,
      digest: createHash("sha256").update(readFileSync(path)).digest("hex"),
    });
  }
  return files;
}
export function resetInactiveOutput(output, record) {
  const dist = join(output, "dist");
  if (!stat(dist)) return;
  owned(dist);
  if (!record?.files) {
    const prior = join(output, "unverified-dist");
    check(!stat(prior), "Interrupted emit. Review the inactive dev bank before reusing it.");
    renameSync(dist, prior);
    return;
  }
  const files = emittedFiles(dist);
  check(
    JSON.stringify(files) === JSON.stringify(record.files),
    "Changed compiler output. Review the inactive dev bank.",
  );
  // Only the previous compiler's unchanged, private output may be replaced by this emit.
  for (const file of files) {
    const path = join(dist, file.name);
    check(owned(path, false).ino === file.ino, "Compiler output changed during refresh.");
    unlinkSync(path);
  }
}
export function restartJobs(changed) {
  // Both long-running jobs execute the same bundled host CLI.
  if (changed.includes("kleio-host")) return ["sidecar", "host"];
  return changed.includes("ggcoder") ? ["sidecar"] : [];
}
// Each job alternates between two banks. A failed emit never changes the running paths.
export function backendCompiler({ root, slot, env, budget, stage, signal }) {
  dependencies(root);
  const current = {};
  return async (changed) => {
    const next = { ...current };
    const jobs = [];
    if (changed.includes("ggcoder")) jobs.push("sidecar");
    if (changed.includes("kleio-host")) jobs.push("host");
    for (const job of jobs) {
      const bank = privateDir(join(slot, `${job}-${current[job]?.bank === 0 ? 1 : 0}`));
      const paths = {};
      const previous = [];
      for (const pkg of job === "host" ? ["kleio-host"] : packages.slice(0, -1)) {
        const dir = join(root, "packages", pkg),
          output = privateDir(join(bank, pkg));
        const manifest = json(join(dir, "package.json"));
        const dist = join(output, "dist"),
          config = join(output, "build.json");
        const key = join(output, "inputs.json");
        const h = createHash("sha256").update(previous.join(":"));
        for (const file of [
          "src",
          "tsconfig.json",
          "tsconfig.build.json",
          "tsup.config.ts",
          "kleio-version.ts",
          "package.json",
        ])
          inputs(join(dir, file), h);
        for (const file of ["tsconfig.json", "pnpm-lock.yaml", "gg-app/package.json"])
          inputs(join(root, file), h);
        const digest = h.digest("hex");
        previous.push(digest);
        save(join(output, "package.json"), manifest);
        for (const name of Object.keys({
          ...manifest.dependencies,
          ...manifest.optionalDependencies,
        })) {
          if (name.startsWith("@kleio/")) continue;
          const dep = join(dir, "node_modules", name);
          if (stat(dep)) link(dep, join(output, "node_modules", name));
        }
        if (stat(join(dir, "assets"))) link(join(dir, "assets"), join(output, "assets"));
        const record = stat(key) ? json(key) : null;
        if (
          record?.digest === digest &&
          stat(join(dist, "index.js")) &&
          (pkg !== "kleio-host" || stat(join(output, "host.mjs")))
        )
          stage(`${pkg} cache hit`);
        else {
          budget();
          stage(`Compiling ${pkg}`);
          resetInactiveOutput(output, record);
          save(key, { files: [] });
          save(config, {
            extends: join(dir, pkg === "ggcoder" ? "tsconfig.build.json" : "tsconfig.json"),
            compilerOptions: {
              paths,
              outDir: dist,
              rootDir: join(dir, "src"),
              typeRoots: [join(dir, "node_modules/@types"), join(root, "node_modules/@types")],
              noEmitOnError: true,
            },
            exclude: [
              join(dir, "src/**/*.test.ts"),
              join(dir, "src/**/*.test.tsx"),
              join(dir, "src/**/__fixtures__/**"),
            ],
          });
          const log = openSync(join(slot, "typescript.log"), "a", 0o600);
          try {
            await execute(join(dir, "node_modules/.bin/tsc"), ["-p", config], {
              cwd: dir,
              env,
              signal,
              log,
            });
            if (pkg === "kleio-host")
              await execute(
                join(root, "gg-app/node_modules/.bin/esbuild"),
                [
                  join(dist, "cli.js"),
                  "--bundle",
                  "--platform=node",
                  "--format=esm",
                  `--define:__KLEIO_VERSION__=${JSON.stringify(json(join(root, "gg-app/package.json")).version)}`,
                  `--outfile=${join(output, "host.mjs")}`,
                ],
                { cwd: dir, env, signal, log },
              );
          } finally {
            closeSync(log);
          }
          save(key, { digest, files: emittedFiles(dist) });
        }
        link(output, join(bank, "node_modules", manifest.name));
        for (const [name, entry] of Object.entries(manifest.exports ?? {}))
          if (entry.types)
            paths[manifest.name + (name === "." ? "" : name.slice(1))] = [
              join(output, entry.types),
            ];
      }
      next[job] = {
        bank: current[job]?.bank === 0 ? 1 : 0,
        path:
          job === "host"
            ? join(bank, "kleio-host/host.mjs")
            : join(bank, "ggcoder/dist/app-sidecar.js"),
      };
    }
    return {
      jobs: restartJobs(changed),
      cli: next.host.path,
      sidecar: next.sidecar.path,
      commit: () => Object.assign(current, next),
    };
  };
}
function watchInputs(root) {
  const packageDirs = packages.map((p) => join(root, "packages", p));
  const trees = packageDirs
    .flatMap((dir) => ["src", "assets"].map((name) => join(dir, name)))
    .filter((dir) => stat(dir));
  const dirs = [root, join(root, "gg-app"), ...packageDirs, ...trees];
  function snapshot() {
    const files = new Map();
    for (const dir of dirs)
      for (const name of readdirSync(dir, { recursive: trees.includes(dir) })) {
        const file = join(dir, name),
          rel = relative(root, file).replaceAll("\\", "/");
        if (!affected([rel]).length) continue;
        const info = stat(file);
        if (info?.isFile()) files.set(rel, `${info.ino}:${info.size}:${info.ctimeMs}`);
      }
    return files;
  }
  return { dirs, trees, snapshot };
}
export function snapshotBackend(root) {
  return watchInputs(root).snapshot();
}
export function watchBackend({
  root,
  compile,
  probe,
  busy,
  restart,
  stage,
  signal,
  fatal,
  baseline,
}) {
  const { dirs, trees, snapshot } = watchInputs(root);
  const changes = new Set();
  let timer,
    running = false,
    closed = false;
  const watchers = [];
  async function drain() {
    if (running || closed) return;
    running = true;
    try {
      while (changes.size && !closed) {
        const work = [...changes];
        changes.clear();
        let output;
        try {
          output = await compile(work);
          if (closed) break;
          const pin = probe(output);
          check(typeof pin === "string" && pin.length > 0, "Missing probe result");
          for (let pending = false; !closed && (await busy()); pending = true) {
            if (!pending) stage("Backend ready; restart pending until current turn finishes.");
            await wait(1000, undefined, { signal });
          }
          if (closed || signal.aborted) break;
          if (changes.size || probe(output) !== pin) throw Error("Stale candidate");
        } catch {
          if (closed || signal.aborted) break;
          stage(
            output
              ? "Reload blocked: check host compatibility, activity and state. Keeping running jobs; save to retry."
              : "Compile failed; keeping last good backend. Check typescript.log and save again.",
          );
          const retry = changes.size > 0;
          for (const pkg of work) changes.add(pkg);
          if (retry) continue;
          break;
        }
        // A failed start after retirement is not a preflight refusal.
        if (!closed) {
          await restart(output);
          output.commit();
        }
      }
    } catch {
      if (!closed) fatal();
    } finally {
      running = false;
    }
  }
  let last = baseline ?? snapshot();
  function scan() {
    if (closed) return;
    try {
      const now = snapshot();
      const files = [...new Set([...last.keys(), ...now.keys()])].filter(
        (file) => now.get(file) !== last.get(file),
      );
      last = now;
      if (!files.length) return;
      affected(files).forEach((p) => changes.add(p));
      void drain();
    } catch {
      fatal();
    }
  }
  for (const dir of dirs) {
    const watcher = watch(dir, { recursive: trees.includes(dir), signal }, (_, file) => {
      if (!file || affected([relative(root, join(dir, file)).replaceAll("\\", "/")]).length) {
        clearTimeout(timer);
        timer = setTimeout(scan, 300);
      }
    });
    watcher.on("error", fatal);
    watchers.push(watcher);
  }
  // FSEvents can coalesce a rename with directory creation, including the first save.
  const rescan = setInterval(scan, 2000);
  scan();
  return async () => {
    closed = true;
    clearInterval(rescan);
    clearTimeout(timer);
    watchers.forEach((w) => w.close());
    while (running) await wait(50);
  };
}
