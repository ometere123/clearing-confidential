"use client";
import { useEffect, useMemo, useState } from "react";
import type { Snapshot } from "@clearing-confidential/schema";
import { solveAndVerify } from "@/lib/solver";
import { fmtAmount } from "@/lib/format";

interface Pt { cap: bigint; status: string; D?: string; W?: string; cash?: string; ok: boolean }

/** How much a party's own net-spend cap changes what can be discharged on THIS snapshot. Each point is a separate certified solve in a Web Worker; nothing is interpolated. */
export function FrontierPanel({ snapshot, party, decimals = 7 }: { snapshot: Snapshot; party: string; decimals?: number }) {
  const key = JSON.stringify(snapshot) + party;
  const me = snapshot.parties.find((p) => p.address === party);
  const caps = useMemo(() => {
    if (!me) return [];
    const base = BigInt(me.max_debit);
    const set = new Set<bigint>([0n, base / 4n, base / 2n, (base * 3n) / 4n, base, base + base / 2n, base * 2n]);
    return [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [held, setHeld] = useState<{ key: string; pts: Pt[] } | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!me) return; let live = true; setErr(null); setHeld(null);
    const ctl = new AbortController();
    (async () => {
      const pts: Pt[] = [];
      for (const cap of caps) {
        const s2: Snapshot = { ...snapshot, parties: snapshot.parties.map((p) => (p.address === party ? { ...p, max_debit: cap.toString() } : p)) };
        const r = await solveAndVerify(s2, { signal: ctl.signal });
        pts.push({ cap, status: r.result.status, D: r.result.D ?? undefined, W: r.result.W ?? undefined, cash: r.result.cash_moved ?? undefined, ok: r.verdict.verified });
      }
      if (live) setHeld({ key, pts });
    })().catch((e) => live && e.name !== "SolveCancelled" && setErr(e.message));
    return () => { live = false; ctl.abort(); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!me) return null;
  if (err) return <div className="banner err" role="alert">{err}</div>;
  const pts = held && held.key === key ? held.pts : null;
  if (!pts) return <div className="card" aria-busy="true">Solving {caps.length} what-if cases on this snapshot…</div>;
  const f = (v: string) => fmtAmount(v, decimals);
  const maxD = pts.reduce((m, p) => (p.D && BigInt(p.D) > m ? BigInt(p.D) : m), 1n);
  const cur = BigInt(me.max_debit);
  return (
    <section className="card" aria-labelledby="fr">
      <h2 className="h3" id="fr">Spend-cap frontier for your address</h2>
      <p className="label" style={{ margin: "6px 0 12px" }}>What would be discharged if your per-settlement cap were different, holding everyone else and every other limit fixed. Computed on this proposal&rsquo;s exact snapshot; each row is a separately verified solve. The row marked “current” is the cap in force today.</p>
      <div style={{ display: "grid", gap: 6, marginBottom: 12 }} role="img" aria-label="Discharged amount for each spend cap">
        {pts.map((p) => (
          <div key={p.cap.toString()} style={{ display: "grid", gridTemplateColumns: "110px 1fr 120px", gap: 8, alignItems: "center", fontSize: 13 }}>
            <span className="mono">{f(p.cap.toString())}{p.cap === cur ? " ·current" : ""}</span>
            <span style={{ background: "var(--divider)", borderRadius: 4, height: 14, position: "relative" }}><span style={{ position: "absolute", inset: 0, width: p.D ? `${Number((BigInt(p.D) * 1000n) / maxD) / 10}%` : "0%", background: p.cap === cur ? "var(--indigo)" : "#6b7fb8", borderRadius: 4 }} /></span>
            <span className="mono">{p.D ? f(p.D) : p.status.toLowerCase()}</span>
          </div>
        ))}
      </div>
      <div tabIndex={0} className="table-wrap"><table><thead><tr><th className="num">Your cap</th><th>Status</th><th className="num">Discharged</th><th className="num">Cash moved</th><th>Checker</th></tr></thead><tbody>
        {pts.map((p) => <tr key={p.cap.toString()}><td className="num">{f(p.cap.toString())}{p.cap === cur ? " (current)" : ""}</td><td>{p.status === "OPTIMAL" ? <span className="chip ok">optimal</span> : <span className="chip err">{p.status.toLowerCase()}</span>}</td><td className="num">{p.D ? f(p.D) : "n/a"}</td><td className="num">{p.cash ? f(p.cash) : "n/a"}</td><td>{p.ok ? <span className="chip ok">verified</span> : <span className="chip err">failed</span>}</td></tr>)}
      </tbody></table></div>
    </section>
  );
}
