// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { profile, simulation } from "./simulation";
import { StudioPairing } from "./studio";
import type { PairOffer } from "../kleio/useKleioRemote";

const immediate = async () => {};
const pause = vi.fn(immediate);
const boot = (state: ReturnType<typeof profile>) => simulation(state, vi.fn(), vi.fn(), pause);
const claims = { phone: "3F9 AC2", mac: "B74 E1D" };
const gated = [
  "kleio_devices",
  "kleio_offer",
  "kleio_pair_state",
  "kleio_pair_decide",
  "kleio_pair_cancel",
  "kleio_revoke",
];
function setup(key = "Digit7") {
  const state = profile(localStorage, sessionStorage, false);
  const press = (code: string) => state.control(code, vi.fn());
  press(key);
  if (key !== "KeyS") state.save("paired");
  const request = boot(state);
  const offer = (admin = false) => request("kleio_offer", { admin }) as Promise<PairOffer>;
  const decide = (deviceCode: string, allow = true) =>
    request("kleio_pair_decide", { allow, deviceCode });
  const read = (path: string) => request("kleio_api", { method: "GET", path });
  return { state, press, request, offer, decide, read };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  pause.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

it.each([
  ["Digit7", "Mac mini", "may_sleep", true],
  ["Digit8", "Mac mini", "may_sleep", true],
  ["KeyN", "Mac mini", "may_sleep", false],
  ["Digit9", "Mac Studio", "yes", true],
  ["KeyB", "MacBook Pro", "laptop", true],
] as const)(
  "keeps %s through install and reload without persisting the registry",
  async (key, label, power, available) => {
    const state = profile(localStorage, sessionStorage, false);
    state.control(key, vi.fn());
    const install = boot(state);
    expect(await install("kleio_this_mac_kind")).toBe(power === "laptop" ? "laptop" : "desktop");
    await expect(install("kleio_devices")).rejects.toMatchObject({ kind: "not_remote" });
    await install("kleio_host_install", { run: 1 });
    await install("kleio_this_mac_pair", { run: 1 });
    expect(await install("kleio_remote_status")).toMatchObject({
      active: null,
      paired: { admin: true },
    });
    await expect(install("kleio_offer", { admin: false })).rejects.toMatchObject({
      kind: "not_remote",
    });
    const request = boot(profile(localStorage, sessionStorage, false));
    expect(await request("kleio_remote_status")).toMatchObject({
      active: { label: `Maya’s ${label}`, admin: true },
    });
    expect(await request("kleio_link_status")).toMatchObject({
      active: true,
      connected: true,
      path: "direct",
    });
    expect(await request("kleio_api", { method: "GET", path: "/kleio/host" })).toMatchObject({
      body: { os: "darwin", alwaysOn: { state: power }, keepAwake: "idle" },
    });
    expect(await request("kleio_admin_state")).toEqual({
      available,
      unlocked: false,
      expiresAt: null,
    });
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem(localStorage.key(0)!)).toBe("paired");
  },
);

it.each(["KeyN", "KeyS"])(
  "refuses every protected operation on %s without a simulated prompt",
  async (key) => {
    const { request, press } = setup(key);
    const standard = key === "KeyS";
    for (const cmd of gated) {
      await expect(
        request(cmd, {
          admin: true,
          deviceCode: claims.phone,
          allow: true,
          deviceId: "local-admin",
        }),
      ).rejects.toMatchObject({ kind: standard ? "forbidden" : "unavailable" });
    }
    if (standard) {
      await expect(request("kleio_recent_pairings")).rejects.toMatchObject({ kind: "forbidden" });
      await expect(request("kleio_this_mac_pair", { run: 1 })).rejects.toThrow("Unavailable");
    } else {
      expect(await request("kleio_recent_pairings")).toEqual([]);
    }
    expect(press("KeyP")).toBe(false);
    expect(pause).not.toHaveBeenCalled();
  },
);

it.each([
  ["Digit7", "biometric"],
  ["Digit8", "owner"],
])("%s confirms by %s and has no internal device target", async (key, route) => {
  const { state, request, read } = setup(key);
  expect(state.host.machine.auth).toBe(route);
  expect(await request("kleio_recent_pairings")).toEqual([]);
  expect(await request("kleio_devices")).toMatchObject([
    { deviceId: "onboarding", thisDevice: true, admin: true },
  ]);
  expect(pause).toHaveBeenCalledOnce();
  await expect(request("kleio_revoke", { deviceId: "local-admin" })).rejects.toMatchObject({
    kind: "not_found",
  });
  expect(await read("/kleio/health")).toMatchObject({ body: { devices: 1 } });
  expect(await request("kleio_recent_pairings")).toEqual([]);
  expect(pause).toHaveBeenCalledOnce();
});

