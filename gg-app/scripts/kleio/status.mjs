import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cache, home, json, owned, stat, systemPath } from "./common.mjs";
import { format, targetFor } from "./build.mjs";
import { inventory, planCleanup, reclaimable, reviewSummary } from "./clean.mjs";
import { origin } from "./dev.mjs";
import { live } from "./macos.mjs";

function read(file, args) {
  return execFileSync(file, args, {
    env: { PATH: systemPath },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10000,
  }).trim();
}
function optional(fn, fallback = "unknown") {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
export function sessionState({ supervisor, ready, processes, sockets, native }) {
  const children = new Set(),
    parents = new Map(),
    listeners = new Map();
  let owner;
  for (const line of processes.split("\n")) {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
    if (!match) continue;
    const pid = Number(match[1]),
      parent = Number(match[2]);
    parents.set(pid, parent);
    if (parent === supervisor) children.add(pid);
  }
  for (const line of sockets.split("\n")) {
    if (line.startsWith("p")) owner = Number(line.slice(1));
    if (!line.startsWith("n")) continue;
    const port = Number(line.split(":").at(-1));
    if (!listeners.has(port)) listeners.set(port, []);
    listeners.get(port).push({ owner, local: line === `n127.0.0.1:${port}` });
  }
  const vite = listeners.get(origin) ?? [];
  const ours = vite.length === 1 && vite[0].local && children.has(vite[0].owner);
  const counts = new Map();
  for (const [port, records] of listeners) {
    if (records.length !== 1 || port < 49152 || !records[0].local) continue;
    const pid = records[0].owner;
    if (children.has(pid)) counts.set(pid, (counts.get(pid) ?? 0) + 1);
  }
  return {
    app:
      ready && native && (children.has(ready) || children.has(parents.get(ready)))
        ? `running (PID ${ready}, webview ready)`
        : supervisor
          ? "starting, restarting or stale lease"
          : "not running",
    vite: ours
      ? `listening on 127.0.0.1:${origin}`
      : vite.length
        ? `port ${origin} occupied by another process`
        : "not listening",
    host: [...counts.values()].includes(3) ? "listening on three private ports" : "not confirmed",
  };
}
function inspectSession(root) {
  const lock = join(cache, "dev-app/.lease");
  let supervisor,
    onboarding,
    ready,
    native = false;
  if (stat(lock)) {
    owned(lock, false);
    const lease = json(lock);
    supervisor = lease.pid;
    const file = ["onboarding", "app"]
      .map((profile) => join(home, "Library/Application Support/Kleio Dev", profile, "ready"))
      .find((path) => stat(path) && owned(path, false).mtimeMs >= lease.started);
    if (file) {
      onboarding = file.endsWith("/onboarding/ready");
      ready = Number(readFileSync(file, "utf8"));
      if (Number.isSafeInteger(ready) && ready > 1)
        native = optional(
          () =>
            read("/usr/sbin/lsof", ["-a", "-p", String(ready), "-d", "txt", "-Fn"])
              .split("\n")
              .includes(`n${join(targetFor(root, "app", "dev"), "debug/gg-app")}`),
          false,
        );
    }
  }
  const state = sessionState({
    supervisor,
    ready,
    native,
    processes: read("/bin/ps", ["-axo", "pid=,ppid=,comm="]),
    sockets: read("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]),
  });
  if (onboarding && state.app.startsWith("running")) state.host = "disabled (offline onboarding)";
  return state;
}
function production() {
  if (!stat(live)) return "not installed";
  const property = (key) =>
    read("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", join(live, "Contents/Info.plist")]);
  if (property("CFBundleIdentifier") !== "com.kleio.app") return "unexpected bundle identity";
  const running = read("/bin/ps", ["-axo", "comm="])
    .split("\n")
    .some((line) => line.trim() === `${live}/Contents/MacOS/gg-app`);
  return `${JSON.stringify(property("CFBundleShortVersionString"))} · ${running ? "running" : "not running"}`;
}
export function runStatus({ root, stage }) {
  const dev = optional(() => inspectSession(root), {});
  console.log(
    `Kleio Dev: ${dev.app ?? "unknown"}\nVite: ${dev.vite ?? "unknown"}\nPrivate host: ${dev.host ?? "unknown"}\nProduction Kleio: ${optional(production)}`,
  );
  stage("Measuring build caches and reviewing eligible storage");
  const items = inventory(root);
  for (const item of items.filter(
    (item) =>
      item.kind === "Cargo" ||
      (item.scope?.startsWith(cache + "/") &&
        (item.scope === item.path || item.kind.startsWith("verification"))),
  )) {
    console.log(
      `${item.scope}: ${Number.isFinite(item.bytes) ? format(item.bytes) : "unknown"}${item.manifest ? " (compiler files)" : ""}`,
    );
  }
  const normal = reclaimable(planCleanup(items)),
    deep = reclaimable(planCleanup(items, true));
  reviewSummary(items);
  console.log(
    `Estimated reclaimable: ${format(normal)} standard · ${format(deep)} including deep review. ${items.some((i) => !i.reason && i.files?.length) ? "Private bytes where available; otherwise an allocation upper bound." : "No verified, idle compiler outputs qualify."} Use kleio clean --dry-run for details.`,
  );
}
