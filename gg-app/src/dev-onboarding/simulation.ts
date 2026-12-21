import type { AuthProvider, SidecarEvent } from "../agent";
import { SETUP_SEEN_KEY } from "../app-entry-view";
import { WELCOMED_KEY } from "../kleio/overviewSeen";
import type { InstallStep } from "../kleio/thisMac";
import type { PairStage } from "../kleio/kleioLink";
import { HostSimulation, isProfile, type AdminArgs } from "./host";
import { StudioPairing, studio, studioUrl, pairCode } from "./studio";

const machine = "dev.setup.machine";
const checkpoint = "dev.setup.checkpoint";
const current = "dev.setup.current";
const outcome = "dev.setup.outcome";
const models = [
  { provider: "openai", id: "gpt-6.3-astra", name: "GPT-6.3 Astra" },
  { provider: "anthropic", id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
] as const;
const cwd = "/simulated/projects";
type Provider = (typeof models)[number]["provider"];
type Method = "link" | "manual";
type Stage =
  | "welcome"
  | "install"
  | "connect"
  | "paired"
  | Provider
  | `${Method}:${"paired" | "ready" | Provider}`;

function destination(stage: string | null) {
  const [first, next] = (stage ?? "welcome").split(":");
  const method: Method | null = first === "link" || first === "manual" ? first : null;
  return { method, step: method ? next : first };
}
type Action = "install" | "pair" | "auth";
const outcomes: Record<string, string> = {
  Digit1: "install:cancelled",
  Digit2: "install:failed",
  Digit3: "pair:cancelled",
  Digit4: "pair:failed",
  Digit5: "auth:cancelled",
  Digit6: "auth:failed",
};

export function profile(store: Storage, session: Storage, resume: boolean) {
  const pairing = new StudioPairing();
  const selected = session.getItem(machine) ?? "";
  let host = new HostSimulation(isProfile(selected) ? selected : "Digit7");
  // Keep a single milestone, never form input, pairing payloads, codes or drafts.
  function start(returning: boolean) {
    const saved = returning && store.getItem(checkpoint);
    const stage = saved || "welcome";
    session.setItem(current, stage);
    session.removeItem(outcome);
    session.removeItem(WELCOMED_KEY);
    session.removeItem(SETUP_SEEN_KEY);
    const { step } = destination(stage);
    if (step === "paired" || step === "ready") session.setItem(SETUP_SEEN_KEY, "paired");
    if (models.some((m) => m.provider === step)) session.setItem(SETUP_SEEN_KEY, "1");
  }
  if (!isProfile(selected)) session.setItem(machine, "Digit7");
  if (!session.getItem(current) || !isProfile(selected)) start(resume);
  return {
    pairing,
    get host() {
      return host;
    },
    stage: () => session.getItem(current),
    save(stage: Stage) {
      session.setItem(current, stage);
      store.setItem(checkpoint, stage);
    },
    control(code: string, reload: () => void) {
      if (isProfile(code) || code === "KeyW" || code === "KeyR" || code === "KeyS") {
        pairing.control("KeyW");
        if (isProfile(code)) session.setItem(machine, code);
        const choice = session.getItem(machine) ?? "";
        host = new HostSimulation(isProfile(choice) ? choice : "Digit7");
        start(code === "KeyR");
        if (code === "KeyS") {
          session.setItem(current, "link:paired");
          session.setItem(SETUP_SEEN_KEY, "paired");
        }
        reload();
        return true;
      }
      const { method, step } = destination(session.getItem(current));
      if (!method && isActive(step) && host.control(code)) return true;
      if (pairing.control(code)) return true;
      if (code === "Digit0") session.removeItem(outcome);
      else if (outcomes[code]) session.setItem(outcome, outcomes[code]);
      else return false;
      return true;
    },
    take(action: Action) {
      const next = session.getItem(outcome);
      if (!next?.startsWith(`${action}:`)) return;
      session.removeItem(outcome);
      return next.split(":")[1];
    },
  };
}

function isActive(step: string | undefined) {
  return step === "paired" || step === "ready" || models.some((m) => m.provider === step);
}

interface Args extends AdminArgs {
  ticket?: string;
  baseUrl?: string;
  onStage?: { onmessage: (stage: PairStage) => void };
  run?: number;
  onStep?: { onmessage: (step: InstallStep) => void };
  provider?: string;
  model?: string;
  mode?: string;
  path?: string;
  method?: string;
  code?: string;
}

export function simulation(
  state: ReturnType<typeof profile>,
  catalogue: () => Promise<{ providers: AuthProvider[] }>,
  emit: (event: SidecarEvent) => Promise<void>,
  pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  const { method, step: boot } = destination(state.stage());
  const active = isActive(boot);
  const { pairing, host: local } = state;
  const { mac } = local;
  const base = "https://this-mac.invalid";
  const host = method ? studio : mac;
  const address = method ? studioUrl : base;
  // Desktop pairing is saved immediately but only becomes active on the next boot.
  let paired = active
    ? { ...host, baseUrl: address, pairedAt: new Date(local.started).toISOString() }
    : null;
  function saveStudio(route: Method) {
    state.save(`${route}:${pairing.ready ? "ready" : "paired"}`);
    paired = { ...studio, baseUrl: studioUrl, pairedAt: new Date().toISOString() };
    return paired;
  }
  let selected = models.find((m) => m.provider === (boot === "ready" ? "openai" : boot));
  let connected: string | undefined = selected?.provider;
  let pending: { provider: string } | undefined;
  let cancelled: number | undefined;

  async function step(run: number | undefined, ms: number, action?: Action) {
    await pause(ms);
    const kind = cancelled === run ? "cancelled" : action && state.take(action);
    if (kind)
      throw {
        kind,
        message:
          kind === "cancelled"
            ? ""
            : action === "pair"
              ? "Kleio couldn't get a pairing code from this Mac's host."
              : "Kleio couldn't set up this Mac's host.",
      };
  }

  async function login(attempt: { provider: string }, submitted = false) {
    const { provider } = attempt;
    await pause(submitted ? 350 : 900);
    if (pending !== attempt) return;
    const reason = state.take("auth");
    if (!reason && provider === "anthropic" && !submitted) {
      await emit({ type: "auth_need_code", data: { provider } });
      return;
    }
    pending = undefined;
    if (reason) await emit({ type: "auth_error", data: { provider, reason } });
    else {
      connected = provider;
      await emit({ type: "auth_done", data: { provider } });
    }
  }

  return async (command: string, args: Args = {}): Promise<unknown> => {
    switch (command) {
      case "kleio_this_mac_kind":
        return local.machine.power === "laptop" ? "laptop" : "desktop";
      case "kleio_remote_status":
        return {
          active: active ? { ...host, base: address } : null,
          paired,
          thisMacHost: active && !method ? mac.host : null,
          setupRecovery: boot === "install" || boot === "connect" ? boot : null,
        };
      case "kleio_switch_status":
        if (!active) break;
        return { state: "none", reason: null };
      case "kleio_link_status":
        if (active && !method) return local.link();
        return pairing.status(
          destination(state.stage()).method === "link",
          method === "link" && active,
        );
      case "kleio_link_check_ticket":
        if (paired) break;
        return pairing.check(args.ticket);
      case "kleio_link_pair":
        if (paired) break;
        await pairing.request(args.ticket, args.onStage, pause);
        return saveStudio("link");
      case "kleio_link_pair_cancel":
        return pairing.cancel();
      case "kleio_pair":
        if (paired) break;
        if (args.baseUrl?.trim() !== studioUrl || args.code?.trim() !== pairCode)
          throw new Error("Invalid code.");
        return { ...saveStudio("manual"), setAside: null };
      case "kleio_activate_pairing":
        if (destination(state.stage()).method === "manual") return "restart";
        break;
      case "kleio_host_install":
        if (paired) break;
        state.save("install");
        for (const name of ["copying", "starting", "checking"] as const) {
          args.onStep?.onmessage(name);
          await step(
            args.run,
            name === "checking" ? 1800 : 850,
            name === "checking" ? "install" : undefined,
          );
        }
        state.save("connect");
        return { version: "dev" };
      case "kleio_host_install_cancel":
        cancelled = args.run;
        return;
      case "kleio_this_mac_abandon":
        if (paired || state.stage() === "connect") return false;
        state.save("welcome");
        return true;
      case "kleio_this_mac_pair":
        if (paired && !method && active) return paired;
        if (paired) break;
        if (state.stage() !== "connect")
          throw {
            kind: "reconciliationRequired",
            message: "Ask an administrator to check Devices before pairing again.",
          };
        await step(args.run, 1600, "pair");
        state.save("paired");
        paired = { ...mac, baseUrl: base, pairedAt: new Date().toISOString() };
        return paired;
      case "kleio_api": {
        const body = active && args.method === "GET" ? local.read(args.path, !method) : undefined;
        return body === undefined ? { status: 404, body: {} } : { status: 200, body };
      }
      case "kleio_admin_state":
        return local.state();
      case "kleio_admin_lock":
        return local.lock();
      case "kleio_devices":
      case "kleio_revoke":
      case "kleio_offer":
      case "kleio_pair_state":
      case "kleio_pair_decide":
      case "kleio_pair_cancel":
      case "kleio_recent_pairings":
        if (!active) throw { kind: "not_remote", message: "Not connected to a Kleio host." };
        if (!host.admin)
          throw { kind: "forbidden", message: "This device isn't an admin on the host." };
        return local.admin(command, args, pause);
      case "app_auth_status":
        return {
          providers: (await catalogue()).providers.map((p) =>
            p.value === connected
              ? { ...p, connected: true, connectedMethods: ["oauth"], activeMethod: "oauth" }
              : p,
          ),
          signIn: pending?.provider ?? null,
        };
      case "agent_auth_oauth_start":
        if (!active || !args.provider || !models.some((m) => m.provider === args.provider)) break;
        pending = { provider: args.provider };
        void login(pending);
        return;
      case "agent_auth_oauth_code":
        if (pending?.provider !== "anthropic" || !args.code?.trim()) break;
        void login(pending, true);
        return;
      case "agent_auth_oauth_cancel":
        if (args.provider === pending?.provider) pending = undefined;
        return;
      case "app_settings_get":
        return {
          projectsRoot: cwd,
          configured: true,
          chatModel: selected && { provider: selected.provider, model: selected.id },
        };
      case "agent_models":
        return { models: models.filter((m) => m.provider === connected) };
      case "agent_local":
        return { endpoints: [], ollama: { installed: false } };
      case "select_project":
        if (connected && args.mode === "chat") return;
        break;
      case "agent_switch_model": {
        const model = models.find((m) => m.id === args.model && m.provider === connected);
        if (!model) break;
        selected = model;
        state.save(method ? `${method}:${model.provider}` : model.provider);
        return {
          provider: model.provider,
          model: model.id,
          thinkingLevel: null,
          supportedThinkingLevels: [],
        };
      }
      case "agent_state":
        return {
          cwd,
          mode: "chat",
          chatAgent: "general",
          provider: selected?.provider,
          model: selected?.id,
          running: false,
        };
      case "sidecar_port":
        return 0;
      case "agent_history":
        return { history: [] };
      case "agent_commands":
        return { commands: [] };
      case "agent_tasks":
        return { tasks: [] };
      case "agent_sessions":
        return { sessions: [] };
      case "agent_projects":
        return { projects: [] };
      case "agent_goals":
        return { goals: [] };
      case "routines_list":
        return { routines: [] };
      case "agent_serve_status":
        return { running: false, configured: false };
      case "agent_steroids_status":
        return { installed: false, connected: false };
      case "agent_memories":
        return { memories: [], softLimit: 100, hardLimit: 200 };
      case "agent_mcp_list":
        return { servers: [] };
      case "permissions_status":
        return { applicable: false, granted: false };
      case "window_restore_target":
      case "window_tray_intent":
      case "set_remote_active":
        return null;
    }
    throw new Error(`Unavailable in offline onboarding: ${command}`);
  };
}
