// How much of the plan is used, for the makers that say. It stays quiet when they don't.

import { useEffect, useState } from "react";
import { windowInUse } from "../../../useWindowFocused";
import {
  getSubscriptionUsage,
  type SubscriptionUsageProvider,
  type SubscriptionUsageProviderSnapshot,
} from "../../../agent";

const supported = (provider: string): provider is SubscriptionUsageProvider =>
  provider === "anthropic" || provider === "openai" || provider === "moonshot";

export interface Usage {
  snapshot: SubscriptionUsageProviderSnapshot;
  now: number;
}

export function useUsage(provider: string): Usage | null {
  const [snapshot, setSnapshot] = useState<SubscriptionUsageProviderSnapshot | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!supported(provider)) return;
    let disposed = false;
    const refresh = async (): Promise<void> => {
      try {
        const response = await getSubscriptionUsage(provider);
        if (disposed) return;
        setNow(Date.now());
        // A failed look-up (these endpoints say "too many" freely) comes back
        // connected but empty: keep the last good one instead of blinking out.
        const usable = response.connected && !response.error && response.windows.length > 0;
        if (usable || !response.connected) setSnapshot(response);
      } catch {
        // Ambient, not an error surface: say nothing while it can't be reached.
      }
    };
    void refresh();
    // A window in the background skips its turn; coming back to it refreshes.
    const refreshTimer = window.setInterval(() => {
      if (windowInUse()) void refresh();
    }, 10_000);
    const clockTimer = window.setInterval(() => setNow(Date.now()), 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
      window.removeEventListener("focus", refresh);
    };
  }, [provider]);

  // Never one maker's numbers under another's name.
  if (!supported(provider) || snapshot?.provider !== provider) return null;
  if (!snapshot.connected || snapshot.error || snapshot.windows.length === 0) return null;
  return { snapshot, now };
}
