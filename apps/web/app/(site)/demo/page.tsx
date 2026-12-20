"use client";
import { useMemo, useState } from "react";
import { fixtureToSnapshot, type FixtureCase } from "@clearing-confidential/fixtures/src/core";
import cases from "../../../../../packages/fixtures/data/reference_cases.json";
import type { Snapshot } from "@clearing-confidential/schema";
import { SolveView } from "@/components/SolveView";

const CASES = (cases as any).cases as FixtureCase[];
const LABEL: Record<string, string> = {
  cycle_receipt_floors: "Three-party cycle with receipt floors (the landing example)", cycle_infeasible: "Limits that cannot all be met", acyclic_path: "Chain with no cycle",
  fan_in: "Many payers, one receiver", frontier_0: "Spend cap sweep · cap 0", frontier_10: "Spend cap sweep · cap 10", frontier_20: "Spend cap sweep · cap 20", frontier_30: "Spend cap sweep · cap 30", frontier_40: "Spend cap sweep · cap 40",
  priority_choice: "Priorities decide which invoice clears", indivisible_invoice: "An invoice that cannot be part-paid", reserve_restoration: "Protected reserve is restored",
};

export default function Demo() {
  const [idx, setIdx] = useState(0);
  const base = useMemo(() => fixtureToSnapshot(CASES[idx]!), [idx]);
  const [snap, setSnap] = useState<Snapshot>(base);
  const pick = (i: number) => { setIdx(i); setSnap(fixtureToSnapshot(CASES[i]!)); };
  const setParty = (a: string, k: "balance" | "reserve" | "max_debit" | "min_receipt", v: string) => setSnap((s) => ({ ...s, parties: s.parties.map((p) => (p.address === a ? { ...p, [k]: clean(v) } : p)) }));
  const setEdge = (id: string, k: "amount" | "weight", v: string) => setSnap((s) => ({ ...s, edges: s.edges.map((e) => (e.id === id ? { ...e, [k]: k === "weight" ? Number(clean(v) || 0) : clean(v) } : e)) }));
  const togglePartial = (id: string) => setSnap((s) => ({ ...s, edges: s.edges.map((e) => (e.id === id ? { ...e, partial_allowed: !e.partial_allowed } : e)) }));
  const valid = snap.edges.every((e) => /^[1-9][0-9]{0,15}$/.test(String(e.amount))) && snap.parties.every((p) => ["balance", "reserve", "max_debit", "min_receipt"].every((k) => /^(0|[1-9][0-9]{0,15})$/.test(String((p as any)[k]))));
  return (
    <div className="wrap" style={{ paddingTop: 24 }}>
      <div className="banner" role="note"><b>Sample data, no transactions.</b> Everything here runs in your browser with the same solver and checker as the real path. No wallet, no network, no funds.</div>
      <h1 className="h2" style={{ margin: "24px 0 8px" }}>Try the clearing engine</h1>
      <p className="lede">Pick a scenario, then change any limit or invoice. The plan, the certificate check and the baseline comparison recompute instantly.</p>
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr)", marginTop: 24 }}>
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", alignItems: "start" }}>
          <div className="stack" style={{ ["--gap" as any]: "16px" }}>
            <label className="field">Scenario<select value={idx} onChange={(e) => pick(Number(e.target.value))}>{CASES.map((c, i) => <option key={c.name} value={i}>{LABEL[c.name] ?? c.name}</option>)}</select></label>
            <div className="card"><h2 className="h3">Invoices</h2>
              <div tabIndex={0} className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Debtor → creditor</th><th>Owed</th><th>Priority</th><th>Part-pay</th></tr></thead><tbody>
                {snap.edges.map((e) => <tr key={e.id}><td>{e.debtor} → {e.creditor}</td>
                  <td><input aria-label={`Amount of invoice ${e.id}`} inputMode="numeric" value={String(e.amount)} onChange={(ev) => setEdge(e.id, "amount", ev.target.value)} style={{ minWidth: 80 }} /></td>
                  <td><input aria-label={`Priority of invoice ${e.id}`} inputMode="numeric" value={String(e.weight)} onChange={(ev) => setEdge(e.id, "weight", ev.target.value)} style={{ minWidth: 60 }} /></td>
                  <td><input type="checkbox" aria-label={`Invoice ${e.id} may be part-paid`} checked={e.partial_allowed} onChange={() => togglePartial(e.id)} style={{ minHeight: 24, width: 24 }} /></td></tr>)}
              </tbody></table></div></div>
            <div className="card"><h2 className="h3">Each party's limits</h2>
              <div tabIndex={0} className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Party</th><th>Cash</th><th>Protected reserve</th><th>Spend cap</th><th>Min receipt</th></tr></thead><tbody>
                {snap.parties.map((p) => <tr key={p.address}><td><b>{p.address}</b></td>{(["balance", "reserve", "max_debit", "min_receipt"] as const).map((k) => <td key={k}><input aria-label={`${p.address} ${k.replace("_", " ")}`} inputMode="numeric" value={String(p[k])} onChange={(ev) => setParty(p.address, k, ev.target.value)} style={{ minWidth: 76 }} /></td>)}</tr>)}
              </tbody></table></div>
              <p className="label" style={{ marginTop: 8 }}>Cash and limits are sample units. “Spend cap” is the most a party may pay out net; “Min receipt” is the least it must net-receive to take part.</p>
              <button className="btn" style={{ marginTop: 12 }} onClick={() => setSnap(base)}>Reset to scenario</button></div>
          </div>
          <div>{valid ? <SolveView snapshot={snap} /> : <div className="banner warn" role="alert">Enter whole, non-negative numbers (invoice amounts must be above zero).</div>}</div>
        </div>
      </div>
    </div>
  );
}
const clean = (v: string) => v.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "").slice(0, 16);
