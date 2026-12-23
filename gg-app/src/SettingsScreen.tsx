import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  DeviceMobileIcon,
  GearSixIcon,
  HouseIcon,
  InfoIcon,
  KeyIcon,
  ListChecksIcon,
  PuzzlePieceIcon,
  SquaresFourIcon,
  SyringeIcon,
} from "@phosphor-icons/react";
import { localStorageOrNull, markSetupSeen, shouldOpenSetup } from "./app-entry-view";
import { FirstChatLaunch } from "./kleio/FirstChat";
import { welcomeOwed } from "./kleio/overviewSeen";
import { canHostHere } from "./kleio/thisMac";
import { ConnectionPage } from "./kleio/LazyConnectionPage";
import { AppsPage } from "./kleio/LazyAppsPage";
import { KleioSettingsPage, kleioSettingsTabs } from "./kleio/settingsLayout";
import type { SettingsTab } from "./SettingsTabBar";
import { SettingsHeaderProvider } from "./settings-header";
import { waitForReady, getSteroidsStatus, onSteroidsChange, type SteroidsStatus } from "./agent";
import { isSessionLost, onSessionRenewed } from "./session-renewal";
import { isPhone } from "./platform";
import { withViewTransition } from "./view-transition";
import { useEdgeBack } from "./kleio/refined/useEdgeBack";
import "./kleio/refined/refined.css";
import "./kleio/refined/settings.css";

// kleio: "kleio" is the ninth place (kleio/settingsLayout.tsx).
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
  /** The place to open on, e.g. AI providers when Code needs one. With none, the iPhone
      opens on the list of places and the Mac on General. */
  initialTab?: SettingsTabId | undefined;
  /** AI Providers opens this provider's window once, e.g. to fix a refused key. */
  openProvider?: string;
  /** kleio: Setup's Brain card starts the Introduce-yourself chat with this. */
  onIntroduce: () => Promise<void>;
  onStartChat?: (signal: AbortSignal, modelId?: string) => Promise<void>;
}

const PANEL_ID = "settings-panel";

const GROUPS = ["You and Kleio", "Connected", "Kleio itself"] as const;
const GROUP_OF: Record<SettingsTabId, (typeof GROUPS)[number]> = {
  setup: "You and Kleio",
  kleio: "You and Kleio",
  general: "You and Kleio",
  providers: "Connected",
  connection: "Connected",
  apps: "Connected",
  mcp: "Connected",
  steroids: "Kleio itself",
  about: "Kleio itself",
};

const placeId = (id: SettingsTabId): string => `settings-tab-${id}`;

/** Every place by name, in three groups: beside the page on the Mac, a page of its own on
    the iPhone, where none is selected while the list is what you see. */
