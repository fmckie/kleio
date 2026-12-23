// The files a conversation's specialists linked, gathered in one list
// so a report from forty messages back is one tap away. Newest first; a file
// linked twice is listed once, at its latest mention. A row opens the file
// the same as clicking its link or its card: in the file viewer when Kleio
// draws its kind, as a site for a web page, else in its app.

import { useState } from "react";
import { isSitePath } from "./filePaths";
import { useOpenFile } from "./viewerContext";
import {
  fileErrorText,
  fileKind,
  fileLinks,
  ownerKey,
  siteErrorText,
  type FileOwner,
} from "./kleioFiles";

/** At most this many: the list is for reaching recent work fast, not an archive. */
export const MAX_ASSETS = 40;

export interface Asset {
  readonly owner: FileOwner;
  readonly path: string;
  /** The link's text, or the file name. */
  readonly label: string;
  /** Who shared it, e.g. a specialist's name. */
  readonly by: string;
}

/**
 * Every file the messages link to, newest first, one per owner and path.
 * `owner` returns null for a message whose links don't point at a folder (the
 * user's own messages).
 */
export function collectAssets<M extends { text: string }>(
  messages: readonly M[],
  owner: (m: M) => FileOwner | null,
  by: (m: M) => string,
): Asset[] {
  const seen = new Set<string>();
  const out: Asset[] = [];
  for (let i = messages.length - 1; i >= 0 && out.length < MAX_ASSETS; i--) {
    const m = messages[i];
    const o = m ? owner(m) : null;
    if (!m || !o) continue;
    for (const link of fileLinks(m.text, o)) {
      const key = `${ownerKey(o)}\u0000${link.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ owner: o, path: link.path, label: link.label, by: by(m) });
      if (out.length >= MAX_ASSETS) break;
    }
  }
  return out;
}

function fileName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** What a row or tile shows of an asset, and how it opens. */
export function useAssetOpen(
  asset: Asset,
  onError: (message: string) => void,
): { opening: boolean; open: () => Promise<void>; site: boolean; name: string; kind: string } {
  const [opening, setOpening] = useState(false);
  const openAt = useOpenFile();
  const site = isSitePath(asset.path);
  const name = fileName(asset.path);
  const kind = site ? "Site" : fileKind(name);
  async function open(): Promise<void> {
    setOpening(true);
    try {
      await openAt(asset.owner, asset.path, asset.label);
    } catch (e) {
      onError(site ? siteErrorText(e) : fileErrorText(e));
    } finally {
      setOpening(false);
    }
  }
  return { opening, open, site, name, kind };
}
