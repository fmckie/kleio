// Health and paired devices come first. Only open network controls on request.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  ArrowUpIcon,
  DotsThreeIcon,
  PlusIcon,
  LockSimpleIcon,
  HardDrivesIcon,
  CaretRightIcon,
  DesktopIcon,
  DeviceMobileIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { openUrl } from "../agent";
import { Badge } from "../Badge";
import { isPhone } from "../platform";
import { SettingsHeaderAction } from "../settings-header";
import { SettingsCard } from "../settings-section";
import { theme } from "../theme";
import { toast, type ToastTone } from "../toast";
import { AlwaysOnSection } from "./AlwaysOn";
import {
  diagnose,
  isKleioDown,
  relayHost,
  unreachableReason,
  type Checked,
  type HealthCheck,
  type LinkHealth,
} from "./connectionDiagnosis";
import { ConnectionSignal, ConnectionStatus, formatLatency } from "./ConnectionPath";
import { notificationsLine, useNotifications } from "./HostNotifications";
import { atStart, isKeyName, shortHost, THIS_MAC } from "./host-name";
import { linkVerdict, REACH_TIMEOUT_MS, rememberedHostKind } from "./hostReach";
import { getHostInfo, hostHealth, KleioApiError, type HostInfo } from "./kleioApi";
import {
  adoptRelayList,
  refusedPings,
  type RelayList,
  relayList,
  type RelayPing,
  type RelayRow,
  type RelayState,
  setRelayList,
} from "./kleioRelays";
import {
  kleioLink,
  useKleioLink,
  type LinkStatus,
  type SwitchStatus,
  type TicketCheck,
} from "./kleioLink";
import { RemoteHostModal } from "./LazyRemoteHostModal";
import { LinkConfirm, takesPairingText, TicketPaste, TicketScan } from "./LinkPairing";
import {
  noTicketWords,
  type OfferEnd,
  PairingAccess,
  PairingOffer,
  useWithdrawOnClose,
  withdrawOffer,
} from "./PairingOffer";
import { readTicket } from "./pairTicket";
import {
  deviceDetails,
  deviceSeen,
  revokeDevice,
  revokeWarning,
  useRevokedDevices,
} from "./deviceAccess";
import { relTime } from "./relTime";
import { RemoveGroup, RemoveItem } from "./RemoveGroup";
import { takeSettingsIntent } from "./settingsIntent";
import { ForgetHint, forgetHost } from "./ForgetHost";
import { RestartNotice, UrlPairFields } from "./UrlPairing";
import { useFollowLatest } from "./useFollowLatest";
import {
  explainError,
  pairingIntro,
  isNewDevice,
  pairingChanged,
  kleio,
  useKleioRemote,
  type ActiveRemote,
  type Device as PairedDevice,
  type Forgot,
  type PairOffer,
  type TailscaleStatus,
} from "./useKleioRemote";

export { formatLatency } from "./ConnectionPath";

const REFRESH_MS = 15_000;
/** The link card reads the link this often. Reading never dials. */
const LINK_REFRESH_MS = 3_000;
/** Path events the link card shows: the latest, as many as the link keeps
 *  (`KEPT_EVENTS` in `link.rs`). */
const LINK_EVENTS_SHOWN = 20;
/** What n0's relay is, and how it did in the connection prototype's field tests. */
export const N0_RELAY_LINE =
  "The default relay is n0's: free, shared with other apps, and rate-limited. We measured about 1 MB/s. 73% of our test phone's connection time went through it, and on EE 4G no connection went direct.";

type Device = "Mac" | "iPhone";

/** One round of checks, with whether this device had a network at the time. */
interface Checks {
  health: HealthCheck;
  /** The check failed with the host's link answering for a stopped Kleio (its 502). */
  kleioDown: boolean;
  /** `null` on the iPhone, which can't read its own Tailscale, and over the link. */
  net: Checked<TailscaleStatus> | null;
  online: boolean;
}

/** The HTTP status a failed call carries; 0 when nothing replied. */
function statusOf(e: unknown): number {
  if (typeof e !== "object" || e === null || !("status" in e)) return 0;
  return typeof e.status === "number" ? e.status : 0;
}

/** A round of checks as diagnoseLink reads it. */
function linkHealthOf(checks: Checks): LinkHealth {
  return checks.health.state === "ok"
    ? { state: "ok", value: checks.health.value }
    : { state: "error", kleioDown: checks.kleioDown };
}

function focusSection(heading: HTMLHeadingElement | null): void {
  if (!heading) return;
  // Scroll just the settings pane; scrollIntoView can push the whole window's header away.
  const pane = heading.closest<HTMLElement>(".settings-scroll");
  if (pane) {
    pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16;
  }
  heading.focus({ preventScroll: true });
}

