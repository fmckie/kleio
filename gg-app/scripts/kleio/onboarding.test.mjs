import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { devEnvironment } from "../kleio-sandbox.mjs";
import { main } from "./cli.mjs";
import { sessionEnvironment } from "./dev.mjs";

const root = join(process.cwd(), "sandbox");
const ports = { api: 50111, preview: 50112, link: 50113 };
afterEach(() => vi.unstubAllEnvs());

it("leaves ordinary Dev paired and ignores shell switches, rejecting ambiguous launches", async () => {
  vi.stubEnv("KLEIO_DEV_ONBOARDING", "resume");
  expect(sessionEnvironment(root, ports, [])).toEqual(devEnvironment(root, ports, ""));
  for (const args of [["--resume"], ["--onboarding", "--onboarding"]]) {
    await expect(main(["dev", ...args])).rejects.toMatchObject({ exit: 2 });
  }
});

it("selects one isolated home, no host, credentials or device", () => {
  for (const mode of ["fresh", "resume"]) {
    const args = mode === "resume" ? ["--onboarding", "--resume"] : ["--onboarding"];
    const { app, host } = sessionEnvironment(root, ports, args);
    expect(host).toBeNull();
    for (const key of ["HOME", "USERPROFILE", "CFFIXED_USER_HOME"])
      expect(app[key]).toBe(join(root, "onboarding"));
    expect(app.KLEIO_DEV_ONBOARDING).toBe(mode);
    expect(Object.keys(app).filter((k) => k.startsWith("KLEIO_"))).toEqual([
      "KLEIO_DEV_SESSION",
      "KLEIO_DEV_ONBOARDING",
    ]);
  }
});

it("excludes simulation from production, preview and normal Dev, and never redirects Tauri internals", async () => {
  vi.stubEnv("KLEIO_DEV_SESSION", "1");
  vi.stubEnv("KLEIO_DEV_ONBOARDING", "fresh");
  const { default: config } = await import("../../vite.config.ts");
  const plugin = (cfg, command) =>
    cfg({ command }).plugins.find((p) => p?.name === "kleio-offline-onboarding");
  expect(plugin(config, "build")).toBeUndefined();
  expect(plugin((env) => config({ ...env, isPreview: true }), "serve")).toBeUndefined();
  const offline = plugin(config, "serve");
  const source = new URL("../../src/", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
  const core = "@tauri-apps/api/core";
  const adapter = offline.resolveId(core, `${source}agent.ts`);
  expect(adapter).toMatch(/dev-onboarding\/bridge.ts$/);
  expect(offline.resolveId(core, adapter)).toBeUndefined();
  expect(offline.resolveId(core, "/node_modules/plugin.js")).toBeUndefined();
  expect(
    offline.resolveId("@tauri-apps/plugin-process", `${source}kleio/WhereKleioLives.tsx`),
  ).toBe(adapter);
  vi.stubEnv("KLEIO_DEV_ONBOARDING", undefined);
  vi.resetModules();
  const ordinary = await import("../../vite.config.ts");
  expect(plugin(ordinary.default, "serve")).toBeUndefined();
  const native = readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8");
  expect(native).toMatch(/#\[cfg\(kleio_dev\)\]\s+if dev_session::onboarding\(\)/);
  expect(native).toMatch(
    /\.invoke_handler\(tauri::generate_handler!\[\s*dev_session::local_webview_ready,\s*dev_session::onboarding_providers,\s*\]\)/,
  );
});
