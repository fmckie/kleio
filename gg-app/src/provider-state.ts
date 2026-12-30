// What an AI provider's stored API key is good for, read from the host's
// status. One place, so the tile, the count, Setup and Home never disagree.
import type { AuthProvider } from "./agent";

/**
 * The provider's only way in is a key the provider never confirmed: saved with
 * no free check to run, or with the check out of reach. It is usable (chat is
 * how it gets proved), but it is not "connected" until a reply comes back.
 */
export function keyNotChecked(p: AuthProvider): boolean {
  return p.keyState === "unchecked" && !(p.connectedMethods ?? []).includes("oauth");
}

/** Connected, and known to work: what "N connected" counts. */
export function connectedForSure(p: AuthProvider): boolean {
  return p.connected && !keyNotChecked(p);
}

export const KEY_NOT_CHECKED = "Key saved, not checked yet";

/**
 * The provider refused the stored key mid-chat and nothing else connects it.
 * The host set the key aside: it is still on file, but no longer used.
 */
export function keyRefused(p: AuthProvider): boolean {
  return p.keyState === "refused" && !p.connected;
}

export const KEY_REFUSED = "Key refused";

/**
 * The user's Claude sign-in stopped being used and no API key replaced it. The
 * sign-in is still on file, so this is their own provider needing them.
 */
export function keyNeeded(p: AuthProvider): boolean {
  return p.signInRetired === true && !p.connected && !keyRefused(p);
}

export const KEY_NEEDED = "Needs an API key";

/** What stopped a provider the user had set up, as the start of a sentence. */
export function brokenProviderWords(providers: readonly AuthProvider[]): string | undefined {
  const refused = providers.find(keyRefused);
  if (refused) return `${refused.apiKeyLabel ?? refused.label} refused your key`;
  return providers.some(keyNeeded) ? "Claude needs an Anthropic API key" : undefined;
}
