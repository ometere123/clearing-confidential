"use client";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/components/Session";
import { api } from "@/lib/api";
import { parseUnits, readTokenBalance, revokePolicy, setPolicyV2 } from "@/lib/tx";
import { trustedLatestLedger } from "@/lib/trust";
import { DelegationPanel } from "@/components/DelegationPanel";
import { Amount, Dialog, Notice, PageHeader, Panel, Pill, Stat, useAsset } from "@/components/app/ui";

const BLANK = { maxDebit: "", minBalance: "0", minReceipt: "0", validDays: "30", budget: "", budgetDays: "1" };
const LEDGERS_PER_DAY = 17280; // ~5 s per ledger
const money = /^(0|[1-9][0-9]{0,29})(\.[0-9]{1,7})?$/;

export default function Liquidity() {
  const s = useSession(); const { code } = useAsset(); const me = s.address!;
  const [pol, setPol] = useState<any | null | undefined>(undefined); const [bal, setBal] = useState<bigint | null | undefined>(undefined); const [ledger, setLedger] = useState<number | null>(null);
  const [f, setF] = useState(BLANK); const [dlg, setDlg] = useState<null | "set" | "revoke">(null); const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    try { setPol((await api("GET", `/v1/policies/${me}`)).policy); } catch { setPol(null); }
    void readTokenBalance(me).then(setBal); void trustedLatestLedger().then(setLedger, () => {});
  }, [me]);
  useEffect(() => { void load(); }, [load]);
  const bad = (v: string, optional = false) => (optional && !v.trim() ? "" : money.test(v.trim()) ? "" : "Use a non-negative amount with at most 7 decimals.");
  const invalid = bad(f.maxDebit) || bad(f.minBalance) || bad(f.minReceipt) || bad(f.budget, true) || !(Number(f.validDays) > 0) || (f.budget.trim() !== "" && !(Number(f.budgetDays) > 0));

  const openSet = () => { setF(pol?.enabled ? { maxDebit: fmt(pol.max_debit), minBalance: fmt(pol.min_balance), minReceipt: fmt(pol.min_receipt), validDays: "30", budget: pol.period_budget && pol.period_budget !== "0" ? fmt(pol.period_budget) : "", budgetDays: pol.period_ledgers ? String(Number(pol.period_ledgers) / LEDGERS_PER_DAY) : "1" } : BLANK); setDlg("set"); };
  const fmt = (v: string) => { const n = BigInt(v); const i = n / 10_000_000n, fr = (n % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, ""); return fr ? `${i}.${fr}` : String(i); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setNote(null); setBusy(true);
    try {
      const l = await trustedLatestLedger();
      const budget = f.budget.trim() ? parseUnits(f.budget) : 0n; const periodLedgers = budget > 0n ? Math.round(Number(f.budgetDays) * LEDGERS_PER_DAY) : 0;
      const r = await setPolicyV2(me, { expectedVersion: pol ? Number(pol.version) : 0, maxDebit: parseUnits(f.maxDebit), minBalance: f.minBalance.trim() === "0" ? 0n : parseUnits(f.minBalance), minReceipt: f.minReceipt.trim() === "0" ? 0n : parseUnits(f.minReceipt), validUntilLedger: l + Math.round(Number(f.validDays) * LEDGERS_PER_DAY), periodBudget: budget, periodLedgers });
      setNote({ ok: true, text: `Policy ${pol ? "updated" : "created"} on-chain in ledger ${r.ledger}.` }); setDlg(null); setTimeout(load, 1500);
    } catch (x: any) { setNote({ ok: false, text: x.message }); } finally { setBusy(false); }
  };
  const revoke = async () => { setNote(null); setBusy(true); try { const r = await revokePolicy(me, Number(pol.version)); setNote({ ok: true, text: `Policy revoked on-chain (ledger ${r.ledger}). No settlement can use your funds until you publish a new one.` }); setDlg(null); setTimeout(load, 1500); } catch (x: any) { setNote({ ok: false, text: x.message }); } finally { setBusy(false); } };

  const active = !!pol?.enabled; const daysLeft = pol && ledger ? Math.max(0, (Number(pol.valid_until_ledger) - ledger) / LEDGERS_PER_DAY) : null;
  const hasBudget = pol?.period_budget && pol.period_budget !== "0";
  return (<>
    <PageHeader title="Liquidity" sub={<>Your treasury policy lives in the Clearing contract and is enforced there, not by this app. A settlement can only move your {code} within these limits, and only with your own signature.</>}
      actions={<>{active && <button className="btn btn-danger" onClick={() => setDlg("revoke")}>Revoke policy</button>}<button className="btn btn-primary" onClick={openSet}>{pol ? "Replace policy" : "Create policy"}</button></>} />
    <Notice n={note} />
    <div className="ws-stats">
      <Stat k="Available liquidity" v={bal === undefined ? "…" : bal === null ? "unavailable" : <Amount v={bal} />} n="Wallet balance, read live from the token contract" />
      <Stat k="Per-settlement cap" v={pol === undefined ? "…" : active ? <Amount v={pol.max_debit} /> : "No policy"} n="Most one settlement may take from you" tone={pol === null ? "warn" : undefined} />
      <Stat k="Budget left in window" v={pol === undefined ? "…" : hasBudget ? <Amount v={pol.budget_remaining ?? "0"} /> : "No budget"} n={hasBudget ? `of ${fmt(pol.period_budget)} per ${(Number(pol.period_ledgers) / LEDGERS_PER_DAY).toFixed(2)} days` : "Cumulative limit not set"} />
      <Stat k="Policy validity" v={pol === undefined ? "…" : !active ? "n/a" : daysLeft === null ? `ledger ${pol.valid_until_ledger}` : `${daysLeft.toFixed(1)} days`} n={active ? `version ${pol.version} · ends at ledger ${pol.valid_until_ledger}` : "Create one to take part in settlements"} />
    </div>
    <Panel title="Current on-chain policy" sub="Read from Soroban, not from the application database." actions={pol === undefined ? undefined : <Pill tone={active ? "ok" : "warn"}>{active ? "Active" : pol ? "Revoked" : "None"}</Pill>}>
      {pol === undefined ? <div className="ws-skel"><i /><i /><i /></div> : !pol ? <div className="ws-empty"><b>No policy on-chain for your address</b><span>Without a policy you cannot be included in a settlement. This protects you: nothing can move without limits you set.</span><button className="btn btn-primary" onClick={openSet}>Create policy</button></div> :
        <dl className="kv" style={{ padding: 16 }}>
          <dt>Per-settlement cap</dt><dd><Amount v={pol.max_debit} />: the most one settlement may take from you in net cash</dd>
          <dt>Cumulative budget</dt><dd>{hasBudget ? <><Amount v={pol.period_budget} /> per {(Number(pol.period_ledgers) / LEDGERS_PER_DAY).toFixed(2)} days; <Amount v={pol.budget_remaining ?? "0"} /> left in the current window</> : "None"}</dd>
          <dt>Protected reserve</dt><dd><Amount v={pol.min_balance} />: your balance can never fall below this after a settlement</dd>
          <dt>Minimum receipt</dt><dd><Amount v={pol.min_receipt} />: smallest net inflow you will accept (0 = no minimum)</dd>
          <dt>Valid until</dt><dd>ledger {pol.valid_until_ledger}{daysLeft !== null ? ` (about ${daysLeft.toFixed(1)} days)` : ""}</dd>
        </dl>}
    </Panel>
    <DelegationPanel />
    <Dialog open={dlg === "set"} onClose={() => setDlg(null)} title={pol ? "Replace liquidity policy" : "Create liquidity policy"} footer={<><button className="btn" type="button" onClick={() => setDlg(null)}>Cancel</button><button className="btn btn-primary" type="submit" form="pol-form" disabled={busy || !!invalid}>{busy ? "Waiting for wallet…" : "Sign & publish policy"}</button></>}>
      <form id="pol-form" className="ws-form" onSubmit={submit}>
        <label className="field">Per-settlement cap ({code})<input inputMode="decimal" value={f.maxDebit} onChange={(e) => setF({ ...f, maxDebit: e.target.value })} aria-invalid={!!bad(f.maxDebit) && !!f.maxDebit} required /><span className="hint">The most one settlement may take from you in net cash.</span></label>
        <div className="ws-form two">
          <label className="field">Cumulative budget (optional)<input inputMode="decimal" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} placeholder="No budget" /><span className="hint">Limits all settlements in a rolling window.</span></label>
          <label className="field">Budget window (days)<input type="number" min={0.01} max={364} step="any" value={f.budgetDays} onChange={(e) => setF({ ...f, budgetDays: e.target.value })} disabled={!f.budget.trim()} /></label>
          <label className="field">Protected reserve<input inputMode="decimal" value={f.minBalance} onChange={(e) => setF({ ...f, minBalance: e.target.value })} required /></label>
          <label className="field">Minimum net receipt<input inputMode="decimal" value={f.minReceipt} onChange={(e) => setF({ ...f, minReceipt: e.target.value })} required /></label>
        </div>
        <label className="field">Valid for (days)<input type="number" min={0.01} max={364} step="any" value={f.validDays} onChange={(e) => setF({ ...f, validDays: e.target.value })} required /></label>
        <div className="banner">{!invalid && f.maxDebit ? <>In plain terms: a settlement may take at most <b>{f.maxDebit} {code}</b> from you{f.budget.trim() ? <>, and <b>{f.budget} {code}</b> in total per {f.budgetDays} day(s)</> : ""}, may never leave you below <b>{f.minBalance} {code}</b>, and will not push you into receiving less than <b>{f.minReceipt} {code}</b> net. Re-setting a policy does not reset what you have already spent in the window.</> : "Enter the limits above to see them summarised."}</div>
      </form>
      <Notice n={dlg === "set" ? note : null} />
    </Dialog>
    <Dialog open={dlg === "revoke"} onClose={() => setDlg(null)} title="Revoke your policy?" footer={<><button className="btn" onClick={() => setDlg(null)}>Keep policy</button><button className="btn btn-danger" disabled={busy} onClick={() => void revoke()}>{busy ? "Waiting for wallet…" : "Sign & revoke"}</button></>}>
      <p>After revoking, no settlement can use your {code} until you publish a new policy. Pending approvals that depend on this policy will fail on-chain.</p>
    </Dialog>
  </>);
}