function SettingsPlaces({
  tabs,
  selected,
  onSelect,
  hidden,
}: {
  tabs: readonly SettingsTab<SettingsTabId>[];
  selected: SettingsTabId | null;
  onSelect: (id: SettingsTabId) => void;
  hidden: boolean;
}): React.ReactElement {
  function onKeyDown(event: React.KeyboardEvent, index: number): void {
    const last = tabs.length - 1;
    let next: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight")
      next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    const target = next === null ? undefined : tabs[next];
    if (!target) return;
    event.preventDefault();
    // In the iPhone's list the keys only move: choosing would leave the list.
    if (selected !== null) onSelect(target.id);
    document.getElementById(placeId(target.id))?.focus();
  }

  return (
    <div
      className="rf-set-places"
      role="tablist"
      aria-label="Settings sections"
      aria-orientation="vertical"
      hidden={hidden}
    >
      {GROUPS.map((group, at) => (
        <div key={group} className="rf-set-group" role="presentation">
          {/* A tab list may only hold tabs, so each tab says its group instead. */}
          <p className="rf-set-group-name" id={`settings-group-${at}`} aria-hidden="true">
            {group}
          </p>
          {tabs.map((tab, index) => {
            if (GROUP_OF[tab.id] !== group) return null;
            const PlaceIcon = tab.icon;
            const active = tab.id === selected;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className="rf-set-place"
                id={placeId(tab.id)}
                aria-label={tab.alert ? `${tab.label}, needs attention` : tab.label}
                aria-describedby={`settings-group-${at}`}
                aria-selected={active}
                aria-controls={active ? PANEL_ID : undefined}
                tabIndex={active || selected === null ? 0 : -1}
                onKeyDown={(event) => onKeyDown(event, index)}
                onClick={() => {
                  if (!active) onSelect(tab.id);
                }}
              >
                <PlaceIcon size={18} aria-hidden="true" />
                <span className="rf-set-place-name">{tab.label}</span>
                {tab.alert && <span className="rf-set-alert" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * Full-screen Settings, reached from the home screen's Settings button. One page per
 * place, with the places named down the left on the Mac; on the iPhone they are the first
 * page, and each opens over it. Each page is the same panel the app still opens as a dialog
 * from the tray and the chat view, drawn here in page form (see modal-embed.tsx).
 */
export function SettingsScreen({
  onClose,
  initialTab,
  openProvider,
  onIntroduce,
  onStartChat,
}: Props): React.ReactElement {
  const phone = isPhone();
  // Null is the iPhone's list of places.
  const [tab, setTab] = useState<SettingsTabId | null>(initialTab ?? (phone ? null : "general"));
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
  // The first page rises in like the other screens' rows; later switches
  // crossfade.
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
    { id: "providers", label: "AI providers", icon: KeyIcon },
    // kleio: the Mac mini, Tailscale and the iPhone app take the place of
    // upstream's Telegram "Remote" page (the phone app is Kleio's remote).
    { id: "connection", label: "Devices", icon: DeviceMobileIcon },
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

  // kleio: its own labels, the Kleio place and the Steroids dot.
  const tabs = kleioSettingsTabs(allTabs, steroids);
  const current = tabs.find((t) => t.id === tab);

  // The iPhone swaps the list and a page whole, so what was pressed is gone: carry on from
  // the new page's name, or from the place just left.
  const title = useRef<HTMLHeadingElement>(null);
  const shown = useRef(tab);
  useEffect(() => {
    const was = shown.current;
    shown.current = tab;
    if (was === tab || !isPhone()) return;
    const next = tab === null && was ? document.getElementById(placeId(was)) : title.current;
    next?.focus({ preventScroll: true });
  }, [tab]);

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
    const open = (): void => {
      setChatNotice("");
      setSwitched(true);
      setFirstChat(false);
      setTab(id);
    };
    if (phone) withViewTransition(open, "in");
    else open();
  }
  const toList = phone && tab !== null;
  const page = useRef<HTMLDivElement>(null);
  function goBack(): void {
    cancelStart();
    if (!toList) return onClose();
    withViewTransition(() => {
      setChatNotice("");
      setTab(null);
    }, "out");
  }

  useEdgeBack(page, goBack, !firstChat);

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
    <div className="picker settings-screen rf-set" ref={page}>
      <div className="picker-head rf-set-bar" data-tauri-drag-region>
        <div className="rf-set-way" data-tauri-drag-region>
          <button
            type="button"
            className="rf-set-back"
            aria-label={toList ? "Back to Settings" : "Back to Home"}
            onClick={goBack}
          >
            <ArrowLeftIcon size={16} aria-hidden="true" />
            {toList ? "Settings" : "Home"}
          </button>
          {!phone && <p className="rf-set-here">Settings</p>}
        </div>
        {/* Names the open page; each page's own heading is hidden to match. */}
        <h1 className="picker-title" ref={title} tabIndex={-1}>
          {current?.label ?? "Settings"}
        </h1>
        <span className="settings-head-status" ref={setStatusSlot} />
        {/* The open page's buttons, right-aligned on the header's row. */}
        <span className="picker-head-actions settings-head-actions" ref={setActionsSlot} />
      </div>

      <SettingsPlaces tabs={tabs} selected={tab} onSelect={selectTab} hidden={toList} />

      {tab !== null && (
        <div
          className="settings-scroll"
          id={PANEL_ID}
          role="tabpanel"
          aria-labelledby={placeId(tab)}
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
      )}
    </div>
  );
}
