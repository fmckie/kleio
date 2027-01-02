import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { planAdoption } from "../ui-adoption.js";
import { UiRegistry } from "../ui-registry.js";
import { findServerProjectRoot } from "./project-root.js";
import { LSP_SERVER_CATALOG } from "./servers.js";

const spec = LSP_SERVER_CATALOG.find((server) => server.id === "typescript");
if (!spec) throw new Error("TypeScript server missing from catalog");
const typescript = spec;

describe("solution-aware TypeScript root", () => {
  let root: string;
  let project: string;
  let file: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "gg-lsp-solution-"));
    project = path.join(root, "core");
    file = path.join(project, "db.ts");
    await fs.mkdir(project);
    await fs.writeFile(path.join(project, "tsconfig.json"), "{}");
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it.each([
    ["tsconfig.json", "./core"],
    ["tsconfig.json", "./core/tsconfig.json"],
    ["jsconfig.json", "./core"],
  ])("accepts JSONC solution %s referencing %s", async (configName, reference) => {
    await fs.writeFile(
      path.join(root, configName),
      `{// solution\n"files": [], "references": [{"path": "${reference}"},],}`,
    );
    expect(await findServerProjectRoot(file, typescript, root)).toBe(root);
  });

  it.each([
    "{}",
    '{"references": []}',
    '{"references": [{"path": "./other"}]}',
    '{"references": [{"path": 1}]}',
    "not json",
  ])("keeps the nearest root for an unrelated/invalid config: %s", async (config) => {
    await fs.writeFile(path.join(root, "tsconfig.json"), config);
    expect(await findServerProjectRoot(file, typescript, root)).toBe(project);
  });

  it("uses the outer solution through an intermediate referenced project", async () => {
    const nested = path.join(project, "nested");
    await fs.mkdir(nested);
    await fs.writeFile(path.join(nested, "tsconfig.json"), "{}");
    await fs.writeFile(path.join(project, "tsconfig.json"), '{"references":[{"path":"./nested"}]}');
    await fs.writeFile(path.join(root, "tsconfig.json"), '{"references":[{"path":"./core"}]}');
    expect(await findServerProjectRoot(path.join(nested, "db.ts"), typescript, root)).toBe(root);
  });

  it("never widens beyond the session workspace or changes other languages", async () => {
    await fs.writeFile(path.join(root, "tsconfig.json"), '{"references":[{"path":"./core"}]}');
    expect(await findServerProjectRoot(file, typescript, project)).toBe(project);
    expect(await findServerProjectRoot(file, { ...typescript, id: "other" }, root)).toBe(project);
    expect(await findServerProjectRoot(file, typescript, path.join(root, "other"))).toBe(project);
  });

  it("bounds reads of oversized configs and respects cancellation", async () => {
    await fs.writeFile(path.join(root, "tsconfig.json"), " ".repeat(65 * 1024));
    expect(await findServerProjectRoot(file, typescript, root)).toBe(project);
    await fs.writeFile(path.join(root, "tsconfig.json"), '{"references":[{"path":"./core"}]}');
    expect(await findServerProjectRoot(file, typescript, root, AbortSignal.abort())).toBe(project);
  });
});

