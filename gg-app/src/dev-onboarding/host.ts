import type { AlwaysOn } from "../kleio/kleioApi";
import type { LinkStatus } from "../kleio/kleioLink";
import type { AdminState, Device, PairClaim, PairOffer, PairState } from "../kleio/useKleioRemote";

const profiles = {
  Digit7: { name: "Mac mini", auth: "biometric", power: "may_sleep" },
  Digit8: { name: "Mac mini", auth: "owner", power: "may_sleep" },
  KeyN: { name: "Mac mini", auth: "none", power: "may_sleep" },
  Digit9: { name: "Mac Studio", auth: "biometric", power: "yes" },
  KeyB: { name: "MacBook Pro", auth: "biometric", power: "laptop" },
} as const;
const failures = {
  KeyC: "Authentication was cancelled. Try again when you're ready.",
  KeyJ: "Authentication failed. Try again or use another admin device.",
  KeyO: "Authentication timed out. Try again and complete the system prompt.",
};
export type HostProfile = keyof typeof profiles;
export function isProfile(code: string): code is HostProfile {
  return Object.prototype.hasOwnProperty.call(profiles, code);
}

const phone = { label: "Maya’s iPhone", deviceCode: "3F9 AC2" };
const notebook = { label: "Maya’s MacBook Air", deviceCode: "B74 E1D" };
const relay = "https://relay.invalid/";
const minute = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

export interface AdminArgs {
  offerId?: string;
  quiet?: boolean;
  deviceId?: string;
  admin?: boolean;
  allow?: boolean;
  deviceCode?: string;
}

interface LiveOffer {
  offer: PairOffer;
  claim: (PairClaim & { label: string }) | null;
  departed: boolean;
  allowedAt?: number;
  redeemedAt?: number;
  stale?: boolean;
  failWithdrawal?: boolean;
}

export class HostSimulation {
  readonly machine;
  readonly mac;
  readonly started = Date.now();
  private readonly devices: Device[];
  private generation = 0;
  private unlockUntil = 0;
  private failNext?: string;
  private shortOffer = false;
  private sequence = 0;
  private live?: LiveOffer;

  constructor(profile: HostProfile) {
    this.machine = profiles[profile];
    const label = `Maya’s ${this.machine.name}`;
    this.mac = { host: "kleio-00000000000000de", deviceId: "onboarding", label, admin: true };
    this.devices = [
      {
        deviceId: this.mac.deviceId,
        label,
        created: iso(this.started),
        lastSeen: iso(this.started),
        online: true,
        revoked: false,
        admin: true,
      },
    ];
  }

  link(): LinkStatus {
    return {
      paired: true,
      active: true,
      running: true,
      connected: true,
      error: null,
      host: this.mac.host,
      hostKey: "de".padEnd(64, "0"),
      relay,
      relayN0: false,
      refused: null,
      refusal: null,
      dialling: false,
      unreached: null,
      lastReachedMs: Date.now(),
      path: "direct",
      pathAddr: "192.0.2.10:51234",
      pathN0: false,
      rateLimited: false,
      rttMs: 1,
      connectedSinceMs: this.started,
      redials: 0,
      lastResumeMs: null,
      events: [],
      debugBuild: true,
    };
  }

  read(path: string | undefined, local: boolean) {
    const state = local ? this.machine.power : "yes";
    const alwaysOn: AlwaysOn = {
      state,
      reasons:
        state === "may_sleep" ? ["sleeps_on_ac", "no_autorestart", "no_wake_for_network"] : [],
    };
    switch (path) {
      case "/kleio/health": {
        const offer = local && !!this.current();
        return {
          ok: true,
          sidecar: "up",
          devices: local ? this.devices.filter((d) => !d.revoked).length : 3,
          offer,
          sessions: [],
        };
      }
      case "/kleio/host":
        return { os: "darwin", version: "dev", alwaysOn, keepAwake: "idle" };
      case "/kleio/notifications":
        return { quoteText: true };
      case "/kleio/link/relays":
        return {
          listVersion: 1,
          inUse: true,
          hostRelay: relay,
          waiting: 0,
          relays: [{ entry: relay, state: "home", new: false }],
        };
      case "/kleio/setup":
        return {
          admin: local,
          keys: { openai: "missing", composio: "missing", typesafe: "missing" },
        };
      case "/kleio/voice":
        return { ready: false, voice: "marin", model: "demo", voices: ["marin"], speed: 1 };
      case "/kleio/connections":
        return { connections: [] };
      case "/kleio/setup/dictation":
        return { dictation: { state: "absent", bytes: 150_000_000 } };
    }
  }

