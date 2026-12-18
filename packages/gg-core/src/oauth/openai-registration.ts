import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { withFileLock } from "../file-lock.js";
import { atomicWriteFile } from "../private-file.js";
import { oauthRequestSignal } from "./request-timeout.js";

export const ISSUER = "https://auth.openai.com";

interface Registration {
  clientId: string;
  subject: string;
}

interface Host {
  hostId: string;
  registrations: Registration[];
}

// Keep non-secret registration IDs across logout, separate from renewable credentials.
export async function chatgptHost(file: string, verified?: Registration): Promise<Host> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  return withFileLock(file, async () => {
    let host: Host;
    try {
      host = JSON.parse(await fs.readFile(file, "utf8")) as Host;
      if (
        !/^urn:uuid:[a-f0-9-]{36}$/.test(host.hostId) ||
        !Array.isArray(host.registrations) ||
        !host.registrations.every(
          (r) =>
            typeof r.clientId === "string" &&
            r.clientId &&
            typeof r.subject === "string" &&
            r.subject,
        )
      ) {
        throw new Error("Kleio couldn't read its ChatGPT registration.");
      }
      if (!verified) return host;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      host = { hostId: `urn:uuid:${crypto.randomUUID()}`, registrations: [] };
    }
    if (verified) {
      const others = host.registrations.filter((r) => r.clientId !== verified.clientId);
      if (
        host.registrations.some(
          (r) => r.clientId === verified.clientId && r.subject !== verified.subject,
        )
      ) {
        throw new Error("The ChatGPT account doesn't match this registration.");
      }
      host.registrations = [verified, ...others];
    }
    await atomicWriteFile(file, JSON.stringify(host));
    return host;
  });
}

function decodePart(encoded: string): Record<string, unknown> {
  const value: unknown = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  if (!value || typeof value !== "object") throw new Error("Invalid ID token");
  return value as Record<string, unknown>;
}

export async function verifiedSubject(
  token: string,
  clientId: string,
  nonce: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  const invalid = new Error("Couldn't verify the ChatGPT identity token.");
  if (token.length > 65536 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw invalid;
  const [header, payload, signature] = token.split(".");
  let metadata;
  try {
    metadata = decodePart(header);
  } catch {
    throw invalid;
  }
  const { alg, kid, crit } = metadata;
  if (alg !== "RS256" || typeof kid !== "string" || !kid || crit !== undefined) throw invalid;
  const response = await fetch(`${ISSUER}/.well-known/jwks.json`, {
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, oauthRequestSignal()]) : oauthRequestSignal(),
  });
  if (!response.ok) throw new Error("Couldn't reach ChatGPT's signing keys.");
  try {
    const { keys } = (await response.json()) as {
      keys: (crypto.webcrypto.JsonWebKey & { kid: string })[];
    };
    const matches = keys.filter((key) => key.kid === kid);
    const key = matches[0];
    if (
      matches.length !== 1 ||
      key.kty !== "RSA" ||
      (key.alg && key.alg !== "RS256") ||
      (key.use && key.use !== "sig") ||
      (key.key_ops && !key.key_ops.includes("verify"))
    )
      throw invalid;
    const publicKey = crypto.createPublicKey({ key, format: "jwk" });
    if (
      (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
      !crypto.verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      )
    )
      throw invalid;
    const { iss, aud, azp, sub, exp, iat, nbf, nonce: returned } = decodePart(payload);
    const now = Date.now() / 1000;
    const audiences = Array.isArray(aud) ? aud : [aud];
    if (
      iss !== ISSUER ||
      !audiences.includes(clientId) ||
      ((audiences.length > 1 || azp !== undefined) && azp !== clientId) ||
      typeof sub !== "string" ||
      !sub.trim() ||
      returned !== nonce ||
      typeof exp !== "number" ||
      !Number.isFinite(exp) ||
      exp <= now - 5 ||
      typeof iat !== "number" ||
      !Number.isFinite(iat) ||
      iat > now + 5 ||
      (nbf !== undefined && (typeof nbf !== "number" || nbf > now + 5))
    )
      throw invalid;
    return sub;
  } catch {
    throw invalid;
  }
}
