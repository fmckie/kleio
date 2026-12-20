import { useCallback, useEffect, useRef, useState } from "react";
import {
  GearSixIcon,
  HouseIcon,
  InfoIcon,
  KeyIcon,
  ListChecksIcon,
  PuzzlePieceIcon,
  ShareNetworkIcon,
  SquaresFourIcon,
  SyringeIcon,
} from "@phosphor-icons/react";
import { localStorageOrNull, markSetupSeen, shouldOpenSetup } from "./app-entry-view";
import { FirstChatLaunch } from "./kleio/FirstChat";
import { welcomeOwed } from "./kleio/overviewSeen";
import { canHostHere } from "./kleio/thisMac";
import { BackButton } from "./BackButton";
import { ConnectionPage } from "./kleio/LazyConnectionPage";
import { AppsPage } from "./kleio/LazyAppsPage";
import { KleioSettingsPage, kleioSettingsTabs } from "./kleio/settingsLayout";
import { SettingsTabBar, type SettingsTab } from "./SettingsTabBar";
import { SettingsHeaderProvider } from "./settings-header";
import { waitForReady, getSteroidsStatus, onSteroidsChange, type SteroidsStatus } from "./agent";
import { isSessionLost, onSessionRenewed } from "./session-renewal";
import { isPhone } from "./platform";

// kleio: "kleio" is the desktop's ninth tab (kleio/settingsLayout.tsx).
export type SettingsTabId =
  | "setup"
  | "kleio"
  | "general"
  | "providers"
  | "connection"
  | "apps"
  | "mcp"
  | "steroids"
  | "about";

interface Props {
  onClose: () => void;
  /** The tab to open on, e.g. AI Providers when Code needs a provider. */
  initialTab?: SettingsTabId;
  /** AI Providers opens this provider's window once, e.g. to fix a refused key. */
  openProvider?: string;
  /** kleio: Setup's Brain card starts the Introduce-yourself chat with this. */
  onIntroduce: () => Promise<void>;
  onStartChat?: (signal: AbortSignal, modelId?: string) => Promise<void>;
}

const PANEL_ID = "settings-panel";

/**
 * Full-screen Settings, reached from the home screen's Settings button. One
 * page per section, switched with yaatuber's floating tab capsule at the
 * bottom. Each page is the same panel the app still opens as a dialog from the
 * tray and the chat view, drawn here in page form (see modal-embed.tsx).
 */
