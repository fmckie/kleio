import { ConnectedMark, FirstChat } from "./FirstChat";
import { useCallback, useEffect, useRef, useState } from "react";
import { isSessionLost, onSessionRenewed, reconnectingWords } from "../session-renewal";
import {
  ArrowClockwiseIcon,
  BrainIcon,
  CaretRightIcon,
  CpuIcon,
  DeviceMobileIcon,
  HardDrivesIcon,
  MicrophoneIcon,
  PuzzlePieceIcon,
  SquaresFourIcon,
  WaveformIcon,
  type Icon,
} from "@phosphor-icons/react";
import {
  authStatusWithError,
  getLocalModels,
  subscribe,
  listMcpServers,
  listMemories,
  waitForReady,
  type AuthStatusResult,
} from "../agent";
import { localStorageOrNull, markSetupSeen } from "../app-entry-view";
import type { SettingsTabId } from "../SettingsScreen";
import { canHostHere } from "./thisMac";
import { isPhone } from "../platform";
import { hostRowWords } from "./AlwaysOn";
import { connectionState } from "./connectionState";
import { atStart, isThisMac, shortHost } from "./host-name";
import { askHostKind, rememberedHostKind, useHostReach, useHostReachWords } from "./hostReach";
import {
  errorText,
  getDictationSetup,
  getSetupStatus,
  getVoiceStatus,
  KleioApiError,
  listConnections,
  type ConnectionList,
  type DictationSetup,
  type HostKind,
  type SetupStatus,
  type VoiceStatus,
} from "./kleioApi";
import { quotableMemories } from "./quotableMemories";
import {
  FINISH_HEADLINE,
  finishLine,
  OverviewStepLine,
  OverviewWelcome,
  stepLine,
  useOverviewMoments,
} from "./OverviewMoments";
import { keyNotChecked, refusedProvider } from "../provider-state";
import { usableEndpoint } from "./privateModels";
import { CHAT_STEPS as REQUIRED } from "./overviewSeen";
import { leaveSettingsIntent } from "./settingsIntent";
import { useKleioRemote } from "./useKleioRemote";
import { VOICE_LABELS } from "./VoiceCard";
import { Fold } from "./refined/Fold";
import "./refined/settings-pages.css";

/**
 * A row's mark. `ok` is fine; `fault` is broken; `signin` and `unset` wait on
 * you; the rest (optional, waiting on the host, can't check, still asking)
 * are quiet.
 */
type Mark = "ok" | "fault" | "signin" | "unset" | "optional" | "waiting" | "unknown" | "checking";
type RowId =
  "groups" | "host" | "models" | "voice" | "apps" | "tools" | "dictation" | "brain" | "iphone";

interface RowState {
  mark: Mark;
  status: string;
  /** Still asking for the first time: the page waits for it before it speaks. */
  pending?: true;
  /** Couldn't be read: the status is announced and the row offers Try again. */
  failed?: true;
  /** Needs a key only the admin device can add: no action from here. */
  adminOnly?: true;
}
interface Row extends RowState {
  id: RowId;
  area: string;
  glyph: Icon;
  /** What it does for you: the row's first line. */
  benefit: string;
  tab: SettingsTabId;
  /** A quiet extra on a row that is fine (the host's "Keep it on"). */
  extra?: string;
  /** What you go without until it is put right: a card's second line. */
  stops?: string;
}

/** Coming back to the window re-reads everything, at most this often. */
export const REREAD_MS = 5_000;
/** How long a blank page waits for slow answers before showing the rows anyway. */
export const SETTLE_MS = 1_500;

/** An answer: undefined while asking, Error when it couldn't. Kept while re-asking. */
type Asked<T> = T | undefined | Error;

