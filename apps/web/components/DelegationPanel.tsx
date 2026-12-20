"use client";
import { useState } from "react";
import { useSession } from "@/components/Session";
import { SCOPES, grantDelegate, readDelegation, revokeDelegate } from "@/lib/tx";
import { trustedLatestLedger } from "@/lib/trust";

const G = /^G[A-Z2-7]{55}$/;
/** On-chain scoped delegation: lets an accountant's own wallet register / accept / dispute obligations for you. It never confers the right to
 *  settle, pay, change policies or cancel — those stay with the owner (enforced by the contract, not by this page). */
export function DelegationPanel() {
  const s = useSession();
  const [delegate, setDelegate] = useState(""); const [scope, setScope] = useState<number>(SCOPES.register | SCOPES.accept); const [days, setDays] = useState("30");
  const [cur, setCur] = useState<any>(undefined); const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const valid = G.test(delegate) && delegate !== s.address;
  const toggle = (b: number) => setScope((x) => (x & b ? x & ~b : x | b));
  async function check() { setNote(null); try { setCur(await readDelegation(s.address!, delegate)); } catch (e: any) { setNote({ ok: false, text: e.message }); } }
  async function grant() {
    setBusy(true); setNote(null);
    try {
      const d = Number(days); if (!Number.isInteger(d) || d < 1 || d > 365) throw new Error("Choose between 1 and 365 days.");
      const latest = await trustedLatestLedger();
      const r = await grantDelegate(s.address!, delegate, scope, latest + Math.round((d * 86400) / 5));
      setNote({ ok: true, text: `Delegation recorded on-chain (ledger ${r.ledger}).` }); setCur(await readDelegation(s.address!, delegate));
    } catch (e: any) { setNote({ ok: false, text: e.message }); } finally { setBusy(false); }
  }
  async function revoke() {
    setBusy(true); setNote(null);
    try { const r = await revokeDelegate(s.address!, delegate); setNote({ ok: true, text: `Delegation revoked on-chain (ledger ${r.ledger}). It takes effect immediately.` }); setCur(await readDelegation(s.address!, delegate)); }
    catch (e: any) { setNote({ ok: false, text: e.message }); } finally { setBusy(false); }
  }
  if (!s.address) return null;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2 className="h3">Delegates</h2>
      <p className="label">Let another wallet (for example your accountant) act for you on obligations. Delegates can never settle, pay, change your policy or cancel; revoking is immediate. Roles in this workspace only control what you can <i>see and request</i>; this is the on-chain permission.</p>
      <div className="stack" style={{ ["--gap" as any]: "10px", marginTop: 12 }}>
        <label className="field">Delegate address<input className="mono" value={delegate} onChange={(e) => { setDelegate(e.target.value.trim()); setCur(undefined); }} placeholder="G…" aria-invalid={delegate !== "" && !valid} /></label>
        <fieldset style={{ border: 0, padding: 0 }}><legend className="label">May</legend>
          <label className="row"><input type="checkbox" checked={!!(scope & SCOPES.register)} onChange={() => toggle(SCOPES.register)} /> register obligations</label>
          <label className="row"><input type="checkbox" checked={!!(scope & SCOPES.accept)} onChange={() => toggle(SCOPES.accept)} /> accept or reject obligations</label>
          <label className="row"><input type="checkbox" checked={!!(scope & SCOPES.dispute)} onChange={() => toggle(SCOPES.dispute)} /> raise disputes</label></fieldset>
        <label className="field">Valid for (days)<input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
        <div className="row"><button className="btn btn-primary" disabled={!valid || !scope || busy} onClick={() => void grant()}>Grant on-chain</button>
          <button className="btn" disabled={!valid || busy} onClick={() => void check()}>Read current</button>
          <button className="btn" disabled={!valid || busy} onClick={() => void revoke()}>Revoke</button></div>
        {cur !== undefined && <p className="label" role="status">{cur === null ? "No delegation on chain for this address." : cur.scope === 0 ? `Revoked (record version ${cur.version}).` : `Scope ${[cur.scope & 1 ? "register" : "", cur.scope & 2 ? "accept/reject" : "", cur.scope & 4 ? "dispute" : ""].filter(Boolean).join(", ")} until ledger ${cur.expires_ledger}.`}</p>}
        {note && <div className={`banner ${note.ok ? "ok" : "err"}`} role={note.ok ? "status" : "alert"}>{note.text}</div>}
      </div>
    </div>
  );
}
