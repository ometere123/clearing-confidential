"use client";
import { useEffect, useState } from "react";
import { fixtureToSnapshot } from "@clearing-confidential/fixtures/src/core";
import cases from "../../../packages/fixtures/data/reference_cases.json";
import { solveAndVerify, type Solved } from "@/lib/solver";
import { Network } from "./Network";
import { transferPlan } from "@clearing-confidential/schema";
import { dischargeById, netByAddress } from "@/lib/results";

/** The landing-page example is not a mock-up: it runs the real solver in your browser and shows the independent checker's verdict. */
export function WorkedExample() {
  const [s, setS] = useState<Solved | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const snap = fixtureToSnapshot((cases as any).cases[0]);
  useEffect(() => { const c = new AbortController(); solveAndVerify(snap, { signal: c.signal }).then(setS, (e) => e.name !== "SolveCancelled" && setErr(String(e.message))); return () => c.abort(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="banner err" role="alert">The in-browser solver could not start ({err}). The numbers below need it.</div>;
  const edges = snap.edges.map((e) => ({ id: e.id, from: e.debtor, to: e.creditor, amount: String(e.amount), discharged: s ? (dischargeById(s.result).get(e.id) ?? "0") : "0" }));
  const transfers = s ? transferPlan(snap.parties.map((p) => p.address), snap.parties.map((p) => netByAddress(s.result).get(p.address) ?? 0n)) : [];
  const total = snap.edges.reduce((a, e) => a + BigInt(e.amount), 0n);
  return (
    <div className="card" style={{ background: "#fff", color: "var(--ink)" }} aria-live="polite">
      <div className="row between"><span className="eyebrow">Worked example · sample data</span>{s ? (s.verdict.verified ? <span className="chip ok"><span className="dot" />certificate independently verified</span> : <span className="chip err">verification failed</span>) : <span className="chip mute">solving…</span>}</div>
      <div style={{ margin: "14px 0" }}><Network parties={snap.parties.map((p) => p.address)} edges={edges} transfers={transfers} unit="sample units" /></div>
      <div className="grid g3" style={{ gap: 10 }}>
        <div><div className="label">Owed in total</div><div className="big-num" style={{ fontSize: 32 }}>{String(total)}</div></div>
        <div><div className="label">Discharged</div><div className="big-num" style={{ fontSize: 32 }}>{s ? s.result.D : "…"}</div></div>
        <div><div className="label">Cash moved</div><div className="big-num" style={{ fontSize: 32 }}>{s ? s.result.cash_moved : "…"}</div></div>
      </div>
      <p className="label" style={{ marginTop: 10 }}>{s ? `${String(total - BigInt(s.result.D))} stays open because A will spend at most 20 net and B and C each insist on receiving at least 10. Solved in ${s.ms.toFixed(0)} ms in your browser.` : "Running the Rust optimizer (WASM) in your browser…"}</p>
    </div>
  );
}