  control(code: string): boolean {
    const live = this.current();
    if (code === "Digit0") {
      this.failNext = undefined;
      this.shortOffer = false;
      if (live) live.failWithdrawal = live.stale = false;
      return false;
    }
    if (code === "KeyC" || code === "KeyJ" || code === "KeyO") {
      this.lock();
      this.failNext = failures[code];
    } else if (code === "KeyL" || code === "KeyX") {
      this.lock();
      this.failNext = undefined;
    } else if (code === "KeyE" && (!live || live.redeemedAt !== undefined)) this.shortOffer = true;
    else if (!live || live.redeemedAt !== undefined) return false;
    else if (code === "KeyF") live.failWithdrawal = true;
    else if (code === "KeyE") this.live = undefined;
    else if (code === "KeyQ" && live.claim) live.departed = true;
    else if (code === "KeyT" && live.claim && !live.claim.allowed) live.stale = true;
    else if (code === "KeyP" || code === "KeyK") {
      const incoming = code === "KeyP" ? phone : notebook;
      if (!live.claim)
        live.claim = { ...incoming, at: Date.now(), contested: false, allowed: false };
      else if (live.claim.deviceCode !== incoming.deviceCode) live.claim.contested = true;
    } else return false;
    return true;
  }

  private mint(admin: boolean): PairOffer {
    const display = `D3V-${String(++this.sequence).padStart(3, "0")}`;
    const deadline = Date.now() + (this.shortOffer ? 10_000 : 5 * minute);
    // The production viewer identifies a replacement by its expiry, even in one clock tick.
    const expiresAt = deadline === this.live?.offer.expiresAt ? deadline + 1 : deadline;
    this.shortOffer = false;
    // The QR renderer recognises this envelope, but it contains no keys, relay or address.
    const ticket = JSON.stringify({
      v: 5,
      type: "kleio-pair",
      demo: this.mac.label,
      code: display,
    });
    const offer = {
      offerId: `fixture-${this.sequence}`,
      display,
      expiresAt,
      admin,
      ticket,
      ticketError: null,
    };
    this.live = { offer, claim: null, departed: false };
    return { ...offer };
  }

  // Settle on the next read, not a timer that could outlive this simulated host.
  private current() {
    const live = this.live;
    if (!live) return;
    const now = Date.now();
    const { claim, allowedAt, offer } = live;
    if (
      claim &&
      now >= claim.at + 2 * minute &&
      (allowedAt === undefined || allowedAt >= claim.at + 2 * minute)
    )
      live.departed = true;
    if (
      claim &&
      allowedAt !== undefined &&
      live.redeemedAt === undefined &&
      !live.departed &&
      now >= allowedAt + 1000
    ) {
      live.redeemedAt = allowedAt + 1000;
      const created = iso(live.redeemedAt);
      this.devices.push({
        deviceId: `guest-${this.sequence}`,
        label: claim.label,
        created,
        lastSeen: created,
        admin: offer.admin,
        revoked: false,
        online: true,
      });
    }
    const end =
      live.redeemedAt !== undefined
        ? live.redeemedAt + minute
        : allowedAt === undefined
          ? offer.expiresAt
          : Math.max(offer.expiresAt, allowedAt + minute);
    if (now >= end) this.live = undefined;
    return this.live;
  }

  state(): AdminState {
    const left = this.unlockUntil - performance.now();
    return {
      available: this.machine.auth !== "none",
      unlocked: left > 0,
      expiresAt: left > 0 ? Math.round(Date.now() + left) : null,
    };
  }

  lock() {
    this.generation++;
    this.unlockUntil = 0;
  }

