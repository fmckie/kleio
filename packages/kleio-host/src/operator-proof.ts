import { createPublicKey, randomBytes, sign, verify } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { digest } from "./authority-state.js";
import { currentAuthority, operatorKey, type Authority } from "./host-authority.js";
import type { HostPaths } from "./paths.js";

export const OPERATOR = "x-kleio-operator";
export const CHALLENGE = "/kleio/operator/challenge";
export function managementRoute(method: string, path: string) {
  return method === "GET"
    ? path === "/kleio/devices" || path === "/kleio/pair"
    : method === "POST" &&
        /^\/kleio\/(?:pair\/(?:offer|decide|revoke)|devices\/[a-zA-Z0-9-]+\/revoke)$/.test(path);
}
const localHeaders = new Set(["host", "content-length", "content-type", "connection", OPERATOR]);
export function direct(req: IncomingMessage, onLink: boolean) {
  return (
    !onLink &&
    req.socket.remoteAddress === "127.0.0.1" &&
    req.headers.host === `127.0.0.1:${req.socket.localPort}` &&
    Object.keys(req.headers).every((k) => localHeaders.has(k))
  );
}
interface Challenge {
  nonce: string;
  installation: string;
  generation: number;
  expires: number;
}
function message(c: Challenge, method: string, target: string, body: Buffer) {
  return Buffer.from(
    JSON.stringify([
      "kleio.operator.v2",
      c.installation,
      c.generation,
      c.nonce,
      c.expires,
      method,
      target,
      digest(body),
    ]),
  );
}
export function proof(p: HostPaths, c: Challenge, method: string, target: string, body: Buffer) {
  return signProof(p, currentAuthority(p), c, method, target, body);
}
export function signProof(
  p: HostPaths,
  v: Authority,
  c: Challenge,
  method: string,
  target: string,
  body: Buffer,
) {
  if (
    !managementRoute(method, target) ||
    c.installation !== v.installation ||
    c.generation !== v.generation ||
    !/^[-_a-zA-Z0-9]{43}$/.test(c.nonce) ||
    !Number.isSafeInteger(c.expires)
  )
    throw Error("recovery_required");
  return `${c.nonce}.${sign(null, message(c, method, target, body), operatorKey(p, v)).toString("base64url")}`;
}
export function operatorProofs(read: () => Authority, now = Date.now) {
  const pending = new Map<string, Challenge>();
  function active() {
    const v = read();
    if (v.status !== "active") throw Error("recovery_required");
    return v;
  }
  return {
    issue() {
      const at = now();
      for (const [id, c] of pending) if (c.expires <= at) pending.delete(id);
      if (pending.size >= 256) return null;
      const v = active();
      const c = {
        nonce: randomBytes(32).toString("base64url"),
        installation: v.installation,
        generation: v.generation,
        expires: at + 15000,
      };
      pending.set(c.nonce, c);
      return c;
    },
    accept(header: unknown, method: string, target: string, body: Buffer) {
      if (
        typeof header !== "string" ||
        !managementRoute(method, target) ||
        !/^[-_A-Za-z0-9]{43}\.[-_A-Za-z0-9]{86}$/.test(header)
      )
        return null;
      const [id, sig] = header.split(".");
      const c = pending.get(id!);
      pending.delete(id!);
      if (!c || c.expires <= now() || c.expires > now() + 15000) return null;
      try {
        const v = active();
        const valid = () => {
          try {
            const n = active();
            return (
              n.verifier === v.verifier &&
              n.installation === c.installation &&
              n.generation === c.generation
            );
          } catch {
            return false;
          }
        };
        const key = createPublicKey({
          key: Buffer.from(v.verifier, "base64url"),
          format: "der",
          type: "spki",
        });
        if (
          !valid() ||
          key.asymmetricKeyType !== "ed25519" ||
          !verify(null, message(c, method, target, body), key, Buffer.from(sig!, "base64url"))
        )
          return null;
        return { kind: "operator" as const, valid, authority: v };
      } catch {
        return null;
      }
    },
  };
}
export type OperatorProofs = ReturnType<typeof operatorProofs>;
