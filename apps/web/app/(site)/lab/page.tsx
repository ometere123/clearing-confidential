"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { fixtureToSnapshot, type FixtureCase } from "@clearing-confidential/fixtures/src/core";
import cases from "../../../../../packages/fixtures/data/reference_cases.json";
import type { Snapshot } from "@clearing-confidential/schema";
import { verifyResult } from "@clearing-confidential/verifier";
import { SolveView } from "@/components/SolveView";
import { solveAndVerify } from "@/lib/solver";
import { fmtAmount } from "@/lib/format";
import type { JudgeResult, JudgeStep } from "@/lib/judge-run";

const CASES = (cases as any).cases as FixtureCase[];
type Tab = "baselines" | "frontier" | "checker" | "testnet";

export default function Lab() {
  const [tab, setTab] = useState<Tab>("baselines");
  const tabs: [Tab, string][] = [["baselines", "Baselines"], ["frontier", "Spend-cap frontier"], ["checker", "Certificate checker"], ["testnet", "Run on Testnet"]];
  return (
    <div className="wrap" style={{ paddingTop: 24 }}>
      <div className="banner" role="note"><b>Sample data, no transactions.</b> The lab runs entirely in your browser.</div>
      <h1 className="h2" style={{ margin: "24px 0 16px" }}>Lab</h1>
      <div className="tabs" role="tablist" aria-label="Lab sections">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
      <div style={{ marginTop: 24 }}>{tab === "baselines" ? <Baselines /> : tab === "frontier" ? <Frontier /> : tab === "checker" ? <Checker /> : <Testnet />}</div>
    </div>
  );
}

function Baselines() {
  const [i, setI] = useState(0);
  const snap = useMemo(() => fixtureToSnapshot(CASES[i]!), [i]);
  return (<div className="stack" style={{ ["--gap" as any]: "16px" }}>
    <p className="lede">Every strategy is held to the same limits by the same independent checker. Some scenarios give Clearing no edge; those are included on purpose.</p>
    <label className="field" style={{ maxWidth: 420 }}>Scenario<select value={i} onChange={(e) => setI(Number(e.target.value))}>{CASES.map((c, k) => <option key={c.name} value={k}>{c.name.replace(/_/g, " ")}</option>)}</select></label>
    <SolveView snapshot={snap} />
  </div>);
}