it.each(["Digit7", "Digit8"])(
  "%s fails closed for cancel, rejection and timeout without another policy or offer",
  async (key) => {
    const { press, request, offer } = setup(key);
    for (const [shortcut, reason] of [
      ["KeyC", "cancelled"],
      ["KeyJ", "failed"],
      ["KeyO", "timed out"],
    ] as const) {
      pause.mockClear();
      expect(press(shortcut)).toBe(true);
      await expect(offer()).rejects.toMatchObject({
        kind: "denied",
        message: expect.stringContaining(reason),
      });
      expect(await request("kleio_admin_state")).toMatchObject({
        unlocked: false,
        expiresAt: null,
      });
      expect(press("KeyP")).toBe(false);
      expect(pause).toHaveBeenCalledOnce();
      expect(await request("kleio_pair_state")).toMatchObject({ active: false });
    }
  },
);

it.each(["Digit7", "Digit8"])(
  "%s cannot reopen or mint on a delayed success after Lock",
  async (key) => {
    const { request, offer, press } = setup(key);
    let finish!: () => void;
    pause.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const late = offer();
    await request("kleio_admin_lock");
    finish();
    await expect(late).rejects.toMatchObject({
      kind: "denied",
      message: expect.stringContaining("locked"),
    });
    expect(press("KeyP")).toBe(false);
    await expect(request("kleio_devices", { quiet: true })).rejects.toMatchObject({
      kind: "locked",
    });
    expect(await request("kleio_pair_state")).toMatchObject({ active: false });
    expect(press("KeyL")).toBe(true);
    expect(await request("kleio_admin_state")).toMatchObject({ unlocked: false });
  },
);

it("cancels once, never prompts during quiet refresh, expires without sliding and explicitly locks", async () => {
  const { press, request, offer } = setup();
  const quiet = () => request("kleio_devices", { quiet: true });
  press("KeyC");
  await expect(quiet()).rejects.toMatchObject({ kind: "locked" });
  await expect(offer()).rejects.toMatchObject({ kind: "denied" });
  expect(await request("kleio_admin_state")).toMatchObject({ unlocked: false });
  expect(await request("kleio_pair_state")).toMatchObject({ active: false });
  expect(await request("kleio_admin_state")).toMatchObject({
    unlocked: true,
    expiresAt: Date.now() + 900000,
  });
  vi.advanceTimersByTime(899999);
  await expect(quiet()).resolves.toHaveLength(1);
  vi.advanceTimersByTime(1);
  await expect(quiet()).rejects.toMatchObject({ kind: "locked" });
  expect(pause).toHaveBeenCalledTimes(2);
  await request("kleio_devices");
  await request("kleio_admin_lock");
  await expect(quiet()).rejects.toMatchObject({ kind: "locked" });
  await offer();
  press("KeyX");
  expect(await request("kleio_admin_state")).toMatchObject({ unlocked: false });
});

it("uses an unredeemable fixture, retires replaced offers, refuses bad and stale decisions and never approves a competing claim", async () => {
  const { request, press, offer, decide } = setup();
  const first = await offer();
  expect(first.expiresAt).toBe(Date.now() + 300000);
  expect(JSON.parse(first.ticket!)).toEqual({
    v: 5,
    type: "kleio-pair",
    demo: "Maya’s Mac mini",
    code: first.display,
  });
  expect(() => new StudioPairing().check(first.ticket!)).toThrow("Invalid");
  press("KeyP");
  const next = await offer();
  expect(next.display).not.toBe(first.display);
  expect(next.expiresAt).not.toBe(first.expiresAt);
  await expect(decide(claims.phone)).rejects.toMatchObject({ kind: "none_waiting" });
  press("KeyP");
  press("KeyK");
  await expect(decide(next.display)).rejects.toMatchObject({ kind: "bad_request" });
  await expect(decide(claims.mac)).rejects.toMatchObject({ kind: "changed" });
  expect(await request("kleio_pair_state")).toMatchObject({
    claim: { deviceCode: claims.phone, contested: true, allowed: false },
  });
  press("KeyT");
  await expect(decide(claims.phone)).rejects.toMatchObject({ kind: "changed" });
  expect(await request("kleio_pair_state")).toMatchObject({
    claim: { deviceCode: claims.mac, allowed: false },
  });
  await decide(claims.mac, false);
  expect(await request("kleio_pair_state")).toMatchObject({ active: false });
  expect(await request("kleio_devices")).toHaveLength(1);
});

