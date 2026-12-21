import { expect, it } from "vitest";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { sandboxInit, sandboxOffer } from "./host-operator.mjs";
it("provisions only a new sandbox and refuses real profiles or non-loopback hosts", () => {
  const parent = mkdtempSync(join(tmpdir(), "kleio-private-host-"));
  const home = join(parent, "home");
  mkdirSync(home);
  const env = {
    HOME: home,
    USERPROFILE: home,
    KLEIO_HOST_HOME: join(parent, "host"),
    KLEIO_HOST_PORT: "34567",
    KLEIO_PUBLIC_URL: "http://127.0.0.1:34567",
  };
  expect(sandboxInit("cli", env)).toEqual([
    "cli",
    "init",
    "--provision",
    expect.stringMatching(/^[0-9a-f-]{36}$/),
  ]);
  mkdirSync(env.KLEIO_HOST_HOME);
  expect(sandboxInit("cli", env)).toEqual(["cli", "init"]);
  for (const unsafe of [
    { HOME: homedir() },
    { KLEIO_HOST_HOME: homedir() },
    { KLEIO_PUBLIC_URL: "https://remote.invalid" },
    { KLEIO_HOST_HOME: undefined },
  ]) {
    for (const command of [sandboxInit, sandboxOffer])
      expect(() => command("cli", { ...env, ...unsafe })).toThrow("private");
  }
});

it("requires the actual private candidate to preflight the existing host, never init", async () => {
  const { sandboxProbe } = await import("./host-operator.mjs");
  const { writeFileSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "probe-")),
    home = join(root, "home"),
    host = join(root, "host"),
    secure = join(host, "secure");
  const output = { cli: join(root, "test.mjs"), sidecar: join(root, "sidecar.mjs") };
  mkdirSync(home);
  mkdirSync(secure, { recursive: true });
  writeFileSync(`${host}.installation`, "fixture");
  writeFileSync(join(secure, "authority.json"), "fixture");
  writeFileSync(join(secure, "device-registry.json"), "{}");
  const env = {
    HOME: home,
    USERPROFILE: home,
    KLEIO_HOST_HOME: host,
    KLEIO_HOST_PORT: "51001",
    KLEIO_PUBLIC_URL: "http://127.0.0.1:51001",
  };
  expect(() => sandboxProbe(output, env)).toThrow();
  writeFileSync(output.sidecar, "throw Error('never run the sidecar')");
  writeFileSync(output.cli, 'console.log("authority-v1")');
  expect(() => sandboxProbe(output, env)).toThrow("Incompatible");
  writeFileSync(
    output.cli,
    'if(process.argv[2]!=="preflight" || !process.env.KLEIO_SIDECAR_PATH) process.exit(2); console.log("authority-v2")',
  );
  const first = sandboxProbe(output, env);
  expect(sandboxProbe(output, env)).toEqual(first);
  writeFileSync(join(secure, "device-registry.json"), "changed");
  expect(sandboxProbe(output, env).state).not.toBe(first.state);
  writeFileSync(join(secure, "authority.json"), "changed");
  expect(sandboxProbe(output, env).authority).not.toBe(first.authority);
  writeFileSync(output.sidecar, "{");
  expect(() => sandboxProbe(output, env)).toThrow();
  mkdirSync(`${host}.writer`);
  expect(() => sandboxProbe(output, env)).toThrow("Unavailable host");
  expect(() => sandboxProbe(output, { ...env, HOME: homedir() })).toThrow("private");
});