function Frontier() {
  const base = useMemo(() => fixtureToSnapshot(CASES.find((c) => c.name === "cycle_receipt_floors")!), []);
  const caps = [0, 5, 10, 20, 30, 40, 60, 100];
  const [pts, setPts] = useState<{ cap: number; status: string; D?: string; cash?: string; ok: boolean }[] | null>(null);
  useEffect(() => { (async () => {
    const out = [];
    for (const cap of caps) {
      const s: Snapshot = { ...base, parties: base.parties.map((p) => (p.address === "A" ? { ...p, max_debit: String(cap) } : p)) };
      const r = await solveAndVerify(s);
      out.push({ cap, status: r.result.status, D: r.result.D ?? undefined, cash: r.result.cash_moved ?? undefined, ok: r.verdict.verified });
    }
    setPts(out);
  })().catch(() => setPts([])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const max = Math.max(1, ...(pts ?? []).map((p) => Number(p.D ?? 0)));
  return (<div className="stack" style={{ ["--gap" as any]: "16px" }}>
    <p className="lede">How much more gets discharged as party A is allowed to spend more net cash. Each point is a separate certified solve; nothing is interpolated.</p>
    {!pts ? <div className="card" aria-busy="true">Solving {caps.length} cases…</div> : (<>
      <div className="card"><svg viewBox="0 0 560 240" role="img" aria-label="Discharged amount against A's spend cap, discrete points" style={{ width: "100%", height: "auto" }}>
        <line x1="50" y1="200" x2="540" y2="200" stroke="#d9dfe8" /><line x1="50" y1="20" x2="50" y2="200" stroke="#d9dfe8" />
        {pts.map((p, k) => { const x = 70 + k * (460 / (pts.length - 1)); const y = p.D ? 200 - (Number(p.D) / max) * 170 : 200; return (<g key={p.cap}>
          {p.D ? <rect x={x - 14} y={y} width="28" height={200 - y} fill="#283c78" opacity=".85" /> : <text x={x} y={190} textAnchor="middle" fontSize="11" fill="#a3231b">infeasible</text>}
          <text x={x} y={218} textAnchor="middle" fontSize="11" fill="#536176">{p.cap}</text>{p.D && <text x={x} y={y - 6} textAnchor="middle" fontSize="11" fill="#142039">{p.D}</text>}</g>); })}
        <text x="295" y="236" textAnchor="middle" fontSize="11" fill="#536176">A's spend cap (sample units)</text></svg></div>
      <div tabIndex={0} className="table-wrap"><table><thead><tr><th className="num">A's cap</th><th>Status</th><th className="num">Discharged</th><th className="num">Cash moved</th><th>Checker</th></tr></thead><tbody>
        {pts.map((p) => <tr key={p.cap}><td className="num">{p.cap}</td><td>{p.status === "OPTIMAL" ? <span className="chip ok">optimal</span> : <span className="chip err">{p.status.toLowerCase()}</span>}</td><td className="num">{p.D ?? "n/a"}</td><td className="num">{p.cash ?? "n/a"}</td><td>{p.ok ? <span className="chip ok">verified</span> : <span className="chip err">failed</span>}</td></tr>)}
      </tbody></table></div></>)}
  </div>);
}

function Checker() {
  const demo = useMemo(() => fixtureToSnapshot(CASES[0]!), []);
  const [snapT, setSnapT] = useState(""), [resT, setResT] = useState("");
  const [out, setOut] = useState<{ verified: boolean; checks: { name: string; ok: boolean; detail?: string }[]; errors: string[] } | { parse: string } | null>(null);
  async function load() { const r = await solveAndVerify(demo); setSnapT(JSON.stringify(demo, null, 2)); setResT(JSON.stringify(r.result, null, 2)); setOut(null); }
  function check() { try { setOut(verifyResult(JSON.parse(snapT), JSON.parse(resT)) as any); } catch (e: any) { setOut({ parse: e.message }); } }
  function tamper() { try { const r = JSON.parse(resT); r.D = String(BigInt(r.D ?? 0) + 1n); setResT(JSON.stringify(r, null, 2)); setOut(null); } catch { /* ignore */ } }
  return (<div className="stack" style={{ ["--gap" as any]: "16px" }}>
    <p className="lede">Paste a snapshot and a solver result. The independent TypeScript verifier recomputes the constraint network from the snapshot alone and checks every part of the certificate. It shares no code with the Rust solver.</p>
    <div className="row"><button className="btn" onClick={() => void load()}>Load a sample</button><button className="btn" onClick={tamper} disabled={!resT}>Tamper with the result (+1 discharged)</button></div>
    <div className="grid g2"><label className="field">Snapshot JSON<textarea value={snapT} onChange={(e) => setSnapT(e.target.value)} spellCheck={false} /></label><label className="field">Result JSON<textarea value={resT} onChange={(e) => setResT(e.target.value)} spellCheck={false} /></label></div>
    <div><button className="btn btn-primary" onClick={check} disabled={!snapT || !resT}>Verify certificate</button></div>
    {out && ("parse" in out ? <div className="banner err" role="alert">Could not read the input: {out.parse}</div> : (<div className="card" aria-live="polite"><div className="row">{out.verified ? <span className="chip ok"><span className="dot" />verified</span> : <span className="chip err">rejected</span>}</div>
      <div tabIndex={0} className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>{out.checks.map((c, i) => <tr key={i}><td>{c.name}</td><td>{c.ok ? <span className="chip ok">pass</span> : <span className="chip err">fail</span>}</td><td className="mono" style={{ fontSize: 12 }}>{c.detail}</td></tr>)}</tbody></table></div>
      {out.errors.length > 0 && <ul>{out.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}</div>))}
  </div>);
}

function Testnet() {
  const [steps, setSteps] = useState<JudgeStep[]>([]); const [res, setRes] = useState<JudgeResult | null>(null);
  const [err, setErr] = useState<string | null>(null); const [running, setRunning] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  async function go() {
    setSteps([]); setRes(null); setErr(null); setRunning(true);
    const c = (ctl.current = new AbortController());
    try { const { runJudgeOnTestnet } = await import("@/lib/judge-run"); setRes(await runJudgeOnTestnet((s) => setSteps((x) => [...x, s]), c.signal)); }
    catch (e: any) { setErr(e?.message ?? String(e)); } finally { setRunning(false); }
  }
  return (<div className="stack" style={{ ["--gap" as any]: "16px" }}>
    <p className="lede">This inherited Standard-mode demonstration can run a public Stellar <b>Testnet</b> settlement from your browser. It creates disposable keys in this tab, funds them from Friendbot, deploys a fresh contract, registers sample obligations, solves and checks the plan, collects participant authorizations, and submits the settlement. It does not use your wallet or Clearing Confidential's confidential workflow. Testnet transactions are public and this demonstration makes no invoice-privacy claim.</p>
    <div className="banner" role="note"><b>Standard-mode Testnet demonstration. Public amounts and transfers.</b> Running it creates disposable Testnet accounts, a test asset, and a temporary contract from this browser. The result is visible on Stellar Testnet. This is not confidential settlement and does not use Clearing Confidential's undeployed confidential clearing contract.</div>
    <div className="row"><button className="btn btn-primary" disabled={running} onClick={() => void go()}>{running ? "Running on Testnet…" : "Run on Stellar Testnet"}</button>{running && <button className="btn" onClick={() => ctl.current?.abort()}>Cancel</button>}</div>
    {steps.length > 0 && <ol className="card" aria-live="polite" style={{ margin: 0, paddingLeft: 28, display: "grid", gap: 6 }}>{steps.map((s, i) => <li key={i}><b>{s.name}</b> <span className="label">+{(s.at / 1000).toFixed(1)}s</span>{s.detail && <div className="mono" style={{ fontSize: 12, wordBreak: "break-all" }}>{JSON.stringify(s.detail)}</div>}</li>)}</ol>}
    {err && <div className="banner err" role="alert"><b>The run stopped:</b> {err}. Nothing is hidden or retried silently; run it again to start from scratch with new keys.</div>}
    {res && <div className="card"><div className="chip ok"><span className="dot" />confirmed on Testnet</div>
      <dl className="kv" style={{ marginTop: 12 }}><dt>Settlement tx</dt><dd className="mono"><a href={`https://stellar.expert/explorer/testnet/tx/${res.settleTx}`} target="_blank" rel="noreferrer">{res.settleTx}</a></dd><dt>Ledger</dt><dd>{res.settleLedger}</dd><dt>Contract</dt><dd className="mono">{res.contract}</dd><dt>Batch id</dt><dd className="mono">{res.batchId}</dd><dt>Discharged</dt><dd>{fmtAmount(res.grossDischarge, 7)} CCLAB</dd><dt>Cash moved</dt><dd>{fmtAmount(res.cashMoved, 7)} CCLAB</dd></dl>
      <button className="btn" style={{ marginTop: 12 }} onClick={() => { const url = URL.createObjectURL(new Blob([JSON.stringify(res, null, 2)], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = `clearing-judge-run-${res.settleTx.slice(0, 8)}.json`; a.click(); URL.revokeObjectURL(url); }}>Download run as JSON</button></div>}
  </div>);
}
