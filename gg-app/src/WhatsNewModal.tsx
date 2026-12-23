import { useEffect, useState, type ComponentProps } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { error as logError } from "@tauri-apps/plugin-log";
import { windowLabel } from "./agent";
import { transitionSettled, withViewTransition } from "./view-transition";
import type { WhatsNew } from "./kleio/welcome/WhatsNew";

/**
 * Shows what's new once after an update, in the main window only, however many
 * project windows are open. It compares the version last seen on this device with
 * the one running: a fresh install is remembered without a word, and the notes
 * open only when Kleio wrote some for this version (kleio-changelog.ts).
 */
const STORAGE_KEY = "gg-app:whatsNewVersion";

type Shown = Pick<ComponentProps<typeof WhatsNew>, "version" | "releases"> & {
  Window: typeof WhatsNew;
};

export function WhatsNewModal(): React.ReactElement | null {
  const [shown, setShown] = useState<Shown | null>(null);

  useEffect(() => {
    if (windowLabel !== "main") return;
    let cancelled = false;
    async function check(): Promise<void> {
      const version = await getVersion();
      if (cancelled) return;
      const seen = localStorage.getItem(STORAGE_KEY);
      if (seen === version) return;
      // Loaded only after an update: an ordinary launch needs neither the notes nor their art.
      const [lead, ...skipped] =
        seen === null ? [] : (await import("./kleio-changelog")).releasesSince(seen, version);
      if (cancelled) return;
      if (!lead) {
        localStorage.setItem(STORAGE_KEY, version);
        return;
      }
      const [{ WhatsNew: Window }] = await Promise.all([
        import("./kleio/welcome/WhatsNew"),
        transitionSettled(),
      ]);
      if (cancelled) return;
      // Before it opens, so that a reload never opens it twice.
      localStorage.setItem(STORAGE_KEY, version);
      withViewTransition(() => setShown({ Window, version, releases: [lead, ...skipped] }));
    }
    check().catch((e) => logError(`What's-new version check failed: ${String(e)}`));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!shown) return null;
  const { Window, version, releases } = shown;
  return <Window version={version} releases={releases} onClose={() => setShown(null)} />;
}
