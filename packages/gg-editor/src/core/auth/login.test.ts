import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";

let home: string;
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "gg-editor-logout-test-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  vi.resetModules();
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  process.env.HOME = saved.HOME;
  process.env.USERPROFILE = saved.USERPROFILE;
  await fs.rm(home, { recursive: true, force: true });
});

const token = (kind: string): string => ["sk", "ant", kind, "synthetic"].join("-");
const SIGN_IN = { accessToken: token("oat01"), refreshToken: token("ort01"), expiresAt: 1 };
const KEY = { accessToken: token("api03"), refreshToken: "", expiresAt: 4_000_000_000_000 };

describe("Claude", () => {
  async function withAuth(data: Record<string, unknown>) {
    const authFile = path.join(home, ".gg", "auth.json");
    await fs.mkdir(path.dirname(authFile), { recursive: true });
    await fs.writeFile(authFile, JSON.stringify(data));
    expect(os.homedir()).toBe(home);
    const printed = (): string =>
      vi
        .mocked(process.stdout.write)
        .mock.calls.map(([text]) => stripVTControlCharacters(String(text)))
        .join("");
    const read = async (): Promise<unknown> => JSON.parse(await fs.readFile(authFile, "utf-8"));
    return { printed, read, login: await import("./login.js") };
  }

  it("is a key provider with no sign-in of its own", async () => {
    const auth = await import("./index.js");
    expect(auth.STATIC_KEY_PROVIDERS.has("anthropic")).toBe(true);
    expect(auth.OAUTH_PROVIDERS.has("anthropic")).toBe(false);
    const signIn = /^(login|refresh).*(anthropic|claude)/i;
    expect(Object.keys(auth).filter((name) => signIn.test(name))).toEqual([]);
  });

  it("status says an old sign-in is unused, without showing it", async () => {
    const { login, printed } = await withAuth({ anthropic: SIGN_IN });
    await login.runStatus();
    expect(printed()).toContain("Kleio no longer uses Claude sign-ins.");
    expect(printed()).toContain("Claude needs an Anthropic API key");
    expect(printed()).not.toContain("synthetic");
  });

  it("status lists an API key as one, and logging out keeps the old sign-in", async () => {
    const { login, printed, read } = await withAuth({ anthropic: SIGN_IN, "anthropic-api": KEY });
    await login.runStatus();
    expect(printed()).toMatch(/anthropic\s+api-key/);
    await login.runLogout("anthropic");
    expect(await read()).toEqual({ anthropic: SIGN_IN });
  });
});

describe("runLogout", () => {
  it("logging out of everything also removes a key that was set aside as refused", async () => {
    const authFile = path.join(home, ".gg", "auth.json");
    await fs.mkdir(path.dirname(authFile), { recursive: true });
    const key = { accessToken: "k", refreshToken: "", expiresAt: Date.now() + 60_000 };
    await fs.writeFile(
      authFile,
      JSON.stringify({
        glm: key,
        "refused:deepseek": { ...key, refusedAt: 1, refusedStatus: 401 },
      }),
    );

    // Never run against a real home: the call below empties the file it finds.
    expect(os.homedir()).toBe(home);
    const { runLogout } = await import("./login.js");
    await runLogout();

    expect(JSON.parse(await fs.readFile(authFile, "utf-8"))).toEqual({});
    // The count is of the providers that were signed in, as before.
    expect(process.stdout.write).toHaveBeenCalledWith(
      expect.stringContaining("Cleared all credentials (1)"),
    );
  });
});
