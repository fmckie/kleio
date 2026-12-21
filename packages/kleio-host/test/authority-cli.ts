import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import type { HostPaths } from "../src/paths.js";
import { isolated } from "./authority-fixture.js";

export function fixtureCli(p: HostPaths) {
  isolated(p);
  const home = dirname(p.home);
  const out = join(home, "test-cli");
  mkdirSync(out);
  writeFileSync(join(out, "package.json"), '{"type":"module"}');
  const seen = new Set<string>();
  function compile(name: string) {
    if (seen.has(name)) return;
    seen.add(name);
    const raw = readFileSync(new URL(`../src/${name}.ts`, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(raw, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    writeFileSync(join(out, `${name}.js`), outputText);
    for (const match of outputText.matchAll(/(?:from |import\()["']\.\/([\w-]+)\.js["']/g))
      compile(match[1]!);
  }
  compile("cli");
  return (args: string[], port?: number) => {
    if (
      !["init", "preflight", "assess", "devices", "pair", "revoke", "recover"].includes(args[0]!) ||
      (!port && ["devices", "pair", "revoke"].includes(args[0]!))
    )
      throw Error("not isolated");
    return promisify(execFile)(process.execPath, [join(out, "cli.js"), ...args], {
      cwd: home,
      env: {
        HOME: home,
        USERPROFILE: home,
        KLEIO_HOST_HOME: p.home,
        KLEIO_HOST_PORT: String(port ?? 0),
        SystemRoot: process.env.SystemRoot,
      },
      timeout: 15000,
    });
  };
}