  private async unlock(quiet: boolean, pause: (ms: number) => Promise<void>) {
    const { available, unlocked } = this.state();
    if (quiet && (!available || !unlocked))
      throw { kind: "locked", message: "Unlock to see devices." };
    if (!available)
      throw {
        kind: "unavailable",
        message:
          "Authentication is unavailable. Unlock your Mac and try again, or use another admin device.",
      };
    if (unlocked) return;
    const generation = this.generation;
    const failure = this.failNext;
    this.failNext = undefined;
    await pause(this.machine.auth === "owner" ? 1100 : 650);
    if (generation !== this.generation)
      throw { kind: "denied", message: "Admin access was locked. Try again to unlock it." };
    if (failure) throw { kind: "denied", message: failure };
    this.unlockUntil = performance.now() + 15 * minute;
  }

  async admin(command: string, args: AdminArgs, pause: (ms: number) => Promise<void>) {
    if (command === "kleio_recent_pairings") {
      this.current();
      return this.devices
        .filter(
          (d) =>
            !d.revoked &&
            d.deviceId !== this.mac.deviceId &&
            Date.parse(d.created) >= Date.now() - 7 * 24 * 60 * minute,
        )
        .map(({ deviceId, label, created, admin }) => ({ deviceId, label, created, admin }))
        .reverse();
    }
    if (command === "kleio_revoke" && args.deviceId === this.mac.deviceId)
      throw { kind: "self", message: 'Use "Forget host" to disconnect this device.' };
    if (
      (command === "kleio_revoke" && !/^[a-zA-Z0-9-]+$/.test(args.deviceId ?? "")) ||
      (command === "kleio_offer" && typeof args.admin !== "boolean") ||
      (command === "kleio_pair_decide" &&
        (typeof args.allow !== "boolean" ||
          !/^[A-F0-9]{3} [A-F0-9]{3}$/.test(args.deviceCode ?? "")))
    )
      throw { kind: "bad_request", message: "Malformed admin request." };
    const quiet =
      command === "kleio_pair_cancel" ||
      ((command === "kleio_devices" || command === "kleio_pair_state") && args.quiet === true);
    if (quiet && command !== "kleio_devices" && !this.state().available)
      throw { kind: "unavailable", message: "Authentication is unavailable." };
    await this.unlock(quiet, pause);
    const live = this.current();
    switch (command) {
      case "kleio_devices":
      case "kleio_revoke": {
        if (command === "kleio_revoke") {
          const target = this.devices.find((d) => d.deviceId === args.deviceId);
          if (!target) throw { kind: "not_found", message: "Device not found." };
          target.revoked = true;
          target.online = false;
        }
        return this.devices.map((d) => ({ ...d, thisDevice: d.deviceId === this.mac.deviceId }));
      }
      case "kleio_offer":
        return this.mint(args.admin === true);
      case "kleio_pair_state":
        return {
          active: !!live,
          expiresAt: live?.offer.expiresAt ?? null,
          admin: live?.offer.admin ?? false,
          redeemed: live?.redeemedAt !== undefined,
          claim: live?.claim ? { ...live.claim } : null,
        } satisfies PairState;
      case "kleio_pair_cancel":
        if (
          !live ||
          args.offerId !== live.offer.offerId ||
          live.claim?.allowed ||
          live.redeemedAt !== undefined
        )
          throw { kind: "changed", message: "This invitation is no longer pending." };
        if (live.failWithdrawal) {
          live.failWithdrawal = false;
          throw { kind: "network", message: "Couldn't reach the host." };
        }
        this.live = undefined;
        return;
      case "kleio_pair_decide": {
        if (!live?.claim || live.redeemedAt !== undefined)
          throw { kind: "none_waiting", message: "No device is waiting on this code any more." };
        const { label, deviceCode } = live.claim;
        if (live.stale) {
          // Another administrator replaced the offer between the last poll and this click.
          this.mint(false);
          this.control(deviceCode === phone.deviceCode ? "KeyK" : "KeyP");
        }
        if (live.stale || deviceCode !== args.deviceCode)
          throw {
            kind: "changed",
            message:
              "Another device is waiting on this code now. Check its device code, then decide again.",
          };
        if (args.allow) {
          live.claim.allowed = true;
          live.allowedAt ??= Date.now();
        } else this.live = undefined;
        return { label, deviceCode };
      }
    }
  }
}