export function ConnectionPage(): React.ReactElement {
  const { status, refresh: refreshRemote } = useKleioRemote();
  const [advanced, setAdvanced] = useState<boolean | null>(null);
  const advancedId = useId();
  const more = useRef<HTMLButtonElement>(null);
  const advancedTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (advanced) focusSection(advancedTitle.current);
  }, [advanced]);
  const { link, setLink } = useKleioLink(LINK_REFRESH_MS);
  const active = status?.active ?? null;
  const paired = status?.paired ?? null;
  const restart = pairingChanged(active, paired);
  const [repair, setRepair] = useState(false);
  const phone = isPhone();
  const device: Device = phone ? "iPhone" : "Mac";
  // Whether this launch reaches the host over the link: unknown until the
  // link answers, or turns out not to be in this build, so the first check
  // already knows which way it goes.
  const overLink = restart || link === undefined ? undefined : link?.active === true;
  const [checks, setChecks] = useState<Checks | null>(null);
  const [checking, setChecking] = useState(false);
  const [testing, setTesting] = useState(false);
  const running = useRef(false);
  // The devices Pair a device has paired here: each joins the Devices list.
  const [pairings, setPairings] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const check = useCallback(
    async (manual = false) => {
      if (overLink === undefined || running.current) return;
      running.current = true;
      setChecking(true);
      setTesting(manual);
      const [h, t] = await Promise.allSettled([
        hostHealth(REACH_TIMEOUT_MS),
        // Tailscale says nothing about the link, and the iPhone can't read it.
        phone || overLink ? Promise.resolve(null) : kleio.tailscale(),
      ]);
      running.current = false;
      if (!alive.current) return;
      setTesting(false);
      setChecks({
        health:
          h.status === "fulfilled"
            ? { state: "ok", value: h.value }
            : {
                state: "error",
                reason: unreachableReason(statusOf(h.reason), explainError(h.reason)),
              },
        kleioDown:
          h.status === "rejected" &&
          h.reason instanceof KleioApiError &&
          isKleioDown(h.reason.status, h.reason.message),
        net:
          t.status === "rejected"
            ? { state: "error" }
            : t.value === null
              ? null
              : { state: "ok", value: t.value },
        online: navigator.onLine,
      });
      setChecking(false);
    },
    [phone, overLink],
  );

  useEffect(() => {
    if (overLink === undefined) return;
    void check();
    const refresh = () => void check();
    const id = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("online", refresh);
    };
  }, [check, overLink]);

  const hostLabel = shortHost(active?.host ?? paired?.host ?? "Host");
  const onThisMac = hostLabel === THIS_MAC;
  const linkInUse = overLink === true && link ? link : null;

  const pairedId = restart ? null : (active?.deviceId ?? null);
  const { notices } = useNotifications(advanced && linkInUse ? active?.deviceId : undefined);
  // The host's kind, and whether its engine keeps it awake for a run. Can't
  // ask: what it last said of its kind, and nothing about the hold.
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);
  // Whether the host has said, or couldn't be asked: until then Always on is still checking.
  const [hostAsked, setHostAsked] = useState(false);
  useEffect(() => {
    if (pairedId === null) return;
    let live = true;
    getHostInfo().then(
      (info) => {
        if (!live) return;
        setHostInfo(info);
        setHostAsked(true);
      },
      () => {
        if (!live) return;
        const kind = rememberedHostKind();
        setHostInfo(kind ? { kind, keepAwake: "unavailable" } : null);
        setHostAsked(true);
      },
    );
    return () => {
      live = false;
    };
  }, [pairedId]);
  const laptop = hostInfo?.kind.laptop === true;
  const keptAwake = laptop && (hostInfo?.keepAwake === "holding" || hostInfo?.keepAwake === "idle");
  const verdict = !checks
    ? null
    : linkInUse
      ? linkVerdict(linkInUse, linkHealthOf(checks))
      : diagnose({
          health: checks.health,
          net: checks.net,
          online: checks.online,
          hostLabel,
          device,
        });
  const health = checks?.health ?? null;

  // What Overview asked this page to open on, if it did: read once, as the page opens.
  const [intent] = useState(takeSettingsIntent);
  // The steps, behind Fix: closed until asked for (here, or by
  // Overview's Fix), and closed again once there is nothing to fix.
  const [fixOpen, setFixOpen] = useState(intent === "connection-fix");
  const fixable = (verdict?.fix.length ?? 0) > 0;
  useEffect(() => {
    if (verdict && !fixable) setFixOpen(false);
  }, [verdict, fixable]);

  const restartTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (restart) focusSection(restartTitle.current);
  }, [restart]);

  const sleepRisk = laptop || hostInfo?.kind.alwaysOn?.state === "may_sleep";
  if (restart) {
    const title = paired
      ? `Ready to connect to ${shortHost(paired.host)}`
      : onThisMac
        ? "You forgot Kleio's host on this Mac"
        : `You forgot ${hostLabel}`;
    return (
      <div className="cx-page">
        <section className="cx-status cx-restart" aria-label="Connection check">
          <ConnectionSignal />
          <h2 className="cx-verdict-line" ref={restartTitle} tabIndex={-1}>
            {title}
          </h2>
          <RestartNotice what={paired ? "New pairing saved." : "Your other devices stay paired."} />
        </section>
      </div>
    );
  }
  const refused = !!linkInUse?.refusal;
  const pending = link?.paired && !link.active;
  const showSetup = !!status && !active && !paired && link !== undefined && !link?.paired;
  const showAdvanced = advanced || showSetup;

  return (
    <div className="cx-page">
      {!showSetup && (
        <SettingsHeaderAction>
          <button
            type="button"
            ref={more}
            className="btn btn-ghost btn-icon cx-more"
            aria-label="Advanced connection settings"
            title="Advanced connection settings"
            aria-expanded={!!advanced}
            aria-controls={advancedId}
            onClick={() => setAdvanced(!advanced)}
          >
            <DotsThreeIcon size={24} weight="bold" aria-hidden="true" />
          </button>
        </SettingsHeaderAction>
      )}
      {!showSetup && (
        <ConnectionStatus
          hostLabel={hostLabel}
          verdict={verdict}
          latency={health?.state === "ok" ? health.value.latencyMs : null}
          checking={checking || overLink === undefined}
          testing={testing}
          onCheck={() => void check(true)}
          fixOpen={fixOpen}
          onFix={() => setFixOpen((open) => !open)}
          arrivedToFix={intent === "connection-fix"}
          onPairAgain={refused ? () => setRepair(true) : undefined}
        />
      )}
      {showSetup && <p role="status">Not connected to a host.</p>}
      {repair && (
        <RemoteHostModal
          recovery="revoked"
          onClose={() => {
            setRepair(false);
            void refreshRemote();
          }}
        />
      )}
      {!showAdvanced && (pending || (link?.active && !link.paired)) && (
        <p role="status" className="settings-desc">
          {phone ? "Close Kleio and open it again" : "Restart Kleio"} to finish changing the
          connection.
        </p>
      )}
      {active && !refused && (
        <DevicesCard
          key={JSON.stringify([active.host, active.deviceId, active.admin])}
          active={active}
          local={onThisMac}
          hostLabel={hostLabel}
          pairings={pairings}
          onChanged={() => {
            void refreshRemote();
            void check();
          }}
          arrive={intent === "connection-pair"}
          onDone={(how) => {
            void check();
            if (how === "paired") setPairings((n) => n + 1);
          }}
        />
      )}
      {active && !refused && (sleepRisk || intent === "connection-always-on") && (
        <details className="cx-sleep" open={intent === "connection-always-on"}>
          <summary>Keep Kleio available on your other devices</summary>
          <AlwaysOnSection
            kind={hostAsked ? (hostInfo?.kind ?? null) : undefined}
            name={hostLabel}
            arrive={intent === "connection-always-on"}
          />
        </details>
      )}
      <div className="cx-advanced" id={advancedId} hidden={!showAdvanced}>
        {(advanced !== null || showSetup) && (
          <>
            {!showSetup && (
              <div className="cx-heading">
                <h2 className="st-label" ref={advancedTitle} tabIndex={-1}>
                  Advanced connection settings
                </h2>
                <button
                  className="st-text-btn"
                  type="button"
                  onClick={() => {
                    setAdvanced(false);
                    more.current?.focus();
                  }}
                >
                  Done
                </button>
              </div>
            )}
            <Section
              title="Host"
              lead={
                onThisMac
                  ? "Chats, specialists and code stop while this Mac sleeps."
                  : `Chats, specialists and code run on ${hostLabel}, even when this device sleeps.`
              }
            >
              <Disclosure summary="Host details and reply time">
                <dl className="conn-facts">
                  {linkInUse ? (
                    <Fact label="Name">
                      {onThisMac || isKeyName(active?.host ?? linkInUse.host) ? (
                        atStart(hostLabel)
                      ) : (
                        <code className="conn-code">{active?.host ?? linkInUse.host ?? "—"}</code>
                      )}
                    </Fact>
                  ) : (
                    <Fact label="Address">
                      <code className="conn-code">
                        {active?.base ?? paired?.baseUrl ?? "Not paired"}
                      </code>
                    </Fact>
                  )}
                  {health?.state === "ok" && (
                    <Fact label="Reply time">{formatLatency(health.value.latencyMs)}</Fact>
                  )}
                  <Fact label={`This ${device}`}>
                    {active ? (
                      <>
                        “{active.label}”
                        {active.admin && (
                          <Badge color={theme.warning} className="conn-inline-badge">
                            Admin
                          </Badge>
                        )}
                      </>
                    ) : (
                      "Not paired"
                    )}
                  </Fact>
                  {paired && <Fact label="Paired">{relTime(paired.pairedAt)}</Fact>}
                </dl>
                {verdict && (
                  <ul className="cx-checks" aria-label="What was checked">
                    {verdict.checks.map((c) => (
                      <li key={c.label}>
                        <span>{c.label}</span>: <span>{c.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Disclosure>
              {keptAwake && (
                <p className="settings-desc">
                  {`Kleio keeps ${hostLabel} awake while a run is going. Closing the lid still sleeps it.`}
                </p>
              )}
            </Section>
            <LinkCard
              link={link}
              setLink={setLink}
              device={device}
              hostLabel={hostLabel}
              quoteText={notices.state === "ok" ? notices.quoteText : null}
              onPaired={() => void refreshRemote()}
              byAddress={active !== null && link?.active !== true}
              admin={active?.admin ?? false}
            />

            {active && <RelaysCard admin={active.admin} hostLabel={hostLabel} />}

            {!phone && overLink === false && (
              <TailscaleCard net={checks === null ? undefined : checks.net} hostLabel={hostLabel} />
            )}
          </>
        )}
      </div>
      {paired && (
        <RemoveGroup>
          <RemoveItem
            what={`This ${device}'s pairing with ${onThisMac ? "its own host" : hostLabel}`}
            ask="Forget this connection"
            confirm="Forget this connection"
            busyText="Forgetting…"
            hintFirst
            hint={<ForgetHint onThisMac={onThisMac} />}
            key={paired.deviceId}
            onRemove={() => forgetHost(paired, refreshRemote)}
            describeError={explainError}
          />
        </RemoveGroup>
      )}
    </div>
  );
}

function Section({
  title,
  badge,
  lead,
  titleRef,
  children,
}: {
  title: string;
  badge?: React.ReactNode;
  lead: string;
  /** The heading, for moving focus to it. */
  titleRef?: React.Ref<HTMLHeadingElement>;
  children?: React.ReactNode;
}): React.ReactElement {
  const heading = (
    <h3 className="settings-section-title" ref={titleRef} tabIndex={-1}>
      {title}
    </h3>
  );
  return (
    <section className="settings-card" aria-label={title}>
      <div className="settings-section-head">
        {badge ? (
          <div className="settings-card-title-row">
            <div className="settings-card-titles">{heading}</div>
            {badge}
          </div>
        ) : (
          heading
        )}
        {lead && <p className="settings-desc">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="conn-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// ─── Tailscale (Mac only: the iPhone app can't read the phone's Tailscale) ──

function TailscaleCard({
  net,
  hostLabel,
}: {
  /** `undefined` until the first check finishes. */
  net: Checked<TailscaleStatus> | null | undefined;
  hostLabel: string;
}): React.ReactElement {
  const ts = net?.state === "ok" ? net.value : null;
  return (
    <Section
      title="Tailscale"
      // Never folded: what is open to the internet stays in view.
      lead="The private network between your devices. Nothing is open to the internet."
    >
      {net === undefined ? (
        <p className="settings-desc">Checking Tailscale on this Mac…</p>
      ) : !ts ? (
        <p className="settings-desc">Couldn't read Tailscale's settings on this Mac.</p>
      ) : !ts.installed ? (
        <p className="settings-desc">Not installed on this Mac yet.</p>
      ) : !ts.running ? (
        <p className="settings-desc">
          Tailscale isn't connected on this Mac, so there's nothing to show yet.
        </p>
      ) : (
        <Disclosure summary="Tailscale account and addresses">
          <dl className="conn-facts">
            {ts.tailnet && <Fact label="Account">{ts.tailnet}</Fact>}
            {ts.self && <Fact label="This Mac">{ts.self.name}</Fact>}
            {ts.host?.ip && (
              <Fact label={atStart(hostLabel)}>
                <code className="conn-code">{ts.host.ip}</code>
              </Fact>
            )}
            {ts.version && <Fact label="Version">{ts.version.split("-")[0]}</Fact>}
          </dl>
        </Disclosure>
      )}
      {ts && ts.health.length > 0 && (
        <div className="conn-health-box">
          <p className="conn-fix-title">Tailscale says</p>
          <ul className="conn-health">
            {ts.health.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

// ─── Kleio's link ───────────────────────────────────────────────────────────

/** `14:06:21`, this device's time. */
function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour12: false });
}

function LinkBadge({ link }: { link: LinkStatus }): React.ReactElement {
  if (!link.active) {
    return link.paired ? (
      <Badge color={theme.warning}>Not in use</Badge>
    ) : (
      <Badge>Not paired</Badge>
    );
  }
  if (link.error !== null || !link.running) return <Badge color={theme.error}>Not running</Badge>;
  if (link.refusal !== null) return <Badge color={theme.error}>Turned away</Badge>;
  if (!link.connected) {
    return <Badge color={theme.warning}>{link.dialling ? "Reconnecting" : "Not connected"}</Badge>;
  }
  if (link.rateLimited) return <Badge color={theme.warning}>Slowed</Badge>;
  return link.path === "direct" ? (
    <Badge color={theme.success}>Direct</Badge>
  ) : (
    <Badge>Relay</Badge>
  );
}

/** Which way the open connection goes. */
function linkPath(link: LinkStatus): React.ReactNode {
  if (!link.connected) {
    return link.dialling ? "Reconnecting…" : "No connection open. The next request dials.";
  }
  if (link.path === "direct") {
    return (
      <>
        Direct <code className="conn-code">{link.pathAddr}</code>
      </>
    );
  }
  if (link.path !== "relay") return "Connected";
  const own = relayHost(link.pathAddr);
  const through = link.pathN0
    ? "Through n0's public relay"
    : `Through your relay${own ? ` (${own})` : ""}`;
  return link.rateLimited ? `${through}, slowed by the relay` : through;
}

/** The host's relay, by name: one of n0's, or the host's own. */
function linkRelay(link: LinkStatus): React.ReactNode {
  const host = relayHost(link.relay);
  if (!host) return "—";
  const name = <code className="conn-code">{host}</code>;
  return link.relayN0 ? <>n0&apos;s public relay {name}</> : name;
}

/** A part of a card that opens on request. */
function Disclosure({
  summary,
  onOpen,
  children,
}: {
  summary: string;
  onOpen?: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <details
      className="conn-disclosure"
      onToggle={(e) => {
        if (e.currentTarget.open) onOpen?.();
      }}
    >
      <summary className="conn-disclosure-summary">
        <CaretRightIcon
          size={13}
          weight="bold"
          aria-hidden="true"
          className="conn-disclosure-caret"
        />
        {summary}
      </summary>
      <div className="conn-disclosure-body">{children}</div>
    </details>
  );
}

/**
 * The link card, the page's main one: that the link is end-to-end encrypted
 * and what isn't, which way it goes and through which relay, its numbers and
 * path events under Details, and pairing by the host's address under
 * Advanced. A device not paired over the link pairs here too. Nothing in a
 * build without the link.
 */
function LinkCard({
  link,
  setLink,
  device,
  hostLabel,
  quoteText,
  onPaired,
  byAddress,
  admin,
}: {
  /** `undefined` until the link answers; `null` in a build without it. */
  link: LinkStatus | null | undefined;
  setLink: (status: LinkStatus) => void;
  device: Device;
  hostLabel: string;
  /** Whether the host's notifications quote what was said; null while unknown. */
  quoteText: boolean | null;
  onPaired: () => void;
  /** This launch reaches the host by its address (Tailscale), not the link. */
  byAddress: boolean;
  /** This device is an admin on the host. */
  admin: boolean;
}): React.ReactElement | null {
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [ticket, setTicket] = useState<{ ticket: string; check: TicketCheck } | null>(null);
  const [label, setLabel] = useState("");
  const [switchStatus, setSwitchStatus] = useState<SwitchStatus | null>(null);
  const [removing, setRemoving] = useState(false);

  // A switch's cleanup, while there's an old pairing to put away (switch.rs).
  useEffect(() => {
    if (!link?.paired) return;
    let live = true;
    kleioLink.switchStatus().then(
      (s) => live && setSwitchStatus(s),
      () => live && setSwitchStatus(null),
    );
    return () => {
      live = false;
    };
  }, [link?.paired, link?.connected]);
  if (!link) return null;

  /** An admin device switches with an admin code of its own: one confirmation, nothing to paste. */
  async function switchHere(): Promise<void> {
    setError(null);
    setChecking(true);
    try {
      const offer = await kleio.offer(true);
      if (!offer.ticket) {
        setError(noTicketWords(offer.ticketError));
        return;
      }
      setTicket({ ticket: offer.ticket, check: await kleioLink.checkTicket(offer.ticket) });
    } catch (e) {
      setError(explainError(e));
    } finally {
      setChecking(false);
    }
  }

  async function removeOld(): Promise<void> {
    setError(null);
    setRemoving(true);
    try {
      await kleioLink.removeOld();
      setSwitchStatus(await kleioLink.switchStatus().catch(() => null));
      onPaired();
    } catch (e) {
      setError(explainError(e));
    } finally {
      setRemoving(false);
    }
  }

  async function openTicket(text: string): Promise<void> {
    setError(null);
    const route = readTicket(text);
    if (route.kind !== "link") {
      setError(
        route.kind === "v2"
          ? "That's a Tailscale pairing ticket. This card pairs over the Kleio link."
          : route.error,
      );
      return;
    }
    setChecking(true);
    try {
      setTicket({ ticket: route.ticket, check: await kleioLink.checkTicket(route.ticket) });
    } catch (e) {
      setError(explainError(e));
    } finally {
      setChecking(false);
    }
  }

  // This launch goes over the link, even after its pairing is set aside.
  const inUse = link.active && link.error === null;
  const phone = device === "iPhone";
  return (
    <SettingsCard
      title="Kleio's link"
      badge={<LinkBadge link={link} />}
      description={
        link.active
          ? hostLabel === THIS_MAC
            ? `Kleio's host is on this ${device}. Chats from your other devices travel to it end-to-end encrypted. Relays pass them on but can't read them.`
            : `Your chats travel end-to-end encrypted between this ${device} and ${hostLabel}. Relays pass them on but can't read them.`
          : "Reaches your host from anywhere, end-to-end encrypted, with no Tailscale needed."
      }
    >
      {link.active && <p className="settings-desc">{notificationsLine(device, quoteText)}</p>}
      {!link.paired && !link.active ? (
        ticket ? (
          <LinkConfirm
            ticket={ticket.ticket}
            check={ticket.check}
            label={label}
            onLabel={setLabel}
            onBack={() => setTicket(null)}
            onPaired={(now) => {
              if (now) setLink(now);
              setTicket(null);
              onPaired();
            }}
          />
        ) : (
          <>
            <p className="settings-desc">
              {byAddress ? switchWords(device, hostLabel, admin) : "Not paired over the link."}
            </p>
            {byAddress && admin && (
              <div className="conn-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={checking}
                  onClick={() => void switchHere()}
                >
                  {checking ? "Making a pair code…" : "Switch to Kleio's link"}
                </button>
              </div>
            )}
            {phone && <TicketScan busy={checking} onTicket={(text) => void openTicket(text)} />}
            {takesPairingText(link) && (
              <TicketPaste busy={checking} onTicket={(text) => void openTicket(text)} />
            )}
          </>
        )
      ) : !link.active ? (
        <p className="settings-desc">
          Paired over the link with {link.host ? shortHost(link.host) : "the host"}.{" "}
          {phone ? "Close Kleio and open it again to use it." : "Restart Kleio to use it."}
          {byAddress &&
            ` Your pairing over Tailscale stays until the link has reached ${hostLabel}, as the way back.`}
        </p>
      ) : !link.paired ? (
        <p className="settings-desc">
          This {device}&apos;s link pairing was removed. Kleio keeps using the link until{" "}
          {phone ? "you close it and open it again." : "it restarts."}
        </p>
      ) : null}
      {/* Over the link, the verdict above says why it isn't running. */}
      {!link.active && link.error !== null && (
        <p className="conn-bad" role="alert">
          {link.error}
        </p>
      )}
      {(link.paired || link.active) && (
        <Disclosure summary="Link addresses and round trip">
          <dl className="conn-facts">
            {inUse && (
              <>
                <Fact label="Path">{linkPath(link)}</Fact>
                <Fact label="Round trip">
                  {link.connected && link.rttMs !== null ? formatLatency(link.rttMs) : "—"}
                </Fact>
              </>
            )}
            <Fact label="Relay">{linkRelay(link)}</Fact>
          </dl>
        </Disclosure>
      )}
      {inUse && link.relayN0 && (
        <Disclosure summary="Public relay limits">
          <p className="settings-desc">{N0_RELAY_LINE}</p>
        </Disclosure>
      )}
      {switchStatus && switchStatus.state !== "none" && (
        <SwitchCleanup
          status={switchStatus}
          device={device}
          hostLabel={hostLabel}
          removing={removing}
          onRemove={() => void removeOld()}
        />
      )}
      {error && (
        <p className="conn-bad" role="alert">
          {error}
        </p>
      )}
      {inUse && <LinkDetails link={link} />}
      <p className="settings-desc">
        To change how this {device} reaches its host, connect over your own network.
      </p>
      <Disclosure summary="Advanced: connect over your own network">
        <OwnNetworkForm
          device={device}
          hostLabel={hostLabel}
          linkPaired={link.paired}
          onPaired={onPaired}
        />
      </Disclosure>
    </SettingsCard>
  );
}

/** What a device paired by address is told: how it reaches the host now, then the offer to switch. */
function switchParts(
  device: Device,
  hostLabel: string,
  admin: boolean,
): { now: string; offer: string } {
  const how = admin
    ? `It pairs again with a code of its own, so this ${device} stays an admin.`
    : device === "iPhone"
      ? "Scan a pairing QR code from an admin device's Settings → Connection."
      : "Paste pairing text from an admin device's Settings → Connection.";
  return {
    now: `This ${device} reaches ${hostLabel} over Tailscale.`,
    offer: `Switch to Kleio's link: no Tailscale needed. ${how} Your pairing over Tailscale stays until the link has reached ${hostLabel}.`,
  };
}

/** What a device paired by address is offered, to switch to the link. */
export function switchWords(device: Device, hostLabel: string, admin: boolean): string {
  const { now, offer } = switchParts(device, hostLabel, admin);
  return `${now} ${offer}`;
}

/** What the switch's cleanup is waiting for, and the way out when the host refused. */
function SwitchCleanup({
  status,
  device,
  hostLabel,
  removing,
  onRemove,
}: {
  status: SwitchStatus;
  device: Device;
  hostLabel: string;
  removing: boolean;
  onRemove: () => void;
}): React.ReactElement | null {
  const old = `This ${device}'s old pairing over Tailscale`;
  switch (status.state) {
    case "none":
      return null;
    case "waiting-for-link":
      return (
        <p className="settings-desc">
          {old} stays until the link has reached {hostLabel}: it's the way back.
        </p>
      );
    case "pending":
      return <p className="settings-desc">{old} is removed the next time the link connects.</p>;
    case "waiting-for-host":
      return (
        <p className="settings-desc" role="status">
          {old} is removed once {hostLabel} answers over Tailscale. Kleio tries again each time the
          link connects.{status.reason ? ` Last try: ${status.reason}` : ""}
        </p>
      );
    case "unfinished":
      return (
        <p className="settings-desc" role="status">
          {hostLabel} dropped {old.replace("This", "this")}, but a part of it is still on this{" "}
          {device}. Kleio removes it the next time the link connects.
          {status.reason ? ` (${status.reason})` : ""}
        </p>
      );
    case "refused":
      return (
        <>
          <p className="conn-bad" role="alert">
            {status.reason ?? `${hostLabel} won't remove ${old.replace("This", "this")}.`} The link
            works, so it can be removed from this {device}. {hostLabel} lists it until an admin
            revokes it.
          </p>
          <div className="conn-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={removing}
              onClick={onRemove}
            >
              {removing ? "Removing…" : `Remove it from this ${device}`}
            </button>
          </div>
        </>
      );
  }
}

/** The link's numbers and recent path events, for a closer look. */
function LinkDetails({ link }: { link: LinkStatus }): React.ReactElement {
  const eventsRef = useRef<HTMLDivElement>(null);
  const { catchUp, handlers: followHandlers } = useFollowLatest(eventsRef);
  // Each refresh replaces the events: a reader at the newest is carried
  // along, one scrolled up to read isn't.
  useEffect(() => {
    catchUp();
  }, [link.events, catchUp]);
  const events = link.events.slice(-LINK_EVENTS_SHOWN);
  return (
    // Closed, the box has no height to scroll; opened, it starts at the newest.
    <Disclosure summary="Link history and diagnostics" onOpen={catchUp}>
      <dl className="conn-facts">
        <Fact label="Connected">
          {link.connected && link.connectedSinceMs !== null
            ? `Since ${clock(link.connectedSinceMs)}, ${relTime(new Date(link.connectedSinceMs).toISOString())}`
            : "—"}
        </Fact>
        <Fact label="Redials">{String(link.redials)}</Fact>
        <Fact label="Last resume">
          {link.lastResumeMs !== null ? formatLatency(link.lastResumeMs) : "None yet"}
        </Fact>
        {link.hostKey && (
          <Fact label="Host key">
            <code className="conn-code">{link.hostKey.slice(0, 10)}…</code>
          </Fact>
        )}
      </dl>
      <div>
        <p className="conn-fix-title" id="conn-link-events">
          Path events
        </p>
        <div
          ref={eventsRef}
          className="conn-link-events-box"
          role="region"
          aria-labelledby="conn-link-events"
          tabIndex={0}
          {...followHandlers}
        >
          {events.length === 0 ? (
            <p className="settings-desc">None yet.</p>
          ) : (
            <ol className="conn-link-events" aria-labelledby="conn-link-events">
              {events.map((event, i) => (
                <li key={`${event.atMs}:${i}`}>
                  <time dateTime={new Date(event.atMs).toISOString()}>{clock(event.atMs)}</time>
                  <span>{event.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </Disclosure>
  );
}

/**
 * What a pairing by address says about the link pairing it set aside, from
 * what that pairing's host said when asked to remove it. `sticky`: it stays
 * until dismissed, as the host still lists it.
 */
function setAsideWords(
  setAside: Forgot | null,
  device: Device,
): { message: string; tone: ToastTone; sticky: boolean } | null {
  switch (setAside?.onHost) {
    case "removed":
      return {
        message: `The host removed this ${device}'s link pairing.`,
        tone: "success",
        sticky: false,
      };
    case "refused":
      return {
        message: `This ${device}'s link pairing was set aside here. The host turned its token away (HTTP 401), so it may have been revoked already. If the host still lists it, an admin can revoke it.`,
        tone: "warning",
        sticky: true,
      };
    case "notRemoved":
      return {
        message: `This ${device}'s link pairing was set aside here only: ${setAside.reason}. The host lists it until an admin revokes it.`,
        tone: "warning",
        sticky: true,
      };
    default:
      return null;
  }
}

/**
 * Today's pairing form, for a host this device reaches over Tailscale,
 * another VPN or its own network: its https address and a pair code. The
 * pairing replaces this device's from the next launch (`kleio_pair`). A
 * link pairing it replaces is set aside, and its host asked to remove it.
 */
function OwnNetworkForm({
  device,
  hostLabel,
  linkPaired,
  onPaired,
}: {
  device: Device;
  hostLabel: string;
  linkPaired: boolean;
  onPaired: () => void;
}): React.ReactElement {
  const [baseUrl, setBaseUrl] = useState("");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const paired = await kleio.pair(baseUrl, code, label);
      const words = setAsideWords(paired.setAside, device);
      if (words?.sticky) toast(words.message, words.tone, 0);
      else if (words) toast(words.message, words.tone);
      await kleio.activatePairing();
      setDone(true);
      onPaired();
    } catch (e) {
      setError(explainError(e));
    } finally {
      setBusy(false);
    }
  }

  if (done) return <RestartNotice what="Paired over your own network." />;
  return (
    <form
      className="conn-own-network"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="settings-desc">
        For a host this {device} reaches over Tailscale, another VPN or your own network, at an
        https address. Run <code className="conn-code">kleio-host pair</code> on {hostLabel} for a
        code.
      </p>
      <UrlPairFields
        baseUrl={baseUrl}
        code={code}
        label={label}
        onBaseUrl={setBaseUrl}
        onCode={setCode}
        onLabel={setLabel}
        busy={busy}
      />
      <p className="settings-desc">
        {linkPaired
          ? `Pairing here replaces this ${device}'s link pairing from the next launch, and asks ${hostLabel} to remove it. If it can't be reached, ${hostLabel} lists the link pairing until an admin revokes it.`
          : `Pairing here replaces this ${device}'s pairing from the next launch. ${hostLabel} still lists the old one until an admin revokes it.`}
      </p>
      {error && (
        <p className="conn-bad" role="alert">
          {error}
        </p>
      )}
      <div className="conn-row">
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={busy || !baseUrl || !code}
        >
          {busy ? "Pairing…" : "Pair"}
        </button>
      </div>
    </form>
  );
}

// ─── relays: the link's relay list, as an admin changes it ──────────────────

/** "Run your own relay" in kleio-link's README. */
const OWN_RELAY_DOCS =
  "https://github.com/fmckie/kleio/blob/main/packages/kleio-link/README.md#run-your-own-relay";

/** A relay in the list, in words: n0's, or its host name. */
export function relayName(entry: string): string {
  if (entry === "n0") return "n0's public relays";
  try {
    return new URL(entry).host;
  } catch {
    return entry;
  }
}

/** A relay's state, in words. */
const RELAY_STATE_WORDS: Record<RelayState, string> = {
  home: "In use",
  connecting: "Connecting",
  standby: "Ready",
  unreachable: "Can't be reached",
  untested: "Not tried yet",
  unknown: "Not known",
};

/** What a relay said to GET /ping, in words, when it didn't answer as a relay. */
export function pingWords(ping: RelayPing): string {
  if (ping.kind === "relay") return `${relayName(ping.relay)} answered in ${ping.ms} ms.`;
  return `${relayName(ping.relay)}: ${ping.detail}.`;
}

/** An address as typed, made a relay entry: https://<host>[:<port>]/. Null when it isn't one. */
export function relayEntryOf(typed: string): string | null {
  const t = typed.trim();
  if (t.toLowerCase() === "n0") return "n0";
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.pathname !== "/" || url.search || url.hash) return null;
  return url.href;
}

type RelaysState =
  | { state: "loading" }
  | { state: "ok"; list: RelayList }
  | { state: "error"; old: boolean; message: string };

function RelaysCard({
  admin,
  hostLabel,
}: {
  admin: boolean;
  hostLabel: string;
}): React.ReactElement {
  const [relays, setRelays] = useState<RelaysState>({ state: "loading" });
  const [draft, setDraft] = useState<string[] | null>(null);
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unanswered, setUnanswered] = useState<RelayPing[]>([]);
  const [confirmUse, setConfirmUse] = useState(false);
  const addId = useId();

  const load = useCallback(async () => {
    try {
      setRelays({ state: "ok", list: await relayList() });
    } catch (e) {
      const old = e instanceof KleioApiError && (e.status === 404 || e.status === 403);
      setRelays({ state: "error", old, message: explainError(e) });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (relays.state !== "ok") {
    return (
      <SettingsCard title="Relays" description="Relays help your devices find this host.">
        <p className="settings-desc">
          {relays.state === "loading"
            ? "Checking…"
            : relays.old
              ? `Kleio on ${hostLabel} can't change its relays yet. Update it to choose.`
              : relays.message}
        </p>
        {relays.state === "error" && !relays.old && (
          <button className="btn btn-ghost" onClick={() => void load()}>
            Retry
          </button>
        )}
      </SettingsCard>
    );
  }
  const list = relays.list;
  const entries = draft ?? list.relays.map((r) => r.entry);
  const changed = draft !== null && draft.join("\n") !== list.relays.map((r) => r.entry).join("\n");
  const rowOf = (entry: string): RelayRow | undefined => list.relays.find((r) => r.entry === entry);

  function edit(next: string[]): void {
    setDraft(next);
    setError(null);
    setUnanswered([]);
  }

  function add(): void {
    const entry = relayEntryOf(adding);
    if (entry === null) {
      setError("Type a relay's https address, such as https://relay.example.com/.");
      return;
    }
    if (entries.includes(entry)) {
      setError(`${relayName(entry)} is in the list already.`);
      return;
    }
    edit([entry, ...entries]);
    setAdding("");
  }

  async function save(force: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const { list: saved } = await setRelayList(list.listVersion, entries, force);
      setRelays({ state: "ok", list: saved });
      setDraft(null);
      setUnanswered([]);
      toast(
        saved.inUse
          ? "Relays saved. The host uses them now."
          : `Relays saved. The host moves once ${waitingWords(saved.waiting)} have the new list.`,
        "success",
      );
    } catch (e) {
      const pings = refusedPings(e);
      if (pings.length > 0) {
        setUnanswered(pings.filter((p) => p.kind !== "relay"));
      } else if (e instanceof KleioApiError && e.status === 409) {
        setError(
          "The relays changed on another device. Here they are now; make your change again.",
        );
        setDraft(null);
        await load();
      } else {
        setError(explainError(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function adoptNow(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      setRelays({ state: "ok", list: await adoptRelayList(list.listVersion) });
      setConfirmUse(false);
      toast("The host uses the new relays now.", "success");
    } catch (e) {
      if (e instanceof KleioApiError && e.status === 409) await load();
      setError(explainError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Relays" lead="Your devices find this host through these, in order.">
      {!list.inUse && (
        <p className="settings-desc" role="status">
          The host stays on relays every device knows until {waitingWords(list.waiting)}{" "}
          {list.waiting === 1 ? "has" : "have"} the new list
          {list.waitingFor && list.waitingFor.length > 0
            ? `: ${list.waitingFor.map((d) => d.label).join(", ")}`
            : ""}
          . A device opens Kleio to get it.
        </p>
      )}

      {unanswered.length > 0 && (
        <div className="conn-bad conn-relay-unanswered" role="alert">
          <p>
            {unanswered.length === 1 ? "This relay doesn't" : "These relays don't"} answer as a
            relay does:
          </p>
          <ul>
            {unanswered.map((p) => (
              <li key={p.relay}>{pingWords(p)}</li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p className="conn-bad" role="alert">
          {error}
        </p>
      )}
      <Disclosure summary={admin ? "View and edit relays" : "View relays"}>
        <p className="settings-desc">
          n0's relays are free and shared, and slow big downloads to about 1 MB/s. A relay of your
          own is faster.
        </p>
        <ol className="conn-devices" aria-label="Relays, in order">
          {entries.map((entry, i) => {
            const row = rowOf(entry);
            return (
              <li key={entry} className="conn-device">
                <span className="conn-device-main">
                  <span className="conn-device-name">
                    {relayName(entry)}
                    {list.hostRelay !== null && row?.state === "home" && (
                      <Badge color={theme.success} className="conn-inline-badge">
                        In use
                      </Badge>
                    )}
                    {(row === undefined || row.new) && (
                      <Badge color={theme.info} className="conn-inline-badge">
                        New
                      </Badge>
                    )}
                  </span>
                  <span className="conn-device-sub">
                    {row === undefined
                      ? "Not saved yet"
                      : row.state === "home"
                        ? entry === "n0"
                          ? "The host is on one of them"
                          : "The host is on it"
                        : RELAY_STATE_WORDS[row.state]}
                  </span>
                </span>
                {admin && (
                  <span className="conn-inline-confirm conn-relay-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Move up: ${relayName(entry)}`}
                      disabled={busy || i === 0}
                      onClick={() => {
                        const next = [...entries];
                        [next[i - 1], next[i]] = [entry, next[i - 1] ?? entry];
                        edit(next);
                      }}
                    >
                      <ArrowUpIcon size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Remove: ${relayName(entry)}`}
                      disabled={busy || entries.length === 1}
                      onClick={() => edit(entries.filter((e) => e !== entry))}
                    >
                      <TrashIcon size={14} aria-hidden="true" />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>

        {admin ? (
          <>
            {entries.length < 4 && (
              <form
                className="conn-row conn-relay-add"
                onSubmit={(e) => {
                  e.preventDefault();
                  add();
                }}
              >
                <label className="sr-only" htmlFor={addId}>
                  A relay's address
                </label>
                <input
                  id={addId}
                  className="modal-input"
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="https://relay.example.com/"
                  value={adding}
                  disabled={busy}
                  onChange={(e) => setAdding(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-ghost btn-sm"
                  disabled={busy || adding.trim() === ""}
                >
                  Add
                </button>
              </form>
            )}
            {confirmUse && !changed && !list.inUse && (
              <p className="settings-desc">
                The host moves at once. A device without the new list then pairs again.
              </p>
            )}
            <div className="conn-row">
              {changed && (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => edit(list.relays.map((r) => r.entry))}
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => void save(unanswered.length > 0)}
                  >
                    {busy ? "Saving…" : unanswered.length > 0 ? "Save anyway" : "Save"}
                  </button>
                </>
              )}
              {!changed &&
                !list.inUse &&
                (confirmUse ? (
                  <span className="conn-inline-confirm">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={busy}
                      onClick={() => setConfirmUse(false)}
                    >
                      Keep waiting
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => void adoptNow()}
                    >
                      Use it now
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmUse(true)}
                  >
                    Use it now…
                  </button>
                ))}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void openUrl(OWN_RELAY_DOCS)}
              >
                Run your own relay
              </button>
            </div>
          </>
        ) : (
          <p className="settings-desc">Only an admin device can change the relays.</p>
        )}
      </Disclosure>
    </Section>
  );
}

/** "1 device" or "3 devices". */
function waitingWords(n: number): string {
  return n === 1 ? "1 device" : `${n} devices`;
}

// ─── pair a device: a one-time pairing QR code ──────────────────────────────

function confirmationPrompt(): string {
  return isPhone() ? "Confirm with Face ID or Touch ID…" : "Confirm on your Mac…";
}

function isAuthenticationError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "kind" in error &&
    (error.kind === "denied" || error.kind === "unavailable")
  );
}

function PairDeviceCard({
  authError,
  setAuthError,
  arrive,
  baseUrl,
  admin,
  onDone,
}: {
  authError: string | null;
  setAuthError: (error: string | null) => void;
  arrive: boolean;
  /** The address this device reaches the host at, for a Tailscale QR code
   *  when the host gives no link ticket. */
  baseUrl: string | null;
  admin: boolean;
  /** Once the code on show closes, with why (PairingOffer's `onDone`). */
  onDone: (how: OfferEnd) => void;
}): React.ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (arrive) focusSection(heading.current);
  }, [arrive]);
  const [offer, setOffer] = useState<PairOffer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [owner, setOwner] = useState(false);
  // Closing the disclosure during biometric confirmation must withdraw the late offer too.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  useWithdrawOnClose(offer);

  const done = useCallback(
    (how: OfferEnd) => {
      setOffer(null);
      onDone(how);
    },
    [onDone],
  );

  async function mint(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    setAuthError(null);
    try {
      const next = await kleio.offer(owner);
      setOwner(false);
      if (open.current) setOffer(next);
      else await withdrawOffer(next);
    } catch (e) {
      if (!open.current) return;
      if (isAuthenticationError(e)) setAuthError(explainError(e));
      else setError(explainError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Pair a device"
      titleRef={heading}
      lead={
        admin
          ? offer
            ? ""
            : pairingIntro
          : "On an admin device, open Settings → Connection → Pair a device."
      }
    >
      {!admin ? (
        <p className="settings-desc">
          Only an admin device can pair another device. Ask an administrator for a code, or have the
          host owner run <code className="conn-code">kleio-host pair</code>: an iPhone scans its QR
          code, and a Mac pastes its pairing text.
        </p>
      ) : offer ? (
        <PairingOffer offer={offer} baseUrl={baseUrl} onDone={done} />
      ) : (
        <div className="conn-pair-start">
          <ShieldCheckIcon size={20} weight="duotone" aria-hidden="true" />
          <div className="conn-next-device">
            <div aria-live="polite" aria-atomic="true">
              <PairingAccess admin={owner} />
            </div>
            <label className="modal-radio">
              <input
                type="checkbox"
                checked={owner}
                disabled={busy}
                onChange={(e) => setOwner(e.target.checked)}
              />
              Grant admin access to my own device for chat and remote coding
            </label>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void mint()}
          >
            {busy ? confirmationPrompt() : "Show pairing code"}
          </button>
        </div>
      )}
      {(authError || error) && (
        <p className="conn-bad" role="alert">
          {authError ?? error}
        </p>
      )}
    </Section>
  );
}

// ─── devices ────────────────────────────────────────────────────────────────

/** The host's devices as the page holds them, once asked for. */
interface DeviceList {
  /** `null` until shown: showing them requires confirmation. */
  devices: PairedDevice[] | null;
  /** The ones not revoked. */
  live: PairedDevice[];
  /** When the list was loaded: what New is measured from. */
  readAt: number;
  error: string | null;
  pairAuthError: string | null;
  setPairAuthError: (error: string | null) => void;
  busy: boolean;
  load: () => Promise<void>;
  /** Revokes one and says so. Throws when the host wouldn't. */
  revoke: (device: PairedDevice) => Promise<void>;
}

function useDevices(
  host: string | null,
  /** How many devices Pair a device has paired on this page. */
  pairings: number,
  onChanged: () => void,
): DeviceList {
  const enabled = host !== null;
  const revoked = useRevokedDevices(host);
  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  const [readAt, setReadAt] = useState(0);
  // Both actions use the same unlock. Show its failure only by the last action.
  const [auth, setAuth] = useState<{ pair: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const request = useRef(0);
  const loading = useRef(false);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const load = useCallback(
    async (quiet = false): Promise<void> => {
      if (!enabled || loading.current) return;
      const id = ++request.current;
      loading.current = true;
      if (!quiet) {
        setBusy(true);
        setAuth(null);
      }
      try {
        const next = await kleio.devices(quiet);
        if (request.current !== id) return;
        setDevices(next);
        setReadAt(Date.now());
        setError(null);
      } catch (e) {
        if (request.current !== id) return;
        if (typeof e === "object" && e !== null && "kind" in e && e.kind === "locked") {
          setDevices(null);
          setError(null);
        } else if (isAuthenticationError(e)) {
          setError(null);
          setAuth({ pair: false, message: explainError(e) });
        } else {
          setError(explainError(e));
        }
      } finally {
        if (request.current === id) {
          loading.current = false;
          setBusy(false);
        }
      }
    },
    [enabled],
  );

  const shown = devices !== null;
  useEffect(() => {
    if (!enabled) return;
    if (!shown) return;
    const sync = () => {
      if (document.visibilityState !== "hidden") void load(true);
    };
    const timer = window.setInterval(sync, REFRESH_MS);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [enabled, shown, load]);

  const listedPairings = useRef(pairings);
  useEffect(() => {
    if (busy || pairings === listedPairings.current) return;
    listedPairings.current = pairings;
    if (!shown) return;
    // Supersede an older quiet poll, never an explicit load or revocation.
    loading.current = false;
    void load(true);
  }, [pairings, shown, load, busy]);

  async function revoke(device: PairedDevice): Promise<void> {
    // An earlier refresh must not put the revoked row back.
    if (host === null) throw new Error("Reconnect to manage devices.");
    const id = ++request.current;
    loading.current = true;
    setBusy(true);
    try {
      const next = await revokeDevice(host, device.deviceId);
      if (request.current !== id) return;
      setDevices(next);
      setError(null);
      setReadAt(Date.now());
      toast(`${device.label} revoked.`, "success");
      onChanged();
    } finally {
      if (request.current === id) {
        loading.current = false;
        setBusy(false);
      }
    }
  }

  const live = (devices ?? []).filter((d) => !d.revoked && !revoked.has(d.deviceId));
  return {
    devices,
    live,
    readAt,
    busy,
    load,
    revoke,
    error: auth && !auth.pair ? auth.message : error,
    pairAuthError: auth?.pair ? auth.message : null,
    setPairAuthError: (message) => setAuth(message ? { pair: true, message } : null),
  };
}

function DevicesCard({
  active,
  local,
  hostLabel,
  pairings,
  onChanged,
  arrive,
  onDone,
}: {
  active: ActiveRemote;
  local: boolean;
  hostLabel: string;
  pairings: number;
  onChanged: () => void;
  arrive: boolean;
  onDone: (how: OfferEnd) => void;
}): React.ReactElement {
  const list = useDevices(active.admin ? active.host : null, pairings, onChanged);
  const { devices, live, readAt, error, busy, load } = list;
  const [pair, setPair] = useState(arrive);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const pairId = useId();
  const others = active.admin ? live.filter((d) => d.deviceId !== active.deviceId) : [];
  const self = live.find((d) => d.deviceId === active.deviceId);
  const SelfIcon = isPhone() ? DeviceMobileIcon : DesktopIcon;
  useEffect(() => {
    if (focusIndex === null) return;
    if (!error) {
      const next =
        rows.current?.querySelectorAll<HTMLButtonElement>(".cx-device-toggle")[focusIndex];
      (next ?? title.current)?.focus();
    }
    setFocusIndex(null);
  }, [focusIndex, error]);

  return (
    <section className="cx-devices" aria-label="Devices">
      <div className="cx-heading">
        <h2 className="st-label" tabIndex={-1} ref={title}>
          Devices
        </h2>
        <div className="cx-device-actions">
          {active.admin && devices && (
            <button
              type="button"
              className="btn btn-icon btn-ghost cx-refresh"
              aria-label="Refresh devices"
              title="Refresh devices"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) void load();
              }}
            >
              <ArrowClockwiseIcon size={20} aria-hidden="true" />
            </button>
          )}
          <button
            className={`btn ${pair || !active.admin ? "btn-ghost" : "btn-primary"} cx-add`}
            type="button"
            aria-label="Pair a device"
            title="Pair a device"
            aria-expanded={pair}
            aria-controls={pairId}
            onClick={() => {
              setSelected(null);
              if (list.pairAuthError) list.setPairAuthError(null);
              setPair(!pair);
            }}
          >
            <PlusIcon size={18} weight="bold" aria-hidden="true" />
            Pair a device
          </button>
        </div>
      </div>
      <div id={pairId} hidden={!pair}>
        {pair && (
          <PairDeviceCard
            authError={list.pairAuthError}
            setAuthError={list.setPairAuthError}
            arrive={arrive}
            baseUrl={active.base}
            admin={active.admin}
            onDone={(how) => {
              if (how === "paired") {
                setPair(false);
                setSelected(null);
                title.current?.focus();
              }
              onDone(how);
            }}
          />
        )}
      </div>
      <ul className="cx-device-list" ref={rows}>
        {!local && (
          <li className="cx-device-line">
            <HardDrivesIcon size={22} weight="duotone" aria-hidden="true" />
            <span>{atStart(hostLabel)}</span>
            <span>Host</span>
          </li>
        )}
        <li className="cx-device-line">
          <SelfIcon size={22} weight="duotone" aria-hidden="true" />
          <span>{self?.label || active.label}</span>
          <span>{local ? "This Mac (host)" : isPhone() ? "This iPhone" : "This Mac"}</span>
        </li>
        {others.map((d, i) => {
          const expanded = selected === d.deviceId;
          const Icon = /iphone|ipad|phone/i.test(d.label) ? DeviceMobileIcon : DesktopIcon;
          const recent = isNewDevice(d, active.deviceId, readAt);
          return (
            <li key={d.deviceId}>
              <button
                type="button"
                className="cx-device-line cx-device-toggle"
                aria-expanded={expanded}
                disabled={busy}
                onClick={() => setSelected(expanded ? null : d.deviceId)}
              >
                <Icon size={22} weight="duotone" aria-hidden="true" />
                <span>
                  <span>{d.label}</span>{" "}
                  <span className="cx-seen">
                    {d.online && !error ? (
                      <span className="cx-online">Online</span>
                    ) : (
                      <span>{deviceSeen(d)}</span>
                    )}{" "}
                    {d.admin && <span>Admin</span>}
                  </span>
                </span>{" "}
                {recent && <Badge color={theme.info}>New</Badge>}
                <CaretRightIcon size={16} aria-hidden="true" />
              </button>
              {expanded && (
                <div className="st-danger cx-revoke">
                  <PairingAccess admin={d.admin} />
                  <RemoveItem
                    what={deviceDetails(d)}
                    ask="Revoke this device"
                    label={`Revoke this device: ${d.label}`}
                    confirm="Revoke"
                    busyText="Revoking…"
                    hintFirst
                    hint={revokeWarning(d)}
                    onRemove={async () => {
                      await list.revoke(d);
                      setSelected(null);
                      setFocusIndex(i);
                    }}
                    describeError={explainError}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {active.admin && devices === null && (
        <button
          type="button"
          className="st-text-btn cx-unlock"
          title={
            isPhone()
              ? "Show other devices with Face ID or Touch ID"
              : "Confirm on your Mac to show other devices"
          }
          aria-disabled={busy}
          onClick={async (event) => {
            if (busy) return;
            const button = event.currentTarget;
            await load();
            if (document.activeElement === button) setFocusIndex(0);
          }}
        >
          <LockSimpleIcon size={16} aria-hidden="true" />
          {busy ? confirmationPrompt() : error ? "Try again" : "Show other devices"}
        </button>
      )}
      {devices && busy && (
        <p className="settings-desc" role="status">
          Updating devices…
        </p>
      )}
      {devices && !others.length && !error && (
        <p className="settings-desc" role="status">
          No other devices paired.
        </p>
      )}
      {error && (
        <p className="conn-bad" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
