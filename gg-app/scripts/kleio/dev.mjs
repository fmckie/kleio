import { spawn, execFileSync } from "node:child_process";
import { sandboxInit, sandboxOffer, sandboxProbe } from "../host-operator.mjs";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { devEnvironment, freePorts } from "../kleio-sandbox.mjs";
import { appDevice, startJob, waitForHealth, waitForLine, writeAppEnv } from "../dev-host.mjs";
import {
  check,
  confirm,
  home,
  json,
  owned,
  privateDir,
  save,
  stat,
  support,
  systemPath,
} from "./common.mjs";
import { execute, preflight, withLease, withTarget } from "./build.mjs";
import { backendCompiler, packages, snapshotBackend, watchBackend } from "./watch.mjs";

export const origin = 21420;
const sys = (file, args) =>
  execFileSync(file, args, {
    env: { PATH: systemPath },
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  }).trim();
export function assertPorts({ api, preview, link }) {
  const ports = [api, preview, link];
  check(
    new Set(ports).size === 3 &&
      ports.every((p) => Number.isInteger(p) && p >= 49152 && p <= 65535),
    "Expected distinct ephemeral loopback ports.",
  );
}
export function unoccupied(port) {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", () =>
      reject(
        Object.assign(new Error("busy"), {
          publicMessage: `Loopback port ${port} is busy. Stop its owner before retrying.`,
        }),
      ),
    );
    srv.listen(port, "127.0.0.1", () => srv.close(resolve));
  });
}
export function verifyBinding(port, pid, read = sys) {
  check(
    Number.isInteger(port) && port > 0 && Number.isInteger(pid) && pid > 1,
    "Invalid child identity.",
  );
  const lines = read("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"])
    .split("\n")
    .filter((line) => !/^f\d+$/.test(line));
  check(
    lines.length === 2 && lines[0] === `p${pid}` && lines[1] === `n127.0.0.1:${port}`,
    "Unexpected listener; refusing to connect.",
  );
}
function childProcess(file, args, cwd, env, path, end) {
  const log = openSync(path, "a", 0o600);
  try {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ["ignore", log, log] });
    child.on("error", () => end(false));
    child.once("exit", (code) => end(code === 0));
    return child;
  } finally {
    closeSync(log);
  }
}
async function stop(child, group = false) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (group && +sys("/bin/ps", ["-p", String(child.pid), "-o", "pgid="]) === child.pid)
    process.kill(-child.pid, "SIGTERM");
  else child.kill("SIGTERM");
  for (let i = 0; i < 100 && child.exitCode === null && child.signalCode === null; i++)
    await wait(100);
  check(
    child.exitCode !== null || child.signalCode !== null,
    `Child ${child.pid} did not exit. Review before restarting.`,
  );
}
export function sessionEnvironment(sandbox, ports, args) {
  const onboarding = args.includes("--onboarding");
  const { app, host } = devEnvironment(sandbox, ports, "", process.execPath, onboarding);
  if (onboarding) app.KLEIO_DEV_ONBOARDING = args.includes("--resume") ? "resume" : "fresh";
  return { app, host };
}

