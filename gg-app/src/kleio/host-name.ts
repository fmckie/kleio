/** What a host on this same Mac is called, wherever a host is named. */
export const THIS_MAC = "this Mac";

// The `host` of the host on this Mac, as Rust last said (kleio_remote_status).
let thisMacHost: string | null = null;

/** Kept from each kleio_remote_status, so every label agrees without asking again. */
export function rememberThisMacHost(host: string | null | undefined): void {
  thisMacHost = host?.trim() || null;
}

/** What a host is called when its only name is its key's. */
export const YOUR_HOST = "your host";

// A host with no public address is named by its link key: "kleio-" and 16 hex.
const NODE_ID = /^kleio-[0-9a-f]{16}$/i;

/** Whether `host` is only a key's name ("kleio-…"), which means nothing to people. */
export function isKeyName(host: string | null | undefined): boolean {
  return NODE_ID.test(host?.trim() ?? "");
}

/** Whether `host` is the host on this Mac. */
export function isThisMac(host: string | null | undefined): boolean {
  return thisMacHost !== null && host?.trim() === thisMacHost;
}

/**
 * The Kleio host as people know it: "mac-mini-1.taila6c237.ts.net" becomes
 * "mac-mini-1". An IP address stays whole, since its first part means nothing
 * on its own. The host on this Mac is "this Mac", and any other host named
 * only by its key ("kleio-…") is "your host": the key's name is never shown.
 */
export function shortHost(host: string): string {
  const name = host.trim();
  if (isThisMac(name)) return THIS_MAC;
  if (isKeyName(name)) return YOUR_HOST;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(name) || name.includes(":")) return name;
  return name.split(".")[0] || name;
}

/** A host label opening a sentence: "This Mac", "Your host"; a real name as it is. */
export function atStart(label: string): string {
  return label === THIS_MAC || label === YOUR_HOST
    ? `${label.charAt(0).toUpperCase()}${label.slice(1)}`
    : label;
}
