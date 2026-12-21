import type { LinkStatus, PairStage, TicketCheck } from "../kleio/kleioLink";

export const studio = {
  host: "Studio Mac",
  deviceId: "studio-onboarding",
  label: "This Mac",
  admin: false,
};
export const studioUrl = "https://studio.invalid";
export const pairCode = "ABC-DEF";
const relay = "relay.invalid";
const keyPrefix = "ab12cd34ef";
export const ticket = JSON.stringify({
  v: 5,
  type: "kleio-pair",
  demo: studio.host,
  code: pairCode,
});

// Accept only this intentionally non-redeemable fixture, never real pairing material.
function isDemo(text: string | undefined): boolean {
  if (!text || text.length > 512) return false;
  try {
    const data = JSON.parse(text);
    return (
      data?.v === 5 &&
      data.type === "kleio-pair" &&
      data.demo === studio.host &&
      data.code === pairCode &&
      Object.keys(data).length === 4
    );
  } catch {
    return false;
  }
}

const decisions: Record<string, string> = {
  KeyA: "",
  KeyD: "Your host didn't allow this device.",
  KeyE: "This QR code has expired.",
  KeyI: "Invalid code.",
  KeyU: "This code was already used.",
};

export class StudioPairing {
  private available = true;
  private checked = false;
  private decide?: (reason: string) => void;
  private attempt?: AbortController;
  ready = false;

  control(code: string): boolean {
    if (code === "KeyW" || code === "KeyR" || code === "Digit0") {
      this.available = true;
      this.ready = false;
      if (code !== "Digit0") {
        this.cancel();
        this.checked = false;
      }
      return false;
    }
    if (code === "KeyL" && !this.attempt) this.available = false;
    else if (code === "KeyM") this.ready = true;
    else if (this.decide && typeof decisions[code] === "string") this.decide(decisions[code]);
    else return false;
    return true;
  }

  status(paired: boolean, active: boolean): LinkStatus {
    if (!this.available) throw new Error("Link unavailable");
    return {
      paired,
      active,
      running: active,
      connected: active,
      error: null,
      host: paired ? studio.host : null,
      hostKey: paired ? keyPrefix.padEnd(64, "0") : null,
      relay: active ? relay : null,
      relayN0: false,
      refused: null,
      refusal: null,
      dialling: false,
      unreached: null,
      lastReachedMs: null,
      path: active ? "relay" : null,
      pathAddr: active ? `https://${relay}` : null,
      pathN0: false,
      rateLimited: false,
      rttMs: null,
      connectedSinceMs: null,
      redials: 0,
      lastResumeMs: null,
      events: [],
      debugBuild: true,
    };
  }

  check(text?: string): TicketCheck {
    this.checked = this.available && !this.attempt && isDemo(text);
    if (!this.checked) throw new Error("Invalid code.");
    return { name: studio.host, keyPrefix, relayHost: relay, code: pairCode };
  }

  cancel() {
    this.attempt?.abort();
    this.decide?.("Pairing was cancelled.");
  }

  async request(
    text: string | undefined,
    channel: { onmessage: (stage: PairStage) => void } | undefined,
    pause: (ms: number) => Promise<void>,
  ) {
    if (!this.available || !this.checked || !channel || !isDemo(text) || this.attempt)
      throw new Error("Unavailable in offline onboarding: kleio_link_pair");
    this.checked = false;
    const run = new AbortController();
    this.attempt = run;
    try {
      for (const stage of ["relay", "host", "pairing"] as const) {
        channel.onmessage(stage);
        await pause(400);
        if (run.signal.aborted) throw new Error("Pairing was cancelled.");
      }
      // Only an explicit decision made while the device code is displayed can approve.
      const reason = await new Promise<string>((resolve) => {
        this.decide = resolve;
        channel.onmessage({ waiting: { deviceCode: "582 319" } });
      });
      if (run.signal.aborted) throw new Error("Pairing was cancelled.");
      if (reason) throw new Error(reason);
    } finally {
      this.decide = undefined;
      this.attempt = undefined;
    }
  }
}
