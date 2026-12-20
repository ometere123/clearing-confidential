import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { ApiError } from "./errors";
import { b64, randomToken, sha256, hex } from "./crypto";
import type { Env } from "./env";

const CHALLENGE_TTL = 300;
export const SESSION_TTL = 8 * 3600;
export const SEP53_PREFIX = "Stellar Signed Message:\n";

export function challengeMessage(o: { domain: string; address: string; nonce: string; issuedAt: number; expiresAt: number; network: string }) {
  return [
    `${o.domain} wants you to sign in with your Stellar account:`, o.address, "",
    "This signature only proves you control this address. It authorises no transaction and moves no funds.", "",
    `Nonce: ${o.nonce}`, `Issued At: ${new Date(o.issuedAt * 1000).toISOString()}`, `Expiration Time: ${new Date(o.expiresAt * 1000).toISOString()}`, `Network: ${o.network}`,
  ].join("\n");
}

export async function issueChallenge(env: Env, now: number, address: string, domain: string) {
  if (!StrKey.isValidEd25519PublicKey(address)) throw new ApiError("BAD_REQUEST", "address must be a Stellar G… public key");
  const nonce = randomToken(16);
  const message = challengeMessage({ domain, address, nonce, issuedAt: now, expiresAt: now + CHALLENGE_TTL, network: env.STELLAR_NETWORK_PASSPHRASE });
  await env.DB.prepare("INSERT INTO challenges (nonce,address,domain,message,issued_at,expires_at) VALUES (?,?,?,?,?,?)").bind(nonce, address, domain, message, now, now + CHALLENGE_TTL).run();
  return { nonce, message, expires_at: now + CHALLENGE_TTL };
}

/** Verifies a SEP-53 message signature, binds it to nonce+domain+address, consumes the nonce exactly once, and opens a session. */
export async function verifyChallenge(env: Env, now: number, a: { address: string; nonce: string; signature_b64: string; domain: string }) {
  const ch = await env.DB.prepare("SELECT * FROM challenges WHERE nonce = ?").bind(a.nonce).first<any>();
  if (!ch || ch.address !== a.address || ch.domain !== a.domain) throw new ApiError("UNAUTHENTICATED", "unknown challenge");
  if (ch.expires_at < now) throw new ApiError("UNAUTHENTICATED", "challenge expired");
  let ok = false;
  try {
    const payload = await sha256(SEP53_PREFIX + ch.message);
    ok = Keypair.fromPublicKey(a.address).verify(Buffer.from(payload), Buffer.from(b64.dec(a.signature_b64)));
  } catch { ok = false; }
  if (!ok) throw new ApiError("UNAUTHENTICATED", "bad signature");
  const used = await env.DB.prepare("UPDATE challenges SET consumed_at = ? WHERE nonce = ? AND consumed_at IS NULL").bind(now, a.nonce).run();
  if (used.meta.changes !== 1) throw new ApiError("UNAUTHENTICATED", "challenge already used");
  const token = randomToken(32), csrf = randomToken(16);
  await env.DB.prepare("INSERT INTO sessions (token_hash,address,csrf_hash,created_at,expires_at) VALUES (?,?,?,?,?)").bind(hex(await sha256(token)), a.address, hex(await sha256(csrf)), now, now + SESSION_TTL).run();
  return { token, csrf, expires_at: now + SESSION_TTL };
}

export async function loadSession(env: Env, now: number, token: string | undefined) {
  if (!token) return null;
  const row = await env.DB.prepare("SELECT address, csrf_hash, expires_at FROM sessions WHERE token_hash = ?").bind(hex(await sha256(token))).first<any>();
  if (!row || row.expires_at < now) return null;
  return { address: row.address as string, csrfHash: row.csrf_hash as string };
}