it("never prompts when an admin locks while an invitation is closing", async () => {
  const { request, offer } = setup();
  const { offerId } = await offer();
  await request("kleio_admin_lock");
  pause.mockClear();
  await expect(request("kleio_pair_state", { quiet: true })).rejects.toMatchObject({
    kind: "locked",
  });
  await expect(request("kleio_pair_cancel", { offerId: offerId! })).rejects.toMatchObject({
    kind: "locked",
  });
  expect(pause).not.toHaveBeenCalled();
  expect(await request("kleio_pair_state")).toMatchObject({ active: true });
});

it("preserves a failed withdrawal, expires codes and never registers a departed or timed-out requester", async () => {
  const { request, press, offer, decide } = setup();
  const status = () => request("kleio_pair_state");
  const { offerId } = await offer();
  press("KeyP");
  press("KeyF");
  await expect(request("kleio_pair_cancel", { offerId: "replaced" })).rejects.toMatchObject({
    kind: "changed",
  });
  await expect(request("kleio_pair_cancel", { offerId: offerId! })).rejects.toMatchObject({
    kind: "network",
  });
  expect(await status()).toMatchObject({ active: true, claim: { allowed: false } });
  await request("kleio_pair_cancel", { offerId: offerId! });
  expect(await status()).toMatchObject({ active: false, claim: null });
  press("KeyE");
  expect((await offer()).expiresAt).toBe(Date.now() + 10000);
  vi.advanceTimersByTime(10000);
  expect(await status()).toMatchObject({ active: false });
  await offer();
  press("KeyE");
  expect(await status()).toMatchObject({ active: false });
  for (const cancellation of ["KeyQ", "timeout"]) {
    await offer();
    press("KeyP");
    if (cancellation === "timeout") vi.advanceTimersByTime(120000);
    else press(cancellation);
    await decide(claims.phone);
    vi.advanceTimersByTime(2000);
    expect(await status()).toMatchObject({ redeemed: false, claim: { allowed: true } });
    vi.advanceTimersByTime(300000);
    expect(await status()).toMatchObject({ active: false });
  }
  expect(await request("kleio_devices")).toHaveLength(1);
});

it("only registers after Allow, honours delegated admin status, protects self, and resets without retaining a pairing", async () => {
  const { request, press, offer, decide, read } = setup();
  await offer(true);
  press("KeyK");
  await decide(claims.mac);
  expect(await request("kleio_pair_state")).toMatchObject({
    redeemed: false,
    claim: { allowed: true },
  });
  vi.advanceTimersByTime(1500);
  expect(await request("kleio_pair_state")).toMatchObject({ redeemed: true });
  await expect(decide(claims.mac)).rejects.toMatchObject({ kind: "none_waiting" });
  expect(await read("/kleio/health")).toMatchObject({ body: { sidecar: "up", devices: 2 } });
  expect(await request("kleio_recent_pairings")).toMatchObject([
    { label: "Maya’s MacBook Air", admin: true },
  ]);
  await expect(request("kleio_revoke", { deviceId: "onboarding" })).rejects.toMatchObject({
    kind: "self",
  });
  await expect(request("kleio_revoke", { deviceId: "missing" })).rejects.toMatchObject({
    kind: "not_found",
  });
  press("KeyC");
  await expect(request("kleio_revoke", { deviceId: "guest-1" })).rejects.toMatchObject({
    kind: "denied",
  });
  expect(await request("kleio_recent_pairings")).toHaveLength(1);
  expect(await request("kleio_revoke", { deviceId: "guest-1" })).toMatchObject([
    { deviceId: "onboarding", revoked: false },
    { deviceId: "guest-1", admin: true, revoked: true },
  ]);
  expect(await request("kleio_recent_pairings")).toEqual([]);
  expect(await read("/kleio/health")).toMatchObject({ body: { devices: 1 } });
  for (const path of ["/kleio/devices", "/kleio/pair", "https://other.invalid"])
    expect(await read(path)).toMatchObject({ status: 404 });
  expect(await request("kleio_api", { method: "POST", path: "/kleio/pair/decide" })).toMatchObject({
    status: 404,
  });
  press("KeyR");
  const fresh = boot(profile(localStorage, sessionStorage, false));
  expect(await fresh("kleio_admin_state")).toMatchObject({ unlocked: false });
  expect(await fresh("kleio_pair_state")).toMatchObject({ active: false });
  expect(await fresh("kleio_devices")).toHaveLength(1);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/guest|deviceCode|D3V|Maya/);
});