describe("TypeScript on demand", () => {
  const src = fileURLToPath(new URL("../../", import.meta.url));
  const realTypescript = JSON.stringify(createRequire(import.meta.url).resolve("typescript"));
  const working = `globalThis.loads = (globalThis.loads ?? 0) + 1; module.exports = require(${realTypescript});`;
  const component = {
    name: "card",
    type: "registry:ui",
    files: [
      {
        path: "/registry/card.tsx",
        content: `import { cn } from "@/lib/utils";\nexport const Card = () => cn("@/lib/utils");`,
      },
    ],
  };
  let dir: string;
  let app: string;
  let workspace: string;
  let entry: string;

  // Built like the packaged engine: one file, with TypeScript in the node_modules beside it.
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "gg-ts-on-demand-"));
    app = path.join(dir, "app");
    workspace = path.join(dir, "workspace");
    entry = path.join(workspace, "packages", "web", "page.ts");
    await fs.mkdir(path.dirname(entry), { recursive: true });
    await fs.writeFile(
      path.join(workspace, "package.json"),
      JSON.stringify({ dependencies: { react: "19", vite: "7" } }),
    );
    await fs.writeFile(
      path.join(workspace, "tsconfig.json"),
      `{// solution\n"references": [{"path": "./packages/web"},], "compilerOptions": {"paths": {"@/*": ["./web/*"]}}}`,
    );
    await fs.writeFile(path.join(workspace, "packages", "web", "tsconfig.json"), "{}");
    await build({
      stdin: {
        contents: `export * from "./core/lsp/project-root.js"; export * from "./core/lsp/servers.js";
          export * from "./core/ui-adoption.js"; export * from "./core/ui-registry.js";`,
        resolveDir: src,
      },
      outfile: path.join(app, "engine.mjs"),
      bundle: true,
      platform: "node",
      format: "esm",
      external: ["typescript", "@huggingface/transformers", "ogg-opus-decoder"],
      banner: {
        js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);",
      },
      logLevel: "error",
    });
  });
  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function installTypescript(source: string): Promise<string> {
    const folder = path.join(app, "node_modules", "typescript");
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(
      path.join(folder, "package.json"),
      '{"name":"typescript","main":"index.js"}',
    );
    await fs.writeFile(path.join(folder, "index.js"), source);
    return folder;
  }

  /** Runs `steps` in a fresh process, so nothing else can have loaded TypeScript first. */
  async function run(steps: string): Promise<unknown> {
    const script = path.join(app, "run.mjs");
    await fs.writeFile(
      script,
      `import fs from "node:fs/promises";
      import { LSP_SERVER_CATALOG, UiRegistry, findServerProjectRoot, planAdoption } from "./engine.mjs";
      const spec = LSP_SERVER_CATALOG.find((server) => server.id === "typescript");
      const workspace = ${JSON.stringify(workspace)}, entry = ${JSON.stringify(entry)};
      const registry = () => new UiRegistry(undefined, async () => Response.json(${JSON.stringify(component)}));
      const root = (within = workspace, server = spec) => findServerProjectRoot(entry, server, within);
      const plan = () => planAdoption(workspace, registry(), "bklit:card");
      const loads = () => globalThis.loads ?? 0;
      const result = await (async () => { ${steps} })();
      console.log(JSON.stringify(result));`,
    );
    // Node also searches NODE_PATH and the home folder for a missing package.
    const env = { ...process.env, NODE_PATH: "", HOME: dir, USERPROFILE: dir };
    const { stdout } = await promisify(execFile)(process.execPath, [script], { env });
    return JSON.parse(stdout);
  }
  const expectedPlan = (): Promise<unknown> =>
    planAdoption(
      workspace,
      new UiRegistry(undefined, async () => Response.json(component)),
      "bklit:card",
    );

  it("is not imported by anything the engine or terminal loads at launch", async () => {
    for (const launch of ["app-sidecar.ts", "cli.ts", "index.ts"]) {
      const { metafile } = await build({
        entryPoints: [path.join(src, launch)],
        outdir: dir,
        bundle: true,
        write: false,
        metafile: true,
        platform: "node",
        format: "esm",
        packages: "external",
        logLevel: "error",
      });
      const atLaunch = Object.values(metafile.outputs)
        .flatMap((output) => output.imports)
        .filter((imported) => imported.kind === "import-statement")
        .map((imported) => imported.path);
      expect(atLaunch).toContain("zod");
      expect(atLaunch).not.toContain("typescript");
    }
  });

  it("stays unloaded until a nested project or ui_adopt needs it, then loads once", async () => {
    await installTypescript(working);
    expect(
      await run(`
        const seen = [loads()];
        await root(${JSON.stringify(path.dirname(entry))}); seen.push(loads());
        await root(workspace, { ...spec, id: "python" }); seen.push(loads());
        const nested = await root(); seen.push(loads());
        const again = await root(); await plan(); seen.push(loads());
        return { seen, nested, again };`),
    ).toEqual({ seen: [0, 0, 0, 1, 1], nested: workspace, again: workspace });
    expect(await run("const before = loads(); await plan(); return [before, loads()];")).toEqual([
      0, 1,
    ]);
  });

  it("gives the right answers when several calls need it first at once", async () => {
    await installTypescript(working);
    const plan = await expectedPlan();
    expect(plan).toMatchObject({ files: [{ target: "web/components/ui/card.tsx" }] });
    expect(
      await run("return [await Promise.all([root(), plan(), root(), plan()]), loads()];"),
    ).toEqual([[workspace, plan, workspace, plan], 1]);
  });

  it.each([
    ["missing", undefined, /Cannot find module 'typescript'/],
    ["damaged", "module.exports = {", /Unexpected/],
  ])("recovers in the same process once a %s copy is repaired", async (_, source, message) => {
    const folder = await installTypescript(source ?? working);
    const file = JSON.stringify(path.join(folder, "index.js"));
    const away = JSON.stringify(`${folder}.away`);
    if (!source) await fs.rename(folder, JSON.parse(away));
    const result = await run(`
      const nearest = await root();
      const failure = await plan().then(() => "no failure", (error) => error.message);
      ${source ? `await fs.writeFile(${file}, ${JSON.stringify(working)});` : `await fs.rename(${away}, ${JSON.stringify(folder)});`}
      return { nearest, failure, repaired: [await root(), await plan()] };`);
    expect(result).toEqual({
      nearest: path.dirname(entry),
      failure: expect.stringMatching(message),
      repaired: [workspace, await expectedPlan()],
    });
  });
});
