"use client";
// Secrets for one round, kept only in this browser. Testnet demo storage: any
// script on this origin could read it, so it is not suitable for real money.
import { Keypair } from "@stellar/stellar-sdk";
import { createEncryptionKey, fromHex, toHex, type EncryptionKey } from "@clearing-confidential/privacy-core/private-round";
import type { Proposal } from "./round.ts";

export interface SavedPolicy { balance: string; reserve: string; spendCap: string; minReceipt: string }
export interface SavedParty { signingSecret?: string; encryptionSecret: string; encryptionPublic: string; owed: Record<number, string>; policy?: SavedPolicy }
export interface Saved {
  roundId: string; mode: "judge" | "wallet"; relaySecret: string;
  coordinator?: { secret: string; public: string };
  parties: Record<number, SavedParty>;
  proposal?: Proposal; signed: Record<string, string>; transaction?: string;
}
const key = (roundId: string) => `clearing.private-round.${roundId}`;
const LAST = "clearing.private-round.last";
export const load = (roundId: string): Saved | null => { try { return JSON.parse(localStorage.getItem(key(roundId)) ?? "null"); } catch { return null; } };
export const lastRound = (): string | null => { try { return localStorage.getItem(LAST); } catch { return null; } };
export function save(s: Saved) { try { localStorage.setItem(key(s.roundId), JSON.stringify(s)); localStorage.setItem(LAST, s.roundId); } catch { throw new Error("This browser blocks local storage, so it cannot keep your private round record."); } }
export function forget(roundId: string) { localStorage.removeItem(key(roundId)); if (lastRound() === roundId) localStorage.removeItem(LAST); }

export const packKey = (k: EncryptionKey) => ({ secret: toHex(k.secret), public: toHex(k.public) });
export const unpackKey = (k: { secret: string; public: string }): EncryptionKey => ({ secret: fromHex(k.secret), public: fromHex(k.public) });
export const partyKey = (p: SavedParty): EncryptionKey => unpackKey({ secret: p.encryptionSecret, public: p.encryptionPublic });
export function newParty(signer?: Keypair): SavedParty { const k = packKey(createEncryptionKey()); return { signingSecret: signer?.secret(), encryptionSecret: k.secret, encryptionPublic: k.public, owed: {} }; }
export const newSaved = (roundId: string, mode: Saved["mode"]): Saved => ({ roundId, mode, relaySecret: Keypair.random().secret(), parties: {}, signed: {} });
