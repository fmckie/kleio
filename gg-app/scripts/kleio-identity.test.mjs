// Kleio Desktop must never collide with GG Coder on the same Mac: its own app
// name and bundle id (so installing one can't replace the other, and macOS keeps
// their permissions and storage apart), its own icons, and no reads or writes of
// ~/.gg (GG Coder's and the ggcoder CLI's state). An upstream sync that quietly
// restores any of these fails here.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// fileURLToPath, not URL.pathname: on Windows the pathname is "/D:/...".
const root = fileURLToPath(new URL("..", import.meta.url));
const conf = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));

function rustFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? rustFiles(p) : p.endsWith(".rs") ? [p] : [];
  });
}

describe("Kleio Desktop identity", () => {
  it("is Kleio, not GG Coder", () => {
    expect(conf.productName).toBe("Kleio");
    expect(conf.identifier).toBe("com.kleio.app");
    expect(conf.identifier).not.toBe("com.ggcoder.app");
  });

  it("uses only Kleio's icons", () => {
    for (const icon of conf.bundle.icon) expect(icon).toMatch(/^icons\/kleio\//);
  });

  it("never touches ~/.gg", () => {
    for (const file of rustFiles(join(root, "src-tauri/src"))) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/\.join\("\.gg"\)/);
    }
  });

  it("wears Kleio's look: the theme loads after Ken's styles, and home is Kleio's", () => {
    const main = readFileSync(join(root, "src/main.tsx"), "utf8");
    const app = readFileSync(join(root, "src/App.tsx"), "utf8");
    expect(main.indexOf('import "./kleio/kleio-theme.css"')).toBeGreaterThan(
      main.indexOf('import App from "./App"'),
    );
    expect(app).toContain("<KleioHome");
    expect(app).not.toContain("<HomeScreen");
  });

  it("updates only from the fork, never Ken's releases", () => {
    const endpoints = conf.plugins?.updater?.endpoints ?? [];
    for (const url of endpoints) expect(url).toContain("github.com/fmckie/");
  });
});

it("isolates the debug context, both desktop windows and staged resources", () => {
  const native = join(root, "src-tauri");
  const dev = JSON.parse(readFileSync(join(native, "tauri.dev.conf.json"), "utf8"));
  expect(dev.identifier).toBe("com.kleio.app.dev");
  expect(dev.bundle.resources).toEqual([]);
  expect(dev.bundle.externalBin).toEqual([]);
  expect(readFileSync(join(native, "dev-context/Info.plist"), "utf8")).toContain(dev.identifier);
  const windows = readFileSync(join(native, "src/windows.rs"), "utf8");
  const stores = [...windows.matchAll(/\.data_store_identifier\(\*b"([^"]+)"\)/g)];
  expect(windows.match(/\.data_store_identifier\(/g)).toHaveLength(3);
  expect(stores.map((match) => match[1])).toEqual([
    "KleioDevSetup001",
    "KleioDevStore001",
    "KleioDevStore001",
  ]);
  expect(windows).toMatch(
    /#\[cfg\(kleio_dev\)\]\s*let builder = if dev_session::onboarding\(\) \{\s*builder\s*\.data_store_identifier\(\*b"KleioDevSetup001"\)/,
  );
  expect(windows).toMatch(/else \{\s*builder\.data_store_identifier\(\*b"KleioDevStore001"\)/);
  expect(windows).toMatch(
    /#\[cfg\(kleio_dev\)\]\s*let win = win\s*\.data_store_identifier\(\*b"KleioDevStore001"\)/,
  );
});
