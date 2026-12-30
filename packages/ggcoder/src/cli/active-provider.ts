import chalk from "chalk";
import type { Provider } from "@kleio/ai";
import {
  ANTHROPIC_KEY_NEEDED,
  CLAUDE_SIGN_IN_RETIRED,
  KLEIO_PRODUCT_PROFILE,
  NotLoggedInError,
} from "@kleio/core";
import type { AuthStorage } from "../core/auth-storage.js";
import { getDefaultModel, resolveSavedModel } from "../core/model-registry.js";
import { pickedClaude } from "../core/resolve-start.js";
import { displayName } from "./shared.js";

const CODER_COMMAND = KLEIO_PRODUCT_PROFILE.coder.preferredCommand;

/**
 * Pick the provider/model to start with. If the preferred provider isn't
 * one the user is logged into, fall back to the first provider they ARE
 * logged into (in `allProviders` order). Throws if nothing is logged in.
 *
 * This prevents the CLI from crashing with "Not logged in" on startup just
 * because settings.json remembers a provider the user later logged out of.
 */
export async function resolveActiveProvider(
  authStorage: AuthStorage,
  preferred: Provider,
  savedModel: string | undefined,
  {
    attended = false,
    // Pass it when `savedModel` alone can't say: a bare `--provider`, or only a default model.
    claudePicked = pickedClaude(savedModel),
  }: { attended?: boolean; claudePicked?: boolean } = {},
): Promise<{ provider: Provider; model: string; loggedInProviders: Provider[] }> {
  const allProviders: Provider[] = [
    "anthropic",
    "xiaomi",
    "openai",
    "gemini",
    "glm",
    "moonshot",
    "minimax",
    "deepseek",
    "openrouter",
    "huggingface",
    "sakana",
    "xai",
  ];
  const loggedInProviders: Provider[] = [];
  for (const p of allProviders) {
    if (await authStorage.hasProviderAuth(p)) loggedInProviders.push(p);
  }

  const awaitsKey =
    preferred === "anthropic" &&
    !loggedInProviders.includes(preferred) &&
    (claudePicked || (await authStorage.awaitsAnthropicKey()));
  const signInRetired = awaitsKey && (await authStorage.hasRetiredSignIn());
  // Another connected provider may bill someone else, so only a person at the
  // keyboard, who sees the warning below, is moved to it.
  if (awaitsKey && (!attended || loggedInProviders.length === 0)) {
    throw new NotLoggedInError("anthropic", { signInRetired });
  }

  if (loggedInProviders.length === 0) {
    throw new Error(`Not logged in to any provider. Run "${CODER_COMMAND} login" to authenticate.`);
  }

  const access = authStorage.getModelAccess();
  if (loggedInProviders.includes(preferred)) {
    const saved = resolveSavedModel(preferred, savedModel, access);
    return {
      provider: preferred,
      model: saved?.id ?? getDefaultModel(preferred, access).id,
      loggedInProviders,
    };
  }

  // Preferred provider isn't authenticated — fall back to the first one
  // that is, and use that provider's default model (the saved model
  // belonged to a provider the user can no longer reach).
  const provider = loggedInProviders[0]!;
  if (awaitsKey) {
    console.warn(
      chalk.yellow(
        `⚠ ${signInRetired ? `${CLAUDE_SIGN_IN_RETIRED} ` : ""}${ANTHROPIC_KEY_NEEDED} ` +
          `Using ${displayName(provider)} for this launch.\n` +
          `  Run "${CODER_COMMAND} login" to add a key.`,
      ),
    );
  }
  return { provider, model: getDefaultModel(provider, access).id, loggedInProviders };
}
