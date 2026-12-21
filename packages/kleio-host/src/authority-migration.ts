import { verified } from "./authority-recovery.js";
import { bytes, classify, digest, present } from "./authority-state.js";
import { isDeviceRecord, type DeviceRecord } from "./device-registry.js";
import { createFileKeychain } from "./file-keychain.js";
import type { HostPaths } from "./paths.js";

export function legacyRecords(raw: Buffer): DeviceRecord[] {
  const doc = JSON.parse(raw.toString());
  if (doc.version !== 1 || !Array.isArray(doc.devices) || !doc.devices.every(isDeviceRecord))
    throw Error("malformed record");
  const rows: DeviceRecord[] = doc.devices;
  if (new Set(rows.map((r) => r.deviceId)).size !== rows.length) throw Error("duplicate id");
  return rows;
}
export function assess(p: HostPaths) {
  const layout = classify(p);
  const base = {
    assessment: 1,
    layout,
    target: 2,
    evidence: "none",
    invariants: [
      "retain_clients",
      "retain_revocations",
      "retain_roots",
      "retire_only_proven_internal_ids",
    ],
  };
  if (layout !== "legacy") return { ...base, blockers: [layout] };
  try {
    const raw = bytes(p.registry);
    const rows = legacyRecords(raw);
    const parts = [
      p.masterKey,
      p.controlRootKey,
      p.linkKey,
      p.linkPairKey,
      p.linkUpstreamToken,
      p.adminToken,
      p.nodeId,
    ].map((path) => (present(path) ? digest(bytes(path, path !== p.nodeId)) : null));
    const blockers = ["missing_provenance", "missing_owner_approval", "no_independent_checkpoint"];
    if (parts.includes(null)) blockers.push("incomplete_snapshot");
    const kc = createFileKeychain({ keyPath: p.masterKey });
    const tokens = new Set<string>();
    for (const row of rows) {
      const dec = kc.decrypt(row.encToken);
      if (!dec.ok || !dec.value || tokens.has(dec.value)) throw Error("invalid envelope");
      tokens.add(dec.value);
    }
    return {
      ...base,
      source: 1,
      sourceDigest: digest(JSON.stringify([digest(raw), parts])),
      counts: {
        total: rows.length,
        revoked: rows.filter((r) => r.revoked).length,
        activeAdmins: rows.filter((r) => r.admin && !r.revoked).length,
      },
      records: rows.map((r) => ({
        idDigest: digest(r.deviceId),
        disposition: "preserve_unresolved",
      })),
      blockers,
    };
  } catch {
    return { ...base, blockers: ["recovery_required"] };
  }
}

export interface HistoricalEvidence {
  installation: string;
  sourceDigest: string;
  inventoryDigest: string;
  records: { idDigest: string; kind: "customer" | "internal" }[];
}
export function reviewEvidence(
  p: HostPaths,
  anchor: { installation: string; historian: string; owner: string },
  inventoryDigest: string,
  statement: HistoricalEvidence,
  history: string,
  approval: string,
) {
  const report = assess(p);
  const body = JSON.stringify(statement);
  if (
    !("sourceDigest" in report) ||
    !report.sourceDigest ||
    report.blockers.includes("incomplete_snapshot") ||
    statement.sourceDigest !== report.sourceDigest ||
    statement.inventoryDigest !== inventoryDigest ||
    statement.installation !== anchor.installation ||
    anchor.historian === anchor.owner ||
    !verified(anchor.historian, "kleio.history:" + body, history) ||
    !verified(anchor.owner, "kleio.transition:" + body, approval)
  )
    throw Error("blocked_transition");
  const ids = new Map(statement.records.map((r) => [r.idDigest, r.kind]));
  if (ids.size !== statement.records.length || ids.size !== report.records.length)
    throw Error("unresolved_records");
  // A retained credential cannot also be the retired bearer, even with signed but conflicting evidence.
  const bearer = bytes(p.adminToken).toString().trim();
  const kc = createFileKeychain({ keyPath: p.masterKey });
  for (const row of legacyRecords(bytes(p.registry))) {
    const token = kc.decrypt(row.encToken);
    if (!token.ok || (ids.get(digest(row.deviceId)) === "customer" && token.value === bearer))
      throw Error("blocked_transition");
  }
  const records = report.records.map((r) => {
    const kind = ids.get(r.idDigest);
    if (kind !== "customer" && kind !== "internal") throw Error("unresolved_records");
    return { ...r, disposition: kind === "customer" ? "preserve_customer" : "retire_internal" };
  });
  return { ...report, records, evidence: "verified_for_copy", blockers: ["live_apply_disabled"] };
}
