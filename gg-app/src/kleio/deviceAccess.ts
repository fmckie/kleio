import { useEffect, useState } from "react";
import { relTime } from "./relTime";
import { kleio, type Device } from "./useKleioRemote";

const listeners = new Set<(host: string, deviceId: string) => void>();
const none: ReadonlySet<string> = new Set();

export async function revokeDevice(host: string, deviceId: string): Promise<Device[]> {
  const devices = await kleio.revoke(deviceId);
  if (devices.some((d) => d.deviceId === deviceId && !d.revoked)) {
    throw new Error("The host still lists this device as active. Refresh Devices and try again.");
  }
  for (const notify of listeners) notify(host, deviceId);
  return devices;
}

// A list requested before revocation may arrive afterwards. Re-pairing always gets a new ID.
export function useRevokedDevices(host: string | null): ReadonlySet<string> {
  const [removed, setRemoved] = useState(new Map<string, Set<string>>());
  useEffect(() => {
    if (!host) return;
    function revoked(source: string, deviceId: string) {
      if (source !== host) return;
      setRemoved((old) => new Map(old).set(source, new Set(old.get(source)).add(deviceId)));
    }
    listeners.add(revoked);
    return () => {
      listeners.delete(revoked);
    };
  }, [host]);
  return (host && removed.get(host)) || none;
}

export function deviceSeen(d: Device): string {
  if (d.lastSeen && Number.isFinite(Date.parse(d.lastSeen))) return `Active ${relTime(d.lastSeen)}`;
  return Number.isFinite(Date.parse(d.created)) ? `Paired ${relTime(d.created)}` : "";
}

export function deviceDetails(d: Device): string {
  const date = new Date(d.created);
  return [
    `Device ID: ${d.deviceId}`,
    Number.isFinite(date.getTime()) && `Paired ${date.toLocaleDateString()}`,
    d.lastSeen &&
      Number.isFinite(Date.parse(d.lastSeen)) &&
      `Last active ${new Date(d.lastSeen).toLocaleString()}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function revokeWarning(d: Device): string {
  return `Revoke ${d.label}? It will lose ${d.admin ? "access to this host’s chats, files, tasks and admin controls" : "its connection to this host"}. This won’t erase copies already downloaded. To reconnect, pair again.`;
}
