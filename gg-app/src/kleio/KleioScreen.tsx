// Kleio's Specialists (Blobs in the code) and Groups, laid out like the Chats
// and Code pickers: each page draws the shared picker header and a list; a
// specialist or group opens into its chat with a sidebar of cards, and
// new/edit are full-page forms. The switch between Specialists and Groups is at
// the top of the two lists (refined/cast/TeamSwitch.tsx); Groups waits, dimmed,
// until there is a first specialist to put in one.
// "Connect apps" on either list opens the Apps page here, with Back returning
// to the list. Everything comes from the Kleio host (the Mac mini), so the
// phone and every Mac stay in sync.

import { useEffect, useRef, useState } from "react";
import { SettingsHeaderProvider } from "../settings-header";
import { withViewTransition } from "../view-transition";
import { BlobsPage, type Opening } from "./BlobsPage";
import { GroupsPage } from "./GroupsPage";
import { KleioHead } from "./KleioChrome";
import { AppsPage } from "./LazyAppsPage";
import { CrewContext, type CrewWorld } from "./refined/cast/crew";
import { useEdgeBack } from "./refined/useEdgeBack";

export type KleioScreenTab = "blobs" | "groups";

interface Props {
  initialTab?: KleioScreenTab;
  /** Open straight into this specialist's or group's chat (null: the form for a new
   *  one). A new `key` opens it again, wherever this screen was. */
  open?: { readonly tab: KleioScreenTab; readonly id: string | null; readonly key: number } | null;
  /** The rest of Kleio, for the sides of a chat and the iPhone's places. */
  world?: CrewWorld;
  onClose: () => void;
}

/** The Settings Apps page, under Kleio's own header. Its "N connected" badge
 *  portals into the header the way it does in Settings. */
function KleioApps({ onBack }: { onBack: () => void }): React.ReactElement {
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <KleioHead
        onBack={onBack}
        title="Apps"
        status={<span className="settings-head-status" ref={setStatusSlot} />}
      />
      {/* The shelf is styled only inside `.settings-screen` (kleio-settings.css). */}
      <div className="settings-scroll settings-screen">
        <SettingsHeaderProvider slots={{ status: statusSlot, actions: null }}>
          <div className="settings-page is-entering">
            <AppsPage />
          </div>
        </SettingsHeaderProvider>
      </div>
    </>
  );
}

export function KleioScreen({
  initialTab = "blobs",
  open = null,
  world,
  onClose,
}: Props): React.ReactElement {
  const [tab, setTab] = useState<KleioScreenTab>(open?.tab ?? initialTab);
  const [apps, setApps] = useState(false);
  // Pages remount per tab, so coming back to a tab later lands on its list.
  const [opening, setOpening] = useState<Opening | undefined>(open ?? undefined);
  const [asked, setAsked] = useState(open?.key);
  if (open && open.key !== asked) {
    setAsked(open.key);
    setApps(false);
    setTab(open.tab);
    setOpening(open);
  }
  const page = useRef<HTMLDivElement>(null);
  const switched = useRef(false);
  const screen = useRef<HTMLDivElement>(null);
  // Each of its pages has its own Back: the swipe is that button.
  useEdgeBack(screen, () =>
    screen.current
      ?.querySelector<HTMLElement>(".rf-top-back, .rf-back, .kleio-head > button")
      ?.click(),
  );
  const switchTab = (next: KleioScreenTab): void => {
    switched.current = true;
    setOpening(undefined);
    setTab(next);
  };
  const openApps = (): void => setApps(true);

  // Each list draws its own switch, so the one pressed is gone: its twin takes the focus.
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    page.current
      ?.querySelector<HTMLElement>('.rf-team-switch [aria-pressed="true"]')
      ?.focus({ preventScroll: true });
  }, [tab]);

  return (
    <CrewContext value={world ?? null}>
      <div className="picker kleio-screen" ref={screen}>
        <div
          ref={page}
          className="kleio-page"
          // Remount per tab (and on leaving Apps) so each page loads fresh and
          // opens on its list.
          key={apps ? "apps" : tab}
        >
          {apps ? (
            <KleioApps
              onBack={() => {
                setOpening(undefined);
                setApps(false);
              }}
            />
          ) : tab === "blobs" ? (
            <BlobsPage
              onClose={onClose}
              onOpenApps={openApps}
              onGroups={() => switchTab("groups")}
              open={opening}
            />
          ) : (
            <GroupsPage
              onClose={onClose}
              onOpenApps={openApps}
              onSpecialists={() => switchTab("blobs")}
              onSpecialist={(id) =>
                withViewTransition(() => {
                  setOpening({ id, key: Date.now() });
                  setTab("blobs");
                })
              }
              open={opening}
            />
          )}
        </div>
      </div>
    </CrewContext>
  );
}
