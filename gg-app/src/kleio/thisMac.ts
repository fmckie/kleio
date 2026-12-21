// "On this Mac": this Mac as Kleio's host, macOS only (kleio/host_install.rs).
// The app installs the host it carries, pairs itself with it as admin, and
// updates it after an app update. Setup can be cancelled, and backing out of
// a first setup preserves the host once it has state.

import { Channel, invoke } from "@tauri-apps/api/core";
import type { HostRecord } from "./useKleioRemote";

export type MacKind = "laptop" | "desktop" | "unknown";
/** Each step of the install, as it begins. */
export type InstallStep = "copying" | "starting" | "checking";
/** Setup's four steps: the install's three, then pairing this Mac with its host. */
export type SetupStep = InstallStep | "connecting";
/** Why setup stopped (host_install.rs `ErrorKind`): the picker picks its buttons from this. */
export type SetupErrorKind =
  | "otherHost"
  | "portBusy"
  | "offline"
  | "cancelled"
  | "failed"
  | "busy"
  | "incompatible"
  | "recoveryRequired"
  | "reconciliationRequired";
/** What the install and the pairing fail with (host_install.rs `InstallError`). */
export interface SetupError {
  kind: SetupErrorKind;
  message: string;
}
/** What the update check found (host_install.rs `HostUpdate`). */
export type HostUpdate = "notInstalled" | "upToDate" | "waiting" | "update";

/** What setup says without the internet: host_install.rs's OFFLINE, word for word. */
export const OFFLINE =
  "Kleio needs the internet once to finish setting up. Connect this Mac, then try again.";

const KINDS: readonly string[] = [
  "otherHost",
  "portBusy",
  "offline",
  "cancelled",
  "failed",
  "busy",
  "incompatible",
  "recoveryRequired",
  "reconciliationRequired",
];

/** What a failed install or pairing threw, as a SetupError: anything else is a plain failure. */
export function setupError(e: unknown): SetupError {
  if (typeof e === "object" && e !== null && "kind" in e && "message" in e) {
    const { kind, message } = e;
    if (typeof kind === "string" && KINDS.includes(kind) && typeof message === "string") {
      return { kind: kind as SetupErrorKind, message };
    }
  }
  const message = typeof e === "string" ? e : e instanceof Error ? e.message : "";
  return { kind: "failed", message };
}

/** A number for one run of setup, which names it to the install, the pairing and Cancel. */
export function newRun(): number {
  return Math.floor(Math.random() * (Number.MAX_SAFE_INTEGER - 1)) + 1;
}

/** The Mac app, which can be Kleio's host: never the iPhone, Windows or Linux. */
export function canHostHere(doc: Document = document): boolean {
  return doc.documentElement.classList.contains("platform-macos");
}

/** Windows and Linux, which can only pair with a host somewhere else. */
export function pairsElsewhere(doc: Document = document): boolean {
  const html = doc.documentElement.classList;
  return html.contains("platform-windows") || html.contains("platform-linux");
}

export const thisMac = {
  /** Laptop, desktop or unknown, from `pmset -g batt`. */
  kind: () => invoke<MacKind>("kleio_this_mac_kind"),
  /**
   * Installs the host (or leaves the one this app installed running, if it answers),
   * telling `onStep` each step, and waits until it answers. Fails with a SetupError.
   */
  install: (run: number, onStep?: (step: InstallStep) => void, alternate = false) =>
    invoke<{ version: string }>("kleio_host_install", {
      run,
      ...(alternate ? { alternate: true } : {}),
      ...(onStep ? { onStep: new Channel<InstallStep>(onStep) } : {}),
    }),
  /**
   * Pairs this Mac with that host, as admin, with no Allow asked. Applies at the next
   * launch. Fails with a SetupError.
   */
  pair: (run: number) => invoke<HostRecord>("kleio_this_mac_pair", { run }),
  /** Cancel: stops run `run`'s install or pairing, which then fails as `cancelled`. */
  cancel: (run: number) => invoke<void>("kleio_host_install_cancel", { run }),
  /**
   * Cancel uncommitted setup only. Never infer ownership from the setup marker.
   */
  abandon: () => invoke<boolean>("kleio_this_mac_abandon"),
  /** Once a launch: updates the host this app installed, if the app carries a newer one. */
  update: () => invoke<HostUpdate>("kleio_host_update"),
};