function useAsk<T>(ask: () => Promise<T>, tick: number): Asked<T> {
  const [value, setValue] = useState<Asked<T>>(undefined);
  useEffect(() => {
    let live = true;
    ask().then(
      (v) => live && setValue(v),
      (e: unknown) => live && setValue(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      live = false;
    };
    // Asked again on each tick; `ask` itself never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  return value;
}

/**
 * The providers, once this window's session is up: the host answers for a
 * session only, and Overview can open before there is one (a first run does).
 */
async function providersOnceReady(): Promise<AuthStatusResult> {
  await waitForReady().catch(() => {});
  return authStatusWithError();
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function partOfDay(hour: number): string {
  return hour < 5 ? "evening" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
}

const COUNTS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
/** "One thing", "Seven things". */
function things(n: number): string {
  return `${COUNTS[n] ?? n} ${n === 1 ? "thing" : "things"}`;
}

/** The fold's words: what works, and what is still being asked. */
function workingWords(running: number, asking: number): string {
  if (running === 0) return `Checking ${things(asking).toLowerCase()}…`;
  const works = `${things(running)} ${running === 1 ? "is" : "are"} working`;
  return asking > 0
    ? `${works}, checking ${(COUNTS[asking] ?? `${asking}`).toLowerCase()} more`
    : works;
}

const CHECKING: RowState = { mark: "checking", status: "Checking…", pending: true };
const OLD_HOST: RowState = { mark: "unknown", status: "Update Kleio on your host to check" };

/** A read that failed: an older host can't say; anything else says why. */
function couldnt(e: Error, oldStatuses: readonly number[] = [404]): RowState {
  if (e instanceof KleioApiError && oldStatuses.includes(e.status)) return OLD_HOST;
  return { mark: "unknown", status: `Couldn't check: ${errorText(e)}`, failed: true };
}

export function OverviewPage({
  onOpenTab,
  onStartChat,
}: {
  onStartChat?: (modelId?: string) => void;
  onOpenTab: (tab: SettingsTabId) => void;
}): React.ReactElement {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const reach = useHostReach();
  const words = useHostReachWords();
  const remote = useKleioRemote().status;
  const host = remote?.active?.host ?? remote?.paired?.host;
  const hostName = host ? shortHost(host) : "your host";

  // Seeing Overview, however it was reached, means it needn't open by itself again.
  useEffect(() => markSetupSeen(localStorageOrNull()), []);

  // Back from another window or the browser: ask again, so a step done
  // elsewhere shows here. Never while hidden, and not more than once in a while.
  const [tick, setTick] = useState(0);
  const asked = useRef(0);
  useEffect(() => {
    asked.current = Date.now();
  }, []);
  const again = useCallback((force: boolean): void => {
    if (document.visibilityState === "hidden") return;
    const now = Date.now();
    if (!force && now - asked.current < REREAD_MS) return;
    asked.current = now;
    setTick((t) => t + 1);
  }, []);
  // The host restarted and this window's session is back: read it all again.
  useEffect(() => onSessionRenewed(() => setTick((t) => t + 1)), []);
  useEffect(() => {
    const back = (): void => again(false);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [again]);

  useEffect(
    () =>
      subscribe((e) => {
        if (e.type === "models_change" || e.type === "auth_change") setTick((t) => t + 1);
      }),
    [],
  );
  const auth = useAsk<AuthStatusResult>(providersOnceReady, tick);
  const local = useAsk(getLocalModels, tick);
  const voice = useAsk<VoiceStatus>(getVoiceStatus, tick);
  const setup = useAsk<SetupStatus>(getSetupStatus, tick);
  const apps = useAsk<ConnectionList>(listConnections, tick);
  const dictation = useAsk<DictationSetup>(getDictationSetup, tick);
  const memories = useAsk(listMemories, tick);
  const mcp = useAsk(() => listMcpServers(), tick);
  // Whether the host stays on: asked once, else what it last said.
  const [hostKind, setHostKind] = useState<HostKind | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void askHostKind().then((kind) => live && setHostKind(kind ?? rememberedHostKind()));
    return () => {
      live = false;
    };
  }, []);

  // A blank page doesn't wait for ever on one slow answer.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setWaited(true), SETTLE_MS);
    return () => window.clearTimeout(t);
  }, []);

  const offline = reach === "disconnected";
  const admin = setup instanceof Error || setup === undefined ? true : setup.admin;
  const waiting: RowState = { mark: "waiting", status: `Waiting for ${hostName}` };
  // ui-design: keep middot-join — matches the optional Tools, Dictation and Brain rows.
  const needsKey = (key: string): RowState =>
    admin
      ? { mark: "optional", status: `Optional · needs ${key}` }
      : {
          mark: "optional",
          status: `Optional · needs ${key}, from your admin device`,
          adminOnly: true,
        };

  const here = isThisMac(host);
  const stays = hostRowWords(hostKind, hostName);
  const host_: Row = {
    id: "host",
    area: here ? "This Mac" : "Host",
    glyph: HardDrivesIcon,
    benefit: here ? "This Mac" : reach === "connected" ? stays.benefit : `Lives on ${hostName}`,
    tab: "connection",
    ...(reach === "connected"
      ? {
          mark: "ok",
          status: here ? "Kleio runs here" : stays.status,
          ...(!here && stays.keepOn ? { extra: "Keep it on" } : {}),
        }
      : reach === "checking"
        ? CHECKING
        : {
            mark: "fault",
            status: words ? words.headline.replace(/[.…]$/, "") : "Can't reach it right now",
          }),
  };

  const signedIn =
    auth instanceof Error || auth === undefined
      ? []
      : auth.providers
          .filter((p) => p.connected)
          // Usable, so the row is met; the words don't claim more than is known.
          .map((p) => (keyNotChecked(p) ? `${p.label} (key not checked yet)` : p.label));
  const privateNames =
    local instanceof Error || local === undefined
      ? []
      : local.endpoints.filter(usableEndpoint).map((e) => e.label);
  const models = [...signedIn, ...privateNames];
  const lostKey =
    auth instanceof Error || auth === undefined ? undefined : refusedProvider(auth.providers);
  const readError =
    (auth instanceof Error ? auth : auth?.error) || (local instanceof Error ? local : local?.error);
  const models_: Row = {
    id: "models",
    area: "Models",
    glyph: CpuIcon,
    benefit: "Thinks with the models you choose",
    tab: "providers",
    ...(auth === undefined || local === undefined
      ? CHECKING
      : isSessionLost(readError)
        ? { mark: "waiting", status: reconnectingWords(hostName) }
        : readError
          ? { mark: "fault", status: "Couldn't read your AI providers", failed: true }
          : models.length > 0
            ? { mark: "ok", status: list(models) }
            : lostKey
              ? {
                  mark: "fault",
                  status: `${lostKey.apiKeyLabel ?? lostKey.label} refused your key`,
                }
              : { mark: "unset", status: "Needs an AI provider" }),
  };

  const voice_: Row = {
    id: "voice",
    area: "Voice",
    glyph: WaveformIcon,
    benefit: "Talk to Kleio out loud",
    tab: "kleio",
    ...(offline
      ? waiting
      : voice === undefined
        ? CHECKING
        : voice instanceof Error
          ? couldnt(voice)
          : voice.ready
            ? {
                mark: "ok",
                // "Marin (natural, recommended)" is the picker's; the row wants the name.
                status: `Ready, in ${(VOICE_LABELS[voice.voice] ?? voice.voice).replace(/ \(.*$/, "")}'s voice`,
              }
            : needsKey("an OpenAI key")),
  };

  const conns = apps instanceof Error || apps === undefined ? [] : apps.connections;
  const broken = conns.filter((c) => ["expired", "failed"].includes(connectionState(c.status)));
  const connected = conns.filter((c) => connectionState(c.status) === "connected");
  const apps_: Row = {
    id: "apps",
    area: "Apps",
    glyph: SquaresFourIcon,
    benefit: "Gets things done in your apps",
    tab: "apps",
    ...(offline
      ? waiting
      : setup === undefined
        ? CHECKING
        : setup instanceof Error
          ? couldnt(setup)
          : setup.keys.composio === "missing"
            ? needsKey("a Composio key")
            : apps === undefined
              ? CHECKING
              : apps instanceof Error
                ? couldnt(apps)
                : broken.length > 0
                  ? {
                      mark: "signin",
                      status: `${list(broken.map((c) => c.name))} ${broken.length === 1 ? "needs" : "need"} signing in again`,
                      stops: `Kleio can't use ${broken.length === 1 ? "it" : "them"} until you're back in.`,
                    }
                  : connected.length > 0
                    ? { mark: "ok", status: list(connected.map((c) => c.name)) }
                    : { mark: "ok", status: "Ready, no apps added yet" }),
  };

  // Local: the MCP servers this Mac's agent uses. Optional until one fails. A
  // list that couldn't be read comes back empty (agent.ts), so it reads as none.
  const servers = mcp instanceof Error || mcp === undefined ? null : mcp;
  const down = servers?.filter((s) => !s.ok) ?? [];
  const failing = down.filter((s) => !s.requiresAuth);
  const toolCount = servers?.reduce((n, s) => n + s.toolCount, 0) ?? 0;
  const needAuth = down.filter((s) => s.requiresAuth);
  const isnt = `${list(failing.map((s) => s.name))} ${failing.length === 1 ? "isn't" : "aren't"} working`;
  const signIn = `${list(needAuth.map((s) => s.name))} ${needAuth.length === 1 ? "needs" : "need"} signing in again`;
  const tools_: Row = {
    id: "tools",
    area: "Tools",
    glyph: PuzzlePieceIcon,
    benefit: "Uses your own tools and servers",
    tab: "mcp",
    ...(mcp === undefined
      ? CHECKING
      : servers === null || servers.length === 0
        ? { mark: "optional", status: "Optional · add your own MCP servers" }
        : failing.length > 0
          ? {
              mark: "fault",
              // Both kinds, so the row names every server the headline counts.
              status: [isnt, ...(needAuth.length > 0 ? [signIn] : [])].join(" \u00b7 "),
              stops: `Kleio can't use ${down.length === 1 ? "it" : "them"} until this is fixed.`,
            }
          : down.length > 0
            ? {
                mark: "signin",
                status: signIn,
                stops: `Kleio can't use ${down.length === 1 ? "it" : "them"} until you're back in.`,
              }
            : {
                mark: "ok",
                status: `${servers.length} ${servers.length === 1 ? "server" : "servers"}, ${toolCount} ${toolCount === 1 ? "tool" : "tools"}`,
              }),
  };

  const mac = canHostHere();
  const dictation_: Row = {
    id: "dictation",
    area: "Dictation",
    glyph: MicrophoneIcon,
    benefit: "Speak instead of typing",
    tab: "kleio",
    ...(offline
      ? waiting
      : dictation === undefined
        ? CHECKING
        : dictation instanceof Error
          ? // A host from before this step: 404 for an admin device, 403 for any other.
            couldnt(dictation, [403, 404])
          : (
              {
                ready: { mark: "ok", status: `Ready, on ${hostName}` },
                downloading: { mark: "checking", status: "Downloading…" },
                loading: { mark: "checking", status: "Getting ready…" },
                absent: {
                  mark: "optional",
                  status: mac
                    ? `Optional · speech model download on ${hostName}`
                    : `Optional · runs privately on ${hostName}`,
                },
                failed: { mark: "fault", status: "The download didn't finish" },
                unsupported: { mark: "unknown", status: `Not available on ${hostName}` },
              } satisfies Record<DictationSetup["state"], RowState>
            )[dictation.state]),
  };

  const mems = memories instanceof Error || memories === undefined ? null : memories.memories;
  const brain_: Row = {
    id: "brain",
    area: "Brain",
    glyph: BrainIcon,
    benefit: "Remembers what matters to you",
    tab: "kleio",
    ...(memories === undefined
      ? CHECKING
      : memories instanceof Error || mems === null
        ? couldnt(memories instanceof Error ? memories : new Error("no answer"), [])
        : mems.length === 0
          ? {
              mark: mac ? "ok" : "optional",
              status: mac ? "Brain is on. No memories saved yet" : "Optional · introduce yourself",
            }
          : {
              mark: "ok",
              status: `${mems.length} ${mems.length === 1 ? "memory" : "memories"}, shared by every device`,
            }),
  };

  const rows = mac ? [host_, models_] : [host_];
  if (!isPhone() && remote?.active?.admin && !offline) {
    rows.push({
      id: "iphone",
      area: "iPhone",
      glyph: DeviceMobileIcon,
      benefit: "Take Kleio with you",
      mark: "optional",
      status: "Pair the iPhone app with a QR code",
      tab: "connection",
    });
  }
  if (!mac) rows.push(models_);
  rows.push(voice_, apps_, tools_, dictation_, brain_);
  if (mac)
    rows.push({
      id: "groups",
      area: "Group chats",
      benefit: "Choose which specialist replies",
      glyph: SquaresFourIcon,
      tab: "kleio",
      ...(offline
        ? waiting
        : setup === undefined
          ? CHECKING
          : setup instanceof Error
            ? couldnt(setup)
            : setup.keys.typesafe === "missing"
              ? admin
                ? { mark: "optional", status: "Optional. Simple turn-taking is on" }
                : needsKey("a Typesafe key")
              : { mark: "ok", status: "Typesafe Jev enabled" }),
    });
  const required = [host_, models_];
  const done = required.filter((r) => r.mark === "ok").length;
  const settled = remote !== null && required.every((r) => !r.pending);
  const needs = rows.find((r) => r.mark === "fault" || r.mark === "signin");

  const showAreas = expanded ?? !!needs;
  const moments = useOverviewMoments({
    marks: { host: host_.mark, models: models_.mark, voice: voice_.mark, apps: apps_.mark },
    settled,
    fault: needs !== undefined,
    hostName: host ? shortHost(host) : null,
    hostKnown: remote !== null,
  });

  if (moments.welcome === "showing") return <OverviewWelcome line={moments.welcomeLine} />;
  if (moments.welcome || (!settled && !waited))
    return <div className="ov-page is-loading" aria-busy="true" />;

  // ── what to say ────────────────────────────────────────────────────────────
  // The next needed step this device can take; a key only the admin can add isn't one.
  const next = settled && host_.mark === "ok" && models_.mark === "unset" ? models_ : undefined;
  const left = Boolean(next);
  const canChat = settled && done === REQUIRED.length && onStartChat;

  const quoted = mems ? quotableMemories(mems)[0] : undefined;
  // The finish keeps the headline for the visit, unless something needs a look.
  const finishing = moments.finish && settled && !needs && done === REQUIRED.length;
  /** A step first seen done on this visit, still done: its dot and segment fill. */
  const fresh = (row: Row): boolean =>
    row.mark === "ok" && (moments.fresh as readonly RowId[]).includes(row.id);

  const listed = rows.filter((r) => r.id !== next?.id);
  const cards = listed.filter((r) => ["fault", "signin", "unset"].includes(r.mark));
  // A host that may sleep, or couldn't say, works but isn't folded away: chats stop with it.
  const aside = listed.filter(
    (r) => r.id === "host" && r.mark === "ok" && !here && stays.status !== "Connected",
  );
  const working = listed.filter((r) => (r.mark === "ok" || r.pending) && !aside.includes(r));
  const running = working.filter((r) => r.mark === "ok").length;
  const extras = listed.filter((r) => r.mark === "optional");
  // Waiting on the host, couldn't be checked, or on its way: neither working nor yours to fix.
  const unsure = listed.filter((r) => ![...cards, ...working, ...aside, ...extras].includes(r));
  const firstFix = needs?.id;

  let headline: string;
  let sub: string | null;
  if (offline) {
    headline = `${atStart(hostName)} isn't answering.`;
    sub = "I'll keep trying in the background. Fix shows what to check.";
  } else if (models_.mark === "waiting") {
    headline = models_.status;
    sub = null;
  } else if ((mac || needs) && done === REQUIRED.length) {
    headline = "Kleio is ready";
    sub = needs
      ? `Chat works. ${things(cards.length)} could use a minute.`
      : `Connected to ${hostName}.`;
  } else if (needs) {
    headline =
      needs.id === "tools"
        ? down.length === 1
          ? "One of your tools needs a look."
          : `${down.length} of your tools need a look.`
        : ["models", "apps"].includes(needs.id)
          ? `Your ${needs.area.toLowerCase()} need a look.`
          : `${needs.area} needs a look.`;
    sub = null;
  } else if (left) {
    headline = "How would you like to chat?";
    sub = null;
  } else if (finishing) {
    headline = FINISH_HEADLINE;
    sub = finishLine(rows.some((r) => r.mark === "optional"));
  } else {
    headline = `Good ${partOfDay(new Date().getHours())}.`;
    sub = unsure.some((r) => r.failed)
      ? `I'm on ${hostName}, but some things couldn't be checked.`
      : `I'm on ${hostName}, and everything's running.`;
  }

  const drawn = (row: Row): React.ReactElement => (
    <OverviewRow
      key={row.id}
      row={row}
      fresh={fresh(row)}
      primary={!next && row.id === firstFix}
      onOpen={() => {
        if (row.id === "iphone") leaveSettingsIntent("connection-pair");
        onOpenTab(row.tab);
      }}
      onAct={() => {
        // Connection opens on what was asked for: its steps, or Always on.
        if (row.id === "host")
          leaveSettingsIntent(row.extra ? "connection-always-on" : "connection-fix");
        // Apps and Tools open on what needs fixing.
        if (row.id === "apps") leaveSettingsIntent("apps-fix");
        if (row.id === "tools") leaveSettingsIntent("tools-fix");
        onOpenTab(row.tab);
      }}
      onRetry={() => again(true)}
    />
  );

  // What needs you comes first; with nothing wrong, chatting does.
  const start = canChat ? (
    <div>
      <button
        type="button"
        // The first card's button takes the fill while something needs you.
        className={firstFix ? "rf-quiet" : "rf-go"}
        onClick={() => onStartChat?.()}
      >
        Start chatting
      </button>
    </div>
  ) : null;

  return (
    <div
      className={`ov-page rf-set-page${left ? " is-onboarding" : ""}${moments.arriving ? " is-arriving" : ""}`}
      aria-busy={settled ? undefined : true}
    >
      {/* Kleio speaks once every answer is in, so the headline never changes under you. */}
      {settled && (
        <header className="ov-head">
          {left && <ConnectedMark hostLabel={hostName} />}
          <h2 className="rf-set-title">{headline}</h2>
          {sub && <p className="rf-set-lead">{sub}</p>}
        </header>
      )}

      {setup !== undefined && !(setup instanceof Error) && !setup.admin && (
        <p className="rf-set-note" role="note">
          This device shows what's done. Only your admin device can add or change keys.
        </p>
      )}

      {(left || finishing) && (
        <div
          className={left ? "sr-only" : "ov-progress"}
          role="progressbar"
          aria-label="Setup"
          aria-valuemin={0}
          aria-valuemax={REQUIRED.length}
          aria-valuenow={done}
          aria-valuetext={`${done} of ${REQUIRED.length} ready`}
        >
          {required.map((r) => (
            <span
              key={r.id}
              className={`ov-seg${r.mark === "ok" ? " is-done" : ""}${r.id === next?.id ? " is-next" : ""}${fresh(r) ? " is-fresh" : ""}`}
            />
          ))}
        </div>
      )}

      <OverviewStepLine
        lines={moments.said.map((step) => stepLine(step, host ? shortHost(host) : null))}
        leaving={moments.leaving}
        finishSaid={moments.finishSaid}
      />

      {!firstFix && start}

      <FirstChat
        overview
        visible={left}
        providers={auth instanceof Error ? [] : (auth?.providers ?? [])}
        local={local instanceof Error ? { endpoints: [] } : (local ?? { endpoints: [] })}
        hostLabel={hostName}
        refresh={() => again(true)}
        {...(onStartChat ? { onStartChat } : {})}
        more={
          <button
            type="button"
            aria-controls="ov-areas"
            aria-expanded={showAreas}
            onClick={() => setExpanded(!showAreas)}
          >
            More settings <CaretRightIcon aria-hidden="true" />
          </button>
        }
      />
      <div id="ov-areas" hidden={left && !showAreas} className="rf-set-areas">
        {cards.length > 0 && (
          <ul className="rf-set-cards" aria-label="Needs you">
            {cards.map(drawn)}
          </ul>
        )}
        {working.length > 0 && (
          <div className="rf-set-working">
            <Fold
              className="rf-set-fold"
              label={
                <>
                  <span
                    className={`rf-set-light${running > 0 ? " is-ok" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{workingWords(running, working.length - running)}</span>
                </>
              }
            >
              <ul className="rf-set-list" aria-label="Working">
                {working.map(drawn)}
              </ul>
            </Fold>
          </div>
        )}
        {aside.length > 0 && (
          <ul className="rf-set-list" aria-label="Worth knowing">
            {aside.map(drawn)}
          </ul>
        )}
        {unsure.length > 0 && (
          <ul className="rf-set-list" aria-label="Not known yet">
            {unsure.map(drawn)}
          </ul>
        )}
        {extras.length > 0 && (
          <section>
            <h3 className="rf-set-label">Explore more</h3>
            <ul className="rf-set-list" aria-label="Explore more">
              {extras.map(drawn)}
            </ul>
          </section>
        )}
      </div>

      {firstFix && start}

      {settled && !left && !finishing && !offline && !needs && quoted && mems && (
        <a
          className="rf-set-memory"
          href="#kleio"
          onClick={(e) => {
            e.preventDefault();
            onOpenTab("kleio");
          }}
        >
          <span className="rf-set-glyph" aria-hidden="true">
            <BrainIcon size={20} weight="light" />
          </span>
          <span className="rf-set-two">
            <span>{`I remember ${mems.length} ${mems.length === 1 ? "thing" : "things"} about you`}</span>
            <span className="rf-set-quote">{`“${quoted.text}”`}</span>
          </span>
          <CaretRightIcon className="rf-set-chevron" size={14} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

function OverviewRow({
  row,
  fresh,
  primary,
  onOpen,
  onAct,
  onRetry,
}: {
  row: Row;
  /** Just seen done for the first time: its dot fills. */
  fresh: boolean;
  /** The first card that needs fixing: its button is the page's one filled button. */
  primary: boolean;
  onOpen: () => void;
  /** Fix, Sign in, or the row's quiet extra: opens its page on what was asked for. */
  onAct: () => void;
  /** Asks for everything again. */
  onRetry: () => void;
}): React.ReactElement {
  const Glyph = row.glyph;
  const fix = row.mark === "fault" || row.mark === "signin";
  const card = fix || row.mark === "unset";
  const what = card ? (row.stops ?? row.benefit) : row.benefit;
  // Why a row couldn't be read is said aloud, not only shown.
  const alert = row.failed ? "alert" : undefined;
  const body = (
    <>
      <span className="rf-set-glyph" aria-hidden="true">
        <Glyph size={20} weight="light" />
        {fresh && <span className="rf-set-light is-ok is-fresh" />}
      </span>
      {/* A card leads with what is wrong, a row with what it does for you. */}
      {card ? (
        <span className="rf-set-two">
          <strong className="rf-set-state" role={alert}>
            {row.status}
          </strong>
          <span className="rf-set-what">{what}</span>
        </span>
      ) : (
        <span className="rf-set-two">
          <span className="rf-set-what">{what}</span>
          <span className="rf-set-state" role={alert}>
            {row.status}
          </span>
        </span>
      )}
    </>
  );
  const act = row.mark === "signin" ? "Sign in" : "Fix";
  const action = fix ? (
    <button
      type="button"
      className={primary ? "rf-go" : "rf-quiet"}
      onClick={onAct}
      aria-label={`${act}: ${row.area}`}
    >
      {act}
    </button>
  ) : row.failed ? (
    <button
      type="button"
      className="rf-text"
      onClick={onRetry}
      aria-label={`Try again: ${row.area}`}
    >
      <ArrowClockwiseIcon size={14} aria-hidden="true" />
      Try again
    </button>
  ) : row.adminOnly ? null : row.mark === "unset" || row.mark === "optional" ? (
    <button
      type="button"
      className={card ? "rf-quiet" : "rf-text"}
      onClick={onOpen}
      aria-label={`Set up ${row.area}`}
    >
      Set up
    </button>
  ) : row.extra ? (
    <button type="button" className="rf-text" onClick={onAct}>
      {row.extra}
    </button>
  ) : null;
  return (
    <li className={`${card ? "rf-set-card" : "rf-set-row"} is-${row.mark}`} data-row={row.id}>
      {row.mark === "ok" ? (
        <a
          className="rf-set-main"
          href={`#${row.tab}`}
          aria-label={
            row.area === row.benefit
              ? `${row.benefit}. ${row.status}. Open Devices.`
              : `${row.area}: ${row.benefit}. ${row.status}. Open ${row.area}.`
          }
          onClick={(e) => {
            e.preventDefault();
            onOpen();
          }}
        >
          {body}
          <CaretRightIcon className="rf-set-chevron" size={14} aria-hidden="true" />
        </a>
      ) : (
        <div
          className="rf-set-main"
          role="group"
          aria-label={`${row.area}: ${what.replace(/\.$/, "")}. ${row.status}.`}
        >
          {body}
        </div>
      )}
      {action}
    </li>
  );
}
