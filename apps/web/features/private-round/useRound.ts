"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { createEncryptionKey, type Policy } from "@clearing-confidential/privacy-core/private-round";
import { connectWallet, signAuth } from "@/lib/wallet";
import deploymentJson from "./deployment.json";
import { Chain, TESTNET, fromBase64, keypairSigner, type EntrySigner } from "./lib/chain.ts";
import { PARTY_NAMES, PrivateRound, RoundError, creditorOf, explain, mintTestToken, type Deployment, type Proposal, type Review, type RoundView } from "./lib/round.ts";
import { browserProver } from "./lib/prover.ts";
import * as store from "./lib/store.ts";

export const deployment = deploymentJson as Deployment;
export type Attack = "payment" | "proof" | "signature" | "replay";
export const STEPS = ["Create", "Enter debts", "Accept", "Set limits", "Prove", "Approve", "Settled"] as const;
export interface Known { totals?: { owed: bigint; cleared: bigint; open: bigint }; reviews: Record<number, Review> }
const chain = new Chain();
const policyOf = (p: store.SavedPolicy): Policy => ({ balance: BigInt(p.balance), reserve: BigInt(p.reserve), spendCap: BigInt(p.spendCap), minReceipt: BigInt(p.minReceipt) });

export function stepOf(v: RoundView | null, s: store.Saved | null): number {
  if (!v || v.parties.some((p) => !p.encryptionKey)) return v?.settlement ? 6 : 0;
  if (v.settlement) return 6;
  if (v.debts.some((d) => d.state === "empty" || d.state === "rejected")) return 1;
  if (v.debts.some((d) => d.state === "proposed")) return 2;
  if (v.parties.some((p) => !p.policy)) return 3;
  return s?.proposal ? 5 : 4;
}

