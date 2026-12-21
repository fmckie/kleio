import { randomUUID, verify } from "node:crypto";
import { operationId, verifierKey, type Authority } from "./host-authority.js";
import { digest } from "./authority-state.js";

export function verified(verifier: string, body: string, signature: string) {
  try {
    const key = verifierKey(verifier);
    return (
      key.asymmetricKeyType === "ed25519" &&
      verify(null, Buffer.from(body), key, Buffer.from(signature, "base64url"))
    );
  } catch {
    return false;
  }
}
export function enrollment(v: Authority, owner: string) {
  return JSON.stringify([
    "kleio.offline.enroll.v2",
    v.installation,
    v.generation,
    v.operation,
    v.roots,
    owner,
    "separate custody",
  ]);
}
export function enroll(v: Authority, owner: string, signature: string, custody: boolean) {
  if (
    !custody ||
    v.generation !== 1 ||
    v.status !== "active" ||
    v.recovery !== null ||
    owner === v.verifier ||
    !verified(owner, enrollment(v, owner), signature)
  )
    throw Error("recovery_required");
  return { ...v, recovery: digest(owner) };
}
export interface RecoveryState {
  authority: Authority;
  owner: string;
  reviewed: string;
}
export interface RecoveryStore {
  read(): RecoveryState;
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
  commit(current: RecoveryState, next: Authority, receipt: string): Promise<void>;
}
function eligible(state: RecoveryState, replacement: string) {
  const { authority: v, owner } = state;
  try {
    verifierKey(replacement);
    verifierKey(owner);
  } catch {
    throw Error("recovery_required");
  }
  if (
    !Number.isSafeInteger(v.generation) ||
    v.generation < 1 ||
    v.generation >= Number.MAX_SAFE_INTEGER ||
    v.status !== "active" ||
    v.recovery !== digest(owner) ||
    replacement === owner ||
    replacement === v.verifier
  )
    throw Error("recovery_required");
}
export function prepareRecovery(
  store: RecoveryStore | undefined,
  replacement: string,
  now = Date.now,
) {
  if (!store) throw Error("recovery_required");
  const state = store.read();
  eligible(state, replacement);
  const { authority: v } = state;
  const at = now();
  return Object.freeze({
    purpose: "kleio.operator.replace.v2",
    installation: v.installation,
    generation: v.generation,
    reviewed: state.reviewed,
    operation: randomUUID(),
    issued: at,
    expires: at + 120000,
    replacement,
  });
}
export async function recover(
  store: RecoveryStore,
  c: ReturnType<typeof prepareRecovery>,
  approval: string,
  possession: string,
  now = Date.now,
) {
  const body = JSON.stringify(c);
  const check = () => {
    const state = store.read();
    eligible(state, c.replacement);
    const { authority: v, owner } = state;
    const at = now();
    if (
      !operationId.test(c.operation) ||
      c.operation === v.operation ||
      c.purpose !== "kleio.operator.replace.v2" ||
      c.installation !== v.installation ||
      c.generation !== v.generation ||
      c.reviewed !== state.reviewed ||
      !Number.isSafeInteger(c.issued) ||
      c.issued > at ||
      c.expires !== c.issued + 120000 ||
      c.expires <= at ||
      JSON.stringify(c) !== body ||
      !verified(owner, "approve:" + body, approval) ||
      !verified(c.replacement, "possess:" + body, possession)
    )
      throw Error("recovery_required");
    return state;
  };
  check();
  return store.exclusive(async () => {
    const state = check();
    const v = state.authority;
    const next = {
      ...v,
      generation: v.generation + 1,
      verifier: c.replacement,
      operation: c.operation,
      firstKey: null,
    };
    await store.commit(state, next, digest(body));
    return next.generation;
  });
}
