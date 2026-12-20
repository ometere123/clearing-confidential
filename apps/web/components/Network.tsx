"use client";
import { fmtAmount } from "@/lib/format";

export interface NEdge { id: string; from: string; to: string; amount: string; discharged: string }
export interface NTransfer { from: string; to: string; amount: string }

/** Obligation graph with exact amounts. Solid arrows = original invoices (filled share = discharged); dashed bronze = net cash routes.
 *  An equivalent table is always rendered below for screen readers and keyboard users. */
export function Network({ parties, edges, transfers = [], decimals = 0, unit = "" }: { parties: string[]; edges: NEdge[]; transfers?: NTransfer[]; decimals?: number; unit?: string }) {
  const W = 420, H = 270, cx = W / 2, cy = H / 2 + 8, R = 96;
  const pos = new Map(parties.map((p, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / parties.length; return [p, { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) }]; }));
  const arrow = (a: { x: number; y: number }, b: { x: number; y: number }, bend0: number, fromId = "", toId = "", t = 0.5) => {
    // bend sides are absolute per pair (not per direction) so invoices and cash routes never share a side
    const bend = fromId <= toId ? bend0 : -bend0;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    const s = { x: a.x + ux * 26, y: a.y + uy * 26 }, e = { x: b.x - ux * 30, y: b.y - uy * 30 };
    const mx = (s.x + e.x) / 2 - uy * bend, my = (s.y + e.y) / 2 + ux * bend;
    const q = (1 - t) * (1 - t), r = 2 * (1 - t) * t, u = t * t; // label sits at parameter t on the curve so invoice and cash labels separate along the edge
    return { d: `M${s.x},${s.y} Q${mx},${my} ${e.x},${e.y}`, mx: q * s.x + r * mx + u * e.x, my: q * s.y + r * my + u * e.y };
  };
  const pairCount = new Map<string, number>();
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="ring" role="img" aria-label={`Obligation network with ${parties.length} parties, ${edges.length} obligations and ${transfers.length} net payments`} style={{ width: "100%", height: "auto", maxWidth: 520 }}>
        <defs>
          <marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#283c78" /></marker>
          <marker id="ahb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8a6130" /></marker>
        </defs>
        {edges.map((e) => {
          const k = [e.from, e.to].sort().join("|"), n = (pairCount.get(k) ?? 0); pairCount.set(k, n + 1);
          const a = pos.get(e.from), b = pos.get(e.to); if (!a || !b) return null;
          const { d, mx, my } = arrow(a, b, 24 + n * 16, e.from, e.to, 0.62);
          const full = BigInt(e.amount) > 0n && BigInt(e.discharged) === BigInt(e.amount), part = BigInt(e.discharged) > 0n && !full;
          return (
            <g key={e.id}>
              <path d={d} fill="none" stroke={full ? "#283c78" : part ? "#6f83bd" : "#b6bfd3"} strokeWidth={full ? 3 : 2.2} strokeDasharray={full || part ? undefined : "2 4"} markerEnd="url(#ah)" />
              <text x={mx} y={my - 4} fontSize="11" textAnchor="middle" fill="#142039" stroke="#fff" strokeWidth="3" paintOrder="stroke">{fmtAmount(e.discharged, decimals)}/{fmtAmount(e.amount, decimals)}</text>
            </g>
          );
        })}
        {transfers.map((t, i) => {
          const a = pos.get(t.from), b = pos.get(t.to); if (!a || !b) return null;
          const { d, mx, my } = arrow(a, b, -34, t.from, t.to, 0.36);
          return (<g key={i}><path d={d} fill="none" stroke="#b88a50" strokeWidth="3" strokeDasharray="7 5" markerEnd="url(#ahb)" /><text x={mx} y={my + 4} fontSize="11" textAnchor="middle" fill="#8a6130" stroke="#fff" strokeWidth="3" paintOrder="stroke">cash {fmtAmount(t.amount, decimals)}</text></g>);
        })}
        {parties.map((p) => { const q = pos.get(p)!; return (<g key={p}><circle cx={q.x} cy={q.y} r="22" fill="#fff" stroke="#142039" strokeWidth="2" /><text x={q.x} y={q.y + 4} textAnchor="middle" fontSize="12" fontWeight="600" fill="#142039">{p.length > 4 ? p.slice(0, 4) : p}</text></g>); })}
      </svg>
      <p className="label" style={{ marginTop: 6 }}>Solid arrow: invoice (amount discharged / amount owed). Dashed bronze: net cash payment. {unit && <>Amounts in {unit}.</>}</p>
      <details style={{ marginTop: 8 }}>
        <summary className="link-btn">Show as table</summary>
        <div tabIndex={0} className="table-wrap" style={{ marginTop: 8 }}>
          <table><caption className="sr-only">Obligations and net payments</caption>
            <thead><tr><th>Kind</th><th>From</th><th>To</th><th className="num">Owed</th><th className="num">Discharged</th></tr></thead>
            <tbody>
              {edges.map((e) => <tr key={e.id}><td>Invoice {e.id}</td><td>{e.from}</td><td>{e.to}</td><td className="num">{fmtAmount(e.amount, decimals)}</td><td className="num">{fmtAmount(e.discharged, decimals)}</td></tr>)}
              {transfers.map((t, i) => <tr key={`t${i}`}><td>Net cash payment</td><td>{t.from}</td><td>{t.to}</td><td className="num">n/a</td><td className="num">{fmtAmount(t.amount, decimals)}</td></tr>)}
            </tbody></table>
        </div>
      </details>
    </div>
  );
}