export function SettingsScreen({
  onClose,
  initialTab = "general",
  openProvider,
  onIntroduce,
  onStartChat,
}: Props): React.ReactElement {
  const [tab, setTab] = useState<SettingsTabId>(initialTab);
  // App has already ruled out a restored workspace, a tray intent and secondary windows.
  const [firstChat, setFirstChat] = useState(
    () =>
      initialTab === "setup" &&
      !!onStartChat &&
      canHostHere() &&
      shouldOpenSetup(localStorageOrNull(), false) &&
      welcomeOwed(localStorageOrNull()),
  );
  // Once: coming back to the tab later must not reopen the window.
  const [providerToOpen, setProviderToOpen] = useState<string | null>(openProvider ?? null);
  const providerOpened = useCallback((): void => setProviderToOpen(null), []);
  const [steroids, setSteroids] = useState<SteroidsStatus | null>(null);
  // The header elements pages portal their status and buttons into
  // (settings-header.tsx).
  const [statusSlot, setStatusSlot] = useState<HTMLSpanElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLSpanElement | null>(null);
  // The first page rises in like the other screens' rows; later tab switches
  // crossfade, as in yaatuber's settings.
  const [switched, setSwitched] = useState(false);

  useEffect(() => {
    if (firstChat) return;
    void waitForReady()
      .then(() => getSteroidsStatus())
      .then(setSteroids)
      .catch(() => {});
    return onSteroidsChange(setSteroids);
  }, [firstChat]);

  const allTabs: SettingsTab<SettingsTabId>[] = [
    // kleio: first-run setup; a new device opens here once after pairing.
    { id: "setup", label: "Setup", icon: ListChecksIcon },
    { id: "general", label: "General", icon: GearSixIcon },
    { id: "providers", label: "AI Providers", icon: KeyIcon },
    // kleio: the Mac mini, Tailscale and the iPhone app take the place of
    // upstream's Telegram "Remote" page (the phone app is Kleio's remote).
    { id: "connection", label: "Connection", icon: ShareNetworkIcon },
    // kleio: the apps (Gmail, Calendar, Notion…) Kleio and its agents use, via
    // Composio on the Mac mini.
    { id: "apps", label: "Apps", icon: SquaresFourIcon },
    { id: "mcp", label: "MCP", icon: PuzzlePieceIcon },
    {
      id: "steroids",
      label: "Steroids",
      icon: SyringeIcon,
      alert: steroids !== null && !steroids.connected,
    },
    // kleio: the version and credits (the home screen used to carry the credit).
    { id: "about", label: "About", icon: InfoIcon },
  ];

  // kleio: the desktop's labels, its Kleio tab and its Steroids dot.
  const tabs = kleioSettingsTabs(allTabs, steroids);
  const current = tabs.find((t) => t.id === tab);

  const pending = "Opening chat…";
  const opening = useRef<AbortController | null>(null);
  const [chatNotice, setChatNotice] = useState("");
  const cancelStart = useCallback(() => {
    opening.current?.abort();
    opening.current = null;
  }, []);
  useEffect(() => {
    const stop = onSessionRenewed(() => {
      if (!opening.current) return;
      cancelStart();
      setChatNotice("Your host restarted. Try starting the chat again.");
    });
    return () => {
      stop();
      cancelStart();
    };
  }, [cancelStart]);
  function startChat(modelId?: string): void {
    if (!onStartChat || opening.current) return;
    const attempt = new AbortController();
    opening.current = attempt;
    setChatNotice(pending);
    void (modelId ? onStartChat(attempt.signal, modelId) : onStartChat(attempt.signal)).then(
      () => {
        if (firstChat && !attempt.signal.aborted) markSetupSeen(localStorageOrNull());
      },
      (error: unknown) => {
        if (attempt.signal.aborted) return;
        opening.current = null;
        setChatNotice(
          isSessionLost(error)
            ? "Your host restarted. Try starting the chat again."
            : error instanceof Error && error.message.startsWith("Couldn't select the model")
              ? "Couldn't select the model. Check your connection or choose another AI."
              : error instanceof Error &&
                  /^(Choose a projects folder in Settings first\.|Connect AI before starting a chat\.)$/.test(
                    error.message,
                  )
                ? error.message
                : "Couldn't open a chat. Try again.",
        );
      },
    );
  }
  function selectTab(id: SettingsTabId): void {
    cancelStart();
    setChatNotice("");
    setSwitched(true);
    setFirstChat(false);
    setTab(id);
  }

  if (firstChat)
    return (
      <main className="fc-launch first-chat fr-root">
        <div className="kleio-gate-drag" data-tauri-drag-region />
        <div className="fc-choice">
          <FirstChatLaunch onStartChat={startChat} opening={chatNotice === pending} />
          {chatNotice && (
            <p role={chatNotice === pending ? "status" : "alert"}>
              {chatNotice}
              {chatNotice.includes("projects folder") && (
                <button type="button" className="st-text-btn" onClick={() => selectTab("general")}>
                  Open General
                </button>
              )}
            </p>
          )}
          <button
            type="button"
            className="fc-remote"
            onClick={() => {
              cancelStart();
              markSetupSeen(localStorageOrNull());
              onClose();
            }}
          >
            <HouseIcon size={15} aria-hidden="true" /> Go to Home
          </button>
        </div>
      </main>
    );

  return (
    <div className="picker settings-screen">
      <div className="picker-head" data-tauri-drag-region>
        <BackButton
          label="Back"
          onClick={() => {
            cancelStart();
            onClose();
          }}
        />
        {/* Names the open page; each page's own heading is hidden to match. */}
        <h1 className="picker-title">{current?.label ?? "Settings"}</h1>
        <span className="settings-head-status" ref={setStatusSlot} />
        {/* The open page's buttons, right-aligned on the header's row. */}
        <span className="picker-head-actions settings-head-actions" ref={setActionsSlot} />
      </div>

      <div
        className="settings-scroll"
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
        // Remount per tab so each page loads fresh and scroll starts at the top.
        key={tab}
      >
        <SettingsHeaderProvider slots={{ status: statusSlot, actions: actionsSlot }}>
          <div className={`settings-page ${switched ? "is-switching" : "is-entering"}`}>
            {chatNotice && (
              <p role={chatNotice === pending ? "status" : "alert"}>
                {chatNotice}
                {chatNotice.includes("projects folder") && (
                  <button
                    type="button"
                    className="st-text-btn"
                    onClick={() => selectTab("general")}
                  >
                    Open General
                  </button>
                )}
              </p>
            )}
            {/* kleio: every page but these two is picked per device (settingsLayout.tsx). */}
            {tab !== "connection" && tab !== "apps" && (
              <KleioSettingsPage
                tab={tab}
                onOpenTab={selectTab}
                onIntroduce={onIntroduce}
                {...(onStartChat ? { onStartChat: startChat } : {})}
                steroids={steroids}
                onSteroids={setSteroids}
                {...(providerToOpen
                  ? { openProvider: providerToOpen, onProviderOpened: providerOpened }
                  : {})}
              />
            )}
            {tab === "connection" && <ConnectionPage />}
            {tab === "apps" && <AppsPage />}
          </div>
        </SettingsHeaderProvider>
      </div>

      <SettingsTabBar
        tabs={tabs}
        selected={tab}
        onSelect={selectTab}
        panelId={PANEL_ID}
        // kleio: the desktop names the icon-only tabs on hover; the phone has no hover.
        tooltips={!isPhone()}
      />
    </div>
  );
}
