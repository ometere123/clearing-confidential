"use client";
import { useState } from "react";
import { useSession } from "@/components/Session";
import { SCOPES, acceptAs, disputeAs, parseUnits, readDelegation, readObligation, registerAs } from "@/lib/tx";
import { trustedLatestLedger } from "@/lib/trust";

const G = /^G[A-Z2-7]{55}$/;
const ID = /^[0-9a-f]{64}$/;
/** Acting FOR someone who granted this wallet a scope. The contract (not this page) enforces the grant, scope and expiry, and a delegate can never
 *  settle, pay, change policy or cancel; this page additionally reads the grant first so a refusal is explained before anything is signed. */
export function DelegateActions() {
  const s = useSession();
  const [owner, setOwner] = useState(""); const [grant, setGrant] = useState<{ scope: number; expires_ledger: number } | null | undefined>(undefined);
  const [f, setF] = useState({ debtor: "", ref: "", amount: "", partial: true, priority: "100", id: "", version: "1" });
  const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (!s.address) return null;
  const me = s.address;
  async function load() {
    setNote(null); setGrant(undefined);
    try { const d = await readDelegation(owner, me); const latest = await trustedLatestLedger(); setGrant(d && d.scope !== 0 && d.expires_ledger > latest ? d : null); if (!d || d.scope === 0 || d.expires_ledger <= latest) setNote({ ok: false, text: !d ? "This owner has not granted you anything." : d.scope === 0 ? "This delegation was revoked." : "This delegation has expired." }); }
    catch (e: any) { setNote({ ok: false, text: e.message }); }
  }
  async function run(scope: number, what: string, fn: () => Promise<{ ledger: number }>) {
    setBusy(true); setNote(null);
    try {
      if (!grant || !(grant.scope & scope)) throw new Error(`You do not hold the "${what}" permission from this owner.`);
      const r = await fn(); setNote({ ok: true, text: `Done on-chain at ledger ${r.ledger}, signed by you as delegate of ${owner.slice(0, 6)}…${owner.slice(-4)}.` });
    } catch (e: any) { setNote({ ok: false, text: e.message }); } finally { setBusy(false); }
  }
  const okOwner = G.test(owner) && owner !== me;
  const can = (b: number) => !!grant && !!(grant.scope & b);
  return (
    <section className="card" style={{ marginTop: 16 }} aria-labelledby="da">
      <h2 id="da" className="h3">Act for someone who delegated to you</h2>
      <p className="label">Your wallet signs; the contract checks the owner&apos;s grant, scope and expiry. Delegates cannot settle, pay, change policies or cancel.</p>
      <div className="stack" style={{ ["--gap" as any]: "10px", marginTop: 12 }}>
        <label className="field">Owner address<input className="mono" value={owner} onChange={(e) => { setOwner(e.target.value.trim()); setGrant(undefined); }} placeholder="G…" aria-invalid={owner !== "" && !okOwner} /></label>
        <div className="row"><button className="btn" disabled={!okOwner || busy} onClick={() => void load()}>Check my delegation</button></div>
        {grant && <p className="label" role="status">You may: {[can(SCOPES.register) && "register", can(SCOPES.accept) && "accept", can(SCOPES.dispute) && "dispute"].filter(Boolean).join(", ")} · valid until ledger {grant.expires_ledger}.</p>}
        {grant && <>
          <fieldset style={{ border: 0, padding: 0 }} disabled={!can(SCOPES.register) || busy}><legend className="label">Register an invoice owed to the owner</legend>
            <div className="grid g2"><label className="field">Debtor<input className="mono" value={f.debtor} onChange={(e) => setF({ ...f, debtor: e.target.value.trim() })} aria-invalid={f.debtor !== "" && !G.test(f.debtor)} /></label>
              <label className="field">Reference<input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
              <label className="field">Amount<input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
              <label className="field">Priority<input inputMode="numeric" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} /></label></div>
            <label className="row"><input type="checkbox" checked={f.partial} onChange={(e) => setF({ ...f, partial: e.target.checked })} /> partial settlement allowed</label>
            <button className="btn btn-primary" disabled={!G.test(f.debtor) || f.debtor === owner || !f.ref.trim() || !f.amount} onClick={() => void run(SCOPES.register, "register", async () => {
              const pr = Number(f.priority); if (!Number.isInteger(pr) || pr < 0 || pr > 1_000_000) throw new Error("Priority must be a whole number from 0 to 1,000,000.");
              const a = parseUnits(f.amount); if (a <= 0n) throw new Error("Amount must be positive.");
              return registerAs(me, owner, { debtor: f.debtor, ref: f.ref.trim(), amount: a, partial: f.partial, priority: pr }); })}>Register for owner</button></fieldset>
          <fieldset style={{ border: 0, padding: 0 }} disabled={busy}><legend className="label">Accept or dispute an obligation</legend>
            <div className="grid g2"><label className="field">Obligation id<input className="mono" value={f.id} onChange={(e) => setF({ ...f, id: e.target.value.trim().toLowerCase() })} aria-invalid={f.id !== "" && !ID.test(f.id)} /></label>
              <label className="field">Expected version<input inputMode="numeric" value={f.version} onChange={(e) => setF({ ...f, version: e.target.value })} /></label></div>
            <div className="row">
              <button className="btn" disabled={!can(SCOPES.accept) || !ID.test(f.id)} onClick={() => void run(SCOPES.accept, "accept", async () => { const o = await readObligation(f.id); if (String(o.debtor) !== owner) throw new Error("The owner is not the debtor of this obligation."); return acceptAs(me, f.id, Number(f.version)); })}>Accept for owner</button>
              <button className="btn" disabled={!can(SCOPES.dispute) || !ID.test(f.id)} onClick={() => void run(SCOPES.dispute, "dispute", async () => { const o = await readObligation(f.id); if (String(o.debtor) !== owner && String(o.creditor) !== owner) throw new Error("The owner is not a party to this obligation."); return disputeAs(me, owner, f.id, Number(f.version)); })}>Dispute for owner</button></div></fieldset>
        </>}
        {note && <div className={`banner ${note.ok ? "ok" : "err"}`} role={note.ok ? "status" : "alert"}>{note.text}</div>}
      </div>
    </section>
  );
}