export function useRound() {
  const [saved, setSaved] = useState<store.Saved | null>(null);
  const [view, setView] = useState<RoundView | null>(null);
  const [wallet, setWallet] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<RoundError | null>(null);
  const [known, setKnown] = useState<Known>({ reviews: {} });
  const [refusals, setRefusals] = useState<Partial<Record<Attack, string>>>({});
  const [ready, setReady] = useState(false);
  // Latest secrets for actions that run in parallel, which must not overwrite each other.
  const current = useRef<store.Saved | null>(null);
  const update = useCallback((change: (s: store.Saved) => void) => { const s = structuredClone(current.current!); change(s); store.save(s); current.current = s; setSaved(s); return s; }, []);
  const round = useMemo(() => (saved ? new PrivateRound(chain, deployment, saved.roundId) : null), [saved?.roundId]);

  const open = useCallback((s: store.Saved) => { store.save(s); current.current = s; setSaved(s); setView(null); setRefusals({}); setKnown({ reviews: {} }); window.history.replaceState(null, "", `?round=${s.roundId}`); }, []);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("round");
    const id = asked && /^[0-9a-f]{64}$/.test(asked) ? asked : null;
    if (id) open(store.load(id) ?? store.newSaved(id, "wallet"));
    setReady(true);
  }, [open]);

  const refresh = useCallback(async () => { if (!round) return null; const v = await round.read(); setView(v); return v; }, [round]);
  useEffect(() => {
    if (!round) return; let live = true;
    const tick = async () => { try { const v = await round.read(); if (live) setView(v); } catch (e) { if (live) setError(explain(e, deployment)); } };
    void tick(); const t = setInterval(() => { if (document.visibilityState === "visible") void tick(); }, 8000);
    return () => { live = false; clearInterval(t); };
  }, [round]);

  /** Runs one action, shows progress, and turns any failure into one plain sentence. */
  const run = useCallback(async (label: string, action: () => Promise<void>) => {
    setBusy(label); setError(null);
    try { await action(); } catch (e) { setError(/declined|wallet/i.test(String(e)) && !(e instanceof RoundError) ? new RoundError("DECLINED", (e as Error).message) : explain(e, deployment)); }
    finally { setBusy(null); }
  }, []);

  const relay = () => Keypair.fromSecret(current.current!.relaySecret);
  const fundedRelay = async () => { const k = relay(); try { await chain.server.getAccount(k.publicKey()); } catch { await chain.fund(k.publicKey()); } return k; };
  /** The key or wallet that can sign for a party here, and the account that pays the fee. */
  const actor = useCallback(async (party: number): Promise<{ source: Keypair; signer: EntrySigner }> => {
    const mine = current.current!.parties[party];
    if (mine?.signingSecret) { const k = Keypair.fromSecret(mine.signingSecret); return { source: k, signer: keypairSigner(k) }; }
    const address = view?.parties[party]?.address;
    if (!address || wallet !== address) throw new RoundError("NOT_PARTICIPANT", `Connect party ${PARTY_NAMES[party]}'s wallet to do this.`);
    return { source: await fundedRelay(), signer: { address, signPreimage: async (p) => fromBase64(await signAuth(p, address, TESTNET.passphrase)) } };
  }, [view, wallet]);
  const controls = useMemo(() => [0, 1, 2].filter((i) => saved?.parties[i]?.signingSecret || (wallet !== null && view?.parties[i]?.address === wallet)), [saved, view, wallet]);
  const isCoordinator = Boolean(saved?.coordinator);

  // ---- actions ----
  const createJudge = (ledgers: number) => run("Creating three throwaway Testnet accounts and opening the round", async () => {
    const s = store.newSaved(PrivateRound.newId(), "judge"); const people = [0, 1, 2].map(() => Keypair.random());
    s.coordinator = store.packKey(createEncryptionKey()); people.forEach((k, i) => { s.parties[i] = store.newParty(k); });
    const relayKey = Keypair.fromSecret(s.relaySecret);
    await Promise.all([relayKey, ...people].map((k) => chain.fund(k.publicKey())));
    const r = new PrivateRound(chain, deployment, s.roundId);
    await r.open(relayKey, store.unpackKey(s.coordinator).public, deployment.testToken, people.map((k) => k.publicKey()), (await chain.ledger()) + ledgers);
    open(s);
    await Promise.all(people.map((k, i) => r.join(k, keypairSigner(k), store.partyKey(s.parties[i]!).public)));
    setView(await r.read());
  });
  const createWallet = (addresses: string[], token: string, ledgers: number) => run("Opening the round on Testnet", async () => {
    if (addresses.some((a) => !StrKey.isValidEd25519PublicKey(a)) || new Set(addresses).size !== 3) throw new RoundError("BAD_PARTICIPANTS", "Enter three different Stellar addresses. Each starts with G.");
    if (!StrKey.isValidContract(token)) throw new RoundError("BAD_TOKEN", "The token must be a contract address. It starts with C.");
    const s = store.newSaved(PrivateRound.newId(), "wallet"); s.coordinator = store.packKey(createEncryptionKey());
    const relayKey = Keypair.fromSecret(s.relaySecret); await chain.fund(relayKey.publicKey());
    await Promise.all(addresses.map((a) => chain.server.getAccount(a).then(() => undefined, () => chain.fund(a))));
    await new PrivateRound(chain, deployment, s.roundId).open(relayKey, store.unpackKey(s.coordinator).public, token, addresses, (await chain.ledger()) + ledgers);
    open(s);
  });
  const connect = () => run("Waiting for your wallet", async () => { setWallet(await connectWallet(TESTNET.passphrase)); });
  const join = (party: number) => run("Joining the round", async () => {
    if (!current.current!.parties[party]) update((s) => { s.parties[party] = store.newParty(); });
    const { source, signer } = await actor(party);
    await round!.join(source, signer, store.partyKey(current.current!.parties[party]!).public); await refresh();
  });
  const needKey = (party: number) => { const p = current.current!.parties[party]; if (!p) throw new RoundError("NO_KEY", "This browser does not hold this party's private key for the round. Use the browser that joined."); return p; };
  const enterDebts = (amounts: Record<number, bigint>) => run("Encrypting and committing the debts", async () => {
    const v = (await refresh())!;
    const results = await Promise.allSettled(Object.entries(amounts).filter(([slot]) => ["empty", "rejected"].includes(v.debts[Number(slot)]!.state)).map(async ([k, amount]) => {
      const slot = Number(k); needKey(slot); const { source, signer } = await actor(slot);
      await round!.proposeDebt(source, signer, v, slot, amount); update((s) => { s.parties[slot]!.owed[slot] = String(amount); });
    }));
    await refresh(); const bad = results.find((r) => r.status === "rejected"); if (bad) throw (bad as PromiseRejectedResult).reason;
  });
  const answerDebts = (slots: number[], accept: boolean) => run(accept ? "Recording acceptance" : "Rejecting the debt", async () => {
    const v = (await refresh())!;
    const results = await Promise.allSettled(slots.map(async (slot) => {
      const c = creditorOf(slot); const mine = needKey(c); const { source, signer } = await actor(c);
      if (!accept) { await round!.rejectDebt(source, signer, slot); return; }
      const o = await round!.readDebt(v, slot, store.partyKey(mine), "creditor");
      await round!.acceptDebt(source, signer, slot, v.debts[slot]!.commitment); update((s) => { s.parties[c]!.owed[slot] = String(o.amount); });
    }));
    await refresh(); const bad = results.find((r) => r.status === "rejected"); if (bad) throw (bad as PromiseRejectedResult).reason;
  });
  const readAsCreditor = useCallback(async (slot: number) => { const mine = current.current?.parties[creditorOf(slot)]; return mine && view ? (await round!.readDebt(view, slot, store.partyKey(mine), "creditor")).amount : null; }, [round, view]);
  const setLimits = (policies: Record<number, store.SavedPolicy>, fund: boolean) => run("Encrypting and committing the limits", async () => {
    const v = (await refresh())!; update((s) => { s.proposal = undefined; s.signed = {}; });
    const results = await Promise.allSettled(Object.entries(policies).map(async ([k, p]) => {
      const party = Number(k); needKey(party); const { source, signer } = await actor(party);
      await round!.setPolicy(source, signer, v, party, policyOf(p)); update((s) => { s.parties[party]!.policy = p; });
      if (fund && current.current!.mode === "judge" && BigInt(p.spendCap) > 0n && BigInt(p.balance) > 0n) await mintTestToken(chain, deployment, source, v.parties[party]!.address, BigInt(p.balance) > 1_000_000n ? 1_000_000n : BigInt(p.balance));
    }));
    await refresh(); const bad = results.find((r) => r.status === "rejected"); if (bad) throw (bad as PromiseRejectedResult).reason;
  });
  const getTokens = (party: number) => run("Getting test tokens", async () => { await mintTestToken(chain, deployment, await fundedRelay(), view!.parties[party]!.address, 1000n); });

  const makeProof = () => run("Making the proof in this browser", async () => {
    const v = (await refresh())!; const c = current.current!.coordinator;
    if (!c) throw new RoundError("NOT_COORDINATOR", "Only the coordinator's browser can make the proof.");
    const made = await round!.prove(v, store.unpackKey(c), browserProver(deployment));
    const proposal = await round!.propose(await fundedRelay(), v, made);
    update((s) => { s.proposal = proposal; s.signed = {}; });
  });
  const loadProposal = (text: string) => run("Reading the approval request", async () => {
    let p: Proposal; try { p = JSON.parse(atob(text.trim())); } catch { throw new RoundError("BAD_PROPOSAL", "This is not an approval request."); }
    if (p.roundId !== current.current!.roundId) throw new RoundError("BAD_PROPOSAL", "This approval request is for another round.");
    update((s) => { s.proposal = p; s.signed = {}; });
  });
  const reviewFor = useCallback((v: RoundView, s: store.Saved, party: number) => {
    const mine = s.parties[party]; if (!mine) throw new RoundError("NO_KEY", "This browser does not hold this party's private key for the round.");
    return new PrivateRound(chain, deployment, s.roundId).review(v, s.proposal!, party, store.partyKey(mine), Object.fromEntries(Object.entries(mine.owed).map(([k, x]) => [k, BigInt(x)])), mine.policy ? policyOf(mine.policy) : undefined);
  }, []);
  const approve = (party: number) => run("Checking and signing the exact settlement", async () => {
    const v = (await refresh())!; await reviewFor(v, current.current!, party);
    const { signer } = await actor(party); const entry = await round!.approve(current.current!.proposal!, signer);
    update((s) => { s.signed[signer.address] = entry; });
  });
  const addApproval = (text: string) => run("Reading the approval", async () => {
    let entry: string, who: string | null; try { entry = text.trim(); who = Chain.entryAddress(entry); } catch { throw new RoundError("BAD_APPROVAL", "This is not an approval."); }
    if (!who || !view!.parties.some((p) => p.address === who)) throw new RoundError("BAD_APPROVAL", "This approval is not from one of the three parties.");
    update((s) => { s.signed[who!] = entry; });
  });
  const settle = () => run("Settling on Stellar Testnet", async () => {
    const s = current.current!; const done = await round!.settle(await fundedRelay(), s.proposal!, s.signed);
    update((x) => { x.transaction = done.hash; }); await refresh();
  });
  /** Judge only: sends a deliberately wrong settlement to the live contract and reports the refusal. */
  const attack = (kind: Attack) => run("Sending a deliberately wrong settlement", async () => {
    const s = current.current!; const p = s.proposal!; const source = await fundedRelay(); let answer: RoundError | null = null;
    try {
      if (kind === "signature") await chain.submit(source, p.prepared, p.prepared.entries.map((e) => s.signed[Chain.entryAddress(e) ?? ""]).filter((e): e is string => Boolean(e)).slice(0, 2));
      else await chain.prepare(source.publicKey(), deployment.gate, "settle_private", round!.tampered(p, kind));
    } catch (e) { answer = explain(e, deployment); }
    if (!answer) throw new RoundError("ATTACK_ACCEPTED", "The contract did not refuse this. Please report it.");
    if (answer.code === "NETWORK") throw answer;
    setRefusals((r) => ({ ...r, [kind]: answer!.message }));
  });

  // What this browser may show in the "What you know" column, recomputed from ciphertext.
  useEffect(() => {
    if (!view || !saved?.proposal) { setKnown({ reviews: {} }); return; }
    let live = true;
    void (async () => {
      const reviews: Known["reviews"] = {};
      for (const i of [0, 1, 2]) if (saved.parties[i]) { try { reviews[i] = await reviewFor({ ...view, ledger: 0 }, saved, i); } catch { /* shown when the party tries to approve */ } }
      let totals: Known["totals"];
      if (saved.coordinator && round) { try { const { debts } = await round.openAll(view, store.unpackKey(saved.coordinator)); const open = Object.values(reviews).flatMap((r) => r.own.filter((o) => o.role === "debtor")).reduce((t, o) => t + o.remaining.amount, 0n); const owed = debts.reduce((t, d) => t + d.amount, 0n); if (Object.keys(reviews).length === 3) totals = { owed, open, cleared: owed - open }; } catch { /* totals stay hidden */ } }
      if (live) setKnown({ reviews, totals });
    })();
    return () => { live = false; };
  }, [view, saved, round, reviewFor]);

  const leave = () => { setSaved(null); current.current = null; setView(null); setError(null); setKnown({ reviews: {} }); window.history.replaceState(null, "", window.location.pathname); };
  const forget = () => { if (current.current) store.forget(current.current.roundId); leave(); };
  return { ready, saved, view, wallet, busy, error, known, refusals, controls, isCoordinator, step: stepOf(view, saved), expired: Boolean(view && !view.settlement && view.ledger > view.expiresLedger),
    createJudge, createWallet, connect, join, enterDebts, answerDebts, readAsCreditor, setLimits, getTokens, makeProof, loadProposal, approve, addApproval, settle, attack, leave, forget, dismiss: () => setError(null) };
}
export type RoundApi = ReturnType<typeof useRound>;
