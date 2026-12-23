// Which emblem a project has (Emblem.tsx draws them). It follows from the project's
// path, so it is the same on every device and nothing has to be saved.

export const EMBLEM_NAMES = ["dawn", "trident", "lyre", "laurel"] as const;
export type EmblemName = (typeof EMBLEM_NAMES)[number];

export function emblemFor(path: string): EmblemName {
  const name = path.replace(/[\\/]+$/, "");
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619) >>> 0;
  return EMBLEM_NAMES[hash % EMBLEM_NAMES.length]!;
}
