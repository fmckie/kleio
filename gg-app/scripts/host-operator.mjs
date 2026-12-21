import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, join, isAbsolute } from "node:path";
import { homedir } from "node:os";

function privateRoot(env) {
  const root = env.KLEIO_HOST_HOME;
  if (!root || !isAbsolute(root)) throw Error("A private host root is required");
  const parent = dirname(root);
  if (
    root !== join(parent, "host") ||
    env.HOME !== join(parent, "home") ||
    env.HOME === homedir() ||
    env.USERPROFILE !== env.HOME ||
    env.KLEIO_PUBLIC_URL !== `http://127.0.0.1:${env.KLEIO_HOST_PORT}` ||
    !Number.isInteger(Number(env.KLEIO_HOST_PORT)) ||
    Number(env.KLEIO_HOST_PORT) < 1 ||
    Number(env.KLEIO_HOST_PORT) > 65535
  )
    throw Error("A private loopback host is required");
  for (const dir of [parent, env.HOME])
    if (!lstatSync(dir).isDirectory()) throw Error("A private host root is required");
  return root;
}

export function sandboxInit(cli, env) {
  const root = privateRoot(env);
  return [
    cli,
    "init",
    ...(lstatSync(root, { throwIfNoEntry: false }) ? [] : ["--provision", randomUUID()]),
  ];
}
// Read a pin, not a credential. Never call init from a reload.
function pinnedFile(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw Error("Unsafe host pin");
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function sandboxProbe({ cli, sidecar }, env) {
  const root = privateRoot(env);
  const secure = join(root, "secure");
  const snapshot = () => {
    if (
      !lstatSync(root).isDirectory() ||
      !lstatSync(secure).isDirectory() ||
      lstatSync(`${root}.writer`, { throwIfNoEntry: false })
    )
      throw Error("Unavailable host");
    const authority = [
      pinnedFile(`${root}.installation`),
      pinnedFile(join(secure, "authority.json")),
    ].join(":");
    const identity = (file) => {
      const { dev, ino, size, ctimeMs } = lstatSync(file);
      return `${dev}:${ino}:${size}:${ctimeMs}`;
    };
    const state = [
      authority,
      identity(join(secure, "device-registry.json")),
      identity(cli),
      identity(sidecar),
    ].join(":");
    return { authority, state };
  };
  const before = snapshot();
  const options = {
    cwd: env.HOME,
    env: { ...env, KLEIO_SIDECAR_PATH: sidecar },
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: 65536,
  };
  const result = execFileSync(process.execPath, [cli, "preflight"], options);
  if (result.trim() !== "authority-v2") throw Error("Incompatible private host");
  execFileSync(process.execPath, ["--check", sidecar], options);
  if (snapshot().state !== before.state) throw Error("Host changed during preflight");
  return before;
}

export function sandboxOffer(cli, env, admin = false) {
  privateRoot(env);
  const line = execFileSync(process.execPath, [cli, "pair-code", ...(admin ? ["--admin"] : [])], {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 15000,
  });
  const offer = JSON.parse(line);
  if (typeof offer.code !== "string") throw Error("No pairing code");
  return offer;
}
