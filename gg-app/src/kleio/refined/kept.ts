// Small choices kept on this device, a few to a key. Nothing here is worth an error:
// what can't be kept is simply forgotten when the app closes.

export function readKept(key: string): Readonly<Record<string, unknown>> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return typeof kept === "object" && kept !== null && !Array.isArray(kept)
      ? (kept as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function keep(key: string, change: Readonly<Record<string, unknown>>): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ...readKept(key), ...change }));
  } catch {
    // No room, or no storage at all.
  }
}
