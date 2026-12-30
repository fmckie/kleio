import type { Provider } from "@kleio/ai";
import {
  getDefaultModel,
  getModel,
  modelAccessProblem,
  resolveSavedModel,
  type ModelAccess,
} from "./model-registry.js";

/** A resolved startup provider + model for an AgentSession. */
export interface ResolvedStart {
  provider: Provider;
  model: string;
}

/** The boot-time provider resolution, plus whether the user is logged in. */
export interface ResolvedStartResult extends ResolvedStart {
  /** False when no provider has usable credentials — the sidecar boots anyway
   *  (logged-out, login endpoints reachable) instead of crashing. */
  loggedIn: boolean;
  /** Claude was in use here and has no key: start on it anyway, so the chat says what it needs. */
  needsAnthropicKey?: true;
}

/** Minimal auth surface needed to decide the startup provider (testable). */
export interface ProviderAuthLookup {
  refreshModelAccess?(): Promise<void>;
  getModelAccess?(): ModelAccess;
  hasProviderAuth(provider: string): Promise<boolean>;
  awaitsAnthropicKey?(): Promise<boolean>;
}

/** A saved Claude model means they chose Claude, even one that has since been retired. */
export function pickedClaude(savedModel: string | undefined): boolean {
  return (
    savedModel !== undefined && (getModel(savedModel)?.provider ?? "anthropic") === "anthropic"
  );
}

export function headlessDefaultModel(provider: Provider, access?: ModelAccess): string {
  return ["openai", "glm", "moonshot", "minimax", "huggingface", "openrouter"].includes(provider)
    ? getDefaultModel(provider, access).id
    : "claude-opus-5-6";
}

export async function resolveHeadlessDefault(
  auth: ProviderAuthLookup,
  provider: Provider,
): Promise<string> {
  if (provider === "openai" && (await auth.hasProviderAuth(provider)))
    await auth.refreshModelAccess?.();
  const access = auth.getModelAccess?.();
  const id = headlessDefaultModel(provider, access);
  if (provider === "openai" && access?.openaiModels) {
    const problem = modelAccessProblem(getModel(id)!, access);
    if (problem) throw new Error(problem);
  }
  return id;
}

/**
 * Pick a provider/model the user is logged into, preferring the saved defaults.
 * Mirrors the CLI's resolveActiveProvider, but NEVER throws when logged out:
 * instead it falls back to `preferred` + its default model and reports
 * `loggedIn: false`. This is what lets the gg-app sidecar boot (and serve the
 * login endpoints) for a fresh user with no credentials — throwing here used to
 * kill the sidecar before it listened, making login impossible.
 *
 * Credentials resolve lazily at prompt time, so a logged-out boot is safe: a
 * prompt sent before login fails cleanly through the run's error handling.
 */
export async function resolveStartOrFallback(
  auth: ProviderAuthLookup,
  allProviders: readonly Provider[],
  preferred: Provider,
  savedModel: string | undefined,
): Promise<ResolvedStartResult> {
  // Providers outside the fixed list (local endpoints: Ollama, LM Studio, a
  // Tinfoil proxy) have no "default model", so they count only when the saved
  // model itself is registered (discovery has run) and its endpoint is authed.
  // Without this, a project pinned to a local model always booted on the first
  // logged-in cloud provider instead, silently.
  if (!allProviders.includes(preferred) && savedModel) {
    const saved = getModel(savedModel);
    if (saved?.provider === preferred && (await auth.hasProviderAuth(preferred))) {
      return { provider: preferred, model: saved.id, loggedIn: true };
    }
  }

  const loggedIn: Provider[] = [];
  for (const p of allProviders) {
    if (p === "openai") {
      await auth.refreshModelAccess?.();
      const access = auth.getModelAccess?.();
      if (access?.openaiModels && modelAccessProblem(getDefaultModel(p, access), access)) continue;
    }
    if (await auth.hasProviderAuth(p)) loggedIn.push(p);
  }

  // Another connected provider may bill someone else, so only the user moves a chat off Claude.
  if (preferred === "anthropic" && !loggedIn.includes(preferred)) {
    if (pickedClaude(savedModel) || (await auth.awaitsAnthropicKey?.())) {
      const model = resolveSavedModel(preferred, savedModel) ?? getDefaultModel(preferred);
      return { provider: preferred, model: model.id, loggedIn: false, needsAnthropicKey: true };
    }
  }

  if (loggedIn.length === 0) {
    // Logged-out fallback: boot with the preferred provider's default model so
    // the sidecar still starts and the login flow is reachable.
    return { provider: preferred, model: getDefaultModel(preferred).id, loggedIn: false };
  }

  const access = auth.getModelAccess?.();
  if (loggedIn.includes(preferred)) {
    const saved = resolveSavedModel(preferred, savedModel, access);
    return {
      provider: preferred,
      model: saved?.id ?? getDefaultModel(preferred, access).id,
      loggedIn: true,
    };
  }

  const provider = loggedIn[0]!;
  return { provider, model: getDefaultModel(provider, access).id, loggedIn: true };
}
