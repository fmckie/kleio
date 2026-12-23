// What a specialist or group has made: the files in its folder, as the host
// lists them, then any its replies linked that aren't among them. An older host
// lists none, and only the linked ones show.

import { useEffect, useMemo, useState } from "react";
import type { Asset } from "../../AssetsPanel";
import { listAgentFiles, type AgentFileEntry } from "../../kleioApi";
import { ownerKey } from "../../kleioFiles";

export function madeFiles(
  source: "specialist" | "group",
  id: string,
  kept: readonly AgentFileEntry[],
  linked: readonly Asset[],
): Asset[] {
  const key = (a: Asset): string => `${ownerKey(a.owner)}\u0000${a.path}`;
  const own = kept.flatMap<Asset>((f) => {
    const row = { path: f.path, label: f.name, by: f.by ?? "someone who has left" };
    if (source === "specialist") return [{ ...row, owner: { kind: "blob", blobId: id } }];
    return f.member ? [{ ...row, owner: { kind: "group", groupId: id, blobId: f.member } }] : [];
  });
  const have = new Set(own.map(key));
  return [...own, ...linked.filter((a) => !have.has(key(a)))];
}

/** `turn` changes whenever there may be something new to list. */
export function useMadeFiles(
  source: "specialist" | "group",
  id: string,
  linked: readonly Asset[],
  turn: string | number,
): Asset[] {
  const [kept, setKept] = useState<{ id: string; files: readonly AgentFileEntry[] } | null>(null);
  useEffect(() => {
    let live = true;
    listAgentFiles(source, id).then(
      ({ files }) => live && setKept({ id, files }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [source, id, turn]);
  return useMemo(
    () => madeFiles(source, id, kept?.id === id ? kept.files : [], linked),
    [source, id, kept, linked],
  );
}