export async function runDev({ root, stage, args = [] }) {
  preflight(root, "dev");
  await withLease(support, () =>
    withTarget({ root, profile: "dev", stage }, async ({ env, slot, budget }) => {
      const sandbox = privateDir(join(home, "Library/Application Support/Kleio Dev"));
      const logs = privateDir(join(sandbox, "logs"));
      const ports = args.includes("--onboarding") ? {} : await freePorts();
      if (!args.includes("--onboarding")) assertPorts(ports);
      for (const port of [origin, ...Object.values(ports)]) await unoccupied(port);
      const { app, host } = sessionEnvironment(sandbox, ports, args);
      stage(
        host
          ? `Private session: ${sandbox}. Sign in separately. Rust saves can reset unsaved window state.`
          : `Offline onboarding (${app.KLEIO_DEV_ONBOARDING}): ${app.HOME}. No host or sign-in. Control-Option-W: Welcome, R: resume, 1–6: outcomes.`,
      );
      for (const profile of host ? [app, host] : [app])
        for (const [k, path] of Object.entries(profile))
          if (
            k.startsWith("XDG_") ||
            [
              "HOME",
              "TMPDIR",
              "KLEIO_PROJECTS_DIR",
              "KLEIO_HOME_CWD",
              "KLEIO_SIDECAR_CWD",
            ].includes(k)
          )
            privateDir(path);
      if (host) privateDir(join(host.HOME, ".gg"));
      privateDir(join(app.HOME, ".kleio"));
      const appDir = join(root, "gg-app");
      const signalController = new AbortController(),
        { signal } = signalController;
      const compile = host && backendCompiler({ root, slot, env: app, budget, stage, signal });
      let vite,
        tauri,
        watcher,
        sidecar,
        serve,
        failed = false,
        reloading = false;
      const end = (ok) => {
        if (!signal.aborted) {
          failed = !ok;
          signalController.abort();
        }
      };
      const fatal = () => end(false),
        interrupt = () => end(true);
      const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
      for (const name of signals) process.on(name, interrupt);
      const base = host?.KLEIO_PUBLIC_URL;
      let healthySidecar;
      const endpoint = () => {
        const data = json(join(host.KLEIO_HOST_HOME, "sidecar.json"));
        check(
          Number.isInteger(data.pid) &&
            data.pid > 1 &&
            +sys("/bin/ps", ["-p", String(data.pid), "-o", "ppid="]) === sidecar.child?.pid,
          "Wrong sidecar parent.",
        );
        verifyBinding(data.port, data.pid);
        return data;
      };
      const verify = () => {
        for (const port of Object.values(ports)) verifyBinding(port, serve.child?.pid);
        return endpoint().pid;
      };
      async function busy() {
        const { port, token } = endpoint();
        const res = await fetch(`http://127.0.0.1:${port}/__kleio_dev_busy`, {
          headers: { "x-gg-token": token },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        return !res.ok || (await res.json()).busy !== false;
      }
      const start = (name, cli) =>
        startJob({
          name,
          args: [name],
          cli,
          env: host,
          logFile: join(logs, `${name}.log`),
          onGiveUp: fatal,
          restart: false,
        });
      async function retire(job) {
        if (!job) return;
        job.stopping = true;
        await stop(job.child);
        await job.closeLog();
      }
      async function restart(output) {
        reloading = true;
        signal.throwIfAborted();
        if (output.jobs.includes("host")) await retire(serve);
        if (output.jobs.includes("sidecar")) {
          await retire(sidecar);
          signal.throwIfAborted();
          host.KLEIO_SIDECAR_PATH = output.sidecar;
          sidecar = start("sidecar", output.cli);
          await waitForLine(sidecar, /endpoint published/, 120000, "sidecar", signal);
          endpoint();
        }
        signal.throwIfAborted();
        if (output.jobs.includes("host")) {
          serve = start("serve", output.cli);
          await waitForLine(serve, /\[link\] listening/, 30000, "host", signal);
        }
        healthySidecar = verify();
        await waitForHealth(base, signal);
        reloading = false;
        stage("Private host and sidecar ready");
      }
      try {
        let baseline, authority;
        if (host) {
          baseline = snapshotBackend(root);
          const output = await compile(packages);
          await execute(process.execPath, sandboxInit(output.cli, host), {
            cwd: host.HOME,
            env: host,
            signal,
          });
          authority = sandboxProbe(output, host).authority;
          await restart(output);
          output.commit();
          // Never upgrade or replace an earlier standard device.
          const saved = join(sandbox, "owner.env");
          if (stat(saved)) owned(saved, false);
          const device = await appDevice(
            base,
            async () => {
              stage(
                "Only for your own Mac. The Dev app can run shell commands and use accounts such as GitHub as you.",
              );
              await confirm("pair Dev as owner");
              signal.throwIfAborted();
              verify();
              return sandboxOffer(output.cli, host, true);
            },
            saved,
            true,
          );
          writeAppEnv(saved, base, device.token);
          save(join(app.HOME, "device.json"), { port: ports.api, token: device.token });
        }
        budget();
        vite = childProcess(
          join(appDir, "node_modules/.bin/vite"),
          [],
          appDir,
          app,
          join(logs, "vite.log"),
          fatal,
        );
        for (let i = 0; i < 100; i++) {
          signal.throwIfAborted();
          try {
            verifyBinding(origin, vite.pid);
            break;
          } catch {
            await wait(200);
          }
        }
        verifyBinding(origin, vite.pid);
        const page = await fetch(`http://127.0.0.1:${origin}`, {
          signal: AbortSignal.timeout(5000),
          redirect: "error",
        });
        check(page.ok && (await page.text()).includes("/@vite/client"), "Vite failed readiness.");
        budget();
        const ready = join(app.HOME, "ready");
        const launched = Date.now();
        let lastPid;
        const native = { ...app, ...env };
        signal.throwIfAborted();
        tauri = childProcess(
          join(appDir, "node_modules/.bin/tauri"),
          [
            "dev",
            "--exit-on-panic",
            "--config",
            "src-tauri/tauri.dev.conf.json",
            "--additional-watch-folders",
            join(root, "packages/kleio-link/src"),
          ],
          appDir,
          native,
          join(logs, "tauri.log"),
          end,
        );
        if (host)
          watcher = watchBackend({
            root,
            compile,
            busy,
            restart,
            stage,
            signal,
            fatal,
            baseline,
            probe(output) {
              const checked = sandboxProbe(output, host);
              check(checked.authority === authority, "The private host identity changed.");
              return checked.state;
            },
          });
        stage(`Watching. Leave this terminal open; Ctrl-C stops dev. Logs: ${logs}`);
        while (!signal.aborted) {
          await wait(2000);
          if (signal.aborted) break;
          verifyBinding(origin, vite.pid);
          if (reloading) continue;
          const observed = host && verify();
          if (host && observed !== healthySidecar) {
            await waitForHealth(base, signal);
            healthySidecar = observed;
            stage("Replacement sidecar verified");
          }
          if (stat(ready)?.mtimeMs >= launched) {
            const pid = Number(readFileSync(ready, "utf8"));
            if (pid !== lastPid && Number.isInteger(pid) && pid > 1) {
              if (host) await waitForHealth(base, signal);
              stage(`Kleio Dev webview ready (PID ${pid})`);
              lastPid = pid;
            }
          }
        }
      } catch (e) {
        if (!signal.aborted) throw e;
      } finally {
        signalController.abort();
        const [watchResult] = await Promise.allSettled([watcher?.()]);
        const results = await Promise.allSettled([
          stop(tauri, true),
          stop(vite, true),
          retire(serve),
          retire(sidecar),
        ]);
        for (const name of signals) process.off(name, interrupt);
        if ([watchResult, ...results].some((r) => r.status !== "fulfilled")) {
          const message = `Dev shutdown incomplete. Leases retained; inspect children and ${logs} before restarting.`;
          throw Object.assign(new Error(message), {
            keepLease: true,
            publicMessage: message,
            exit: 4,
          });
        }
      }
      check(!failed, `Dev child stopped. Check ${logs}.`);
    }),
  );
}
