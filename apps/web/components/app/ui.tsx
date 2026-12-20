"use client";
// Shared workspace components: the component standard for the authenticated business application.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSession } from "../Session";
import { fmtAmount } from "@/lib/format";

/** Settlement asset code for an explicitly configured independent environment. */
export function useAsset(): { code: string; sandbox: boolean } {
  const c = useSession().config; const code = c?.settlement_asset?.code ?? "not configured";
  return { code, sandbox: !!c?.settlement_asset && c.settlement_asset.class === "sandbox" };
}

/** A monetary value: base units → 7-decimal string, always tabular, always labelled with the asset. Never floats. */
export function Amount({ v, asset = true, signed = false }: { v: string | bigint; asset?: boolean; signed?: boolean }) {
  const { code } = useAsset(); const n = BigInt(v);
  const s = fmtAmount(n < 0n ? -n : n, 7); const sign = n < 0n ? "−" : signed && n > 0n ? "+" : "";
  const [i, f] = s.split(".");
  return <span className="amt" title={`${n.toString()} base units`}>{sign}{i}{f ? <span style={{ color: "var(--ws-text-3)" }}>.{f}</span> : null}{asset && <span style={{ color: "var(--ws-text-3)", fontSize: "0.85em", marginLeft: 4 }}>{code}</span>}</span>;
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return <div className="ws-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{actions && <div className="ws-actions">{actions}</div>}</div>;
}
export function Panel({ title, sub, actions, children }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return <section className="ws-panel"><header><div><h2 className="h3">{title}</h2>{sub && <p>{sub}</p>}</div>{actions && <div className="ws-actions">{actions}</div>}</header>{children}</section>;
}
export function Stat({ k, v, n, tone }: { k: string; v: ReactNode; n?: ReactNode; tone?: "warn" | "ok" }) {
  return <div className="ws-stat"><span className="k">{k}</span><span className="v" style={tone === "warn" ? { color: "var(--ws-warn)" } : tone === "ok" ? { color: "var(--ws-ok)" } : undefined}>{v}</span>{n && <span className="n">{n}</span>}</div>;
}
export function Pill({ tone = "", children }: { tone?: "ok" | "warn" | "err" | "info" | ""; children: ReactNode }) { return <span className={`ws-pill ${tone}`}><i />{children}</span>; }
export function Empty({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) { return <div className="ws-empty"><b>{title}</b>{body && <span style={{ maxWidth: 52 + "ch" }}>{body}</span>}{action}</div>; }
export function Skeleton({ rows = 4 }: { rows?: number }) { return <div className="ws-skel" aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <i key={i} style={{ width: `${95 - i * 12}%` }} />)}</div>; }
export function Notice({ n }: { n: { ok: boolean; text: string } | string | null }) {
  if (!n) return null; const o = typeof n === "string" ? { ok: false, text: n } : n;
  return <div className={`banner ${o.ok ? "ok" : "err"}`} role={o.ok ? "status" : "alert"}>{o.text}</div>;
}

export function Dialog({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} className="ws-dialog ws" aria-labelledby="dlg-title" onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && <div><header><h2 id="dlg-title">{title}</h2><button className="ws-iconbtn" onClick={onClose} aria-label="Close dialog">✕</button></header><div className="dbody">{children}</div>{footer && <footer>{footer}</footer>}</div>}
    </dialog>
  );
}

export interface Col<T> { key: string; label: string; num?: boolean; sort?: (a: T, b: T) => number; render: (r: T) => ReactNode; text?: (r: T) => string; hideBelow?: number }
export interface Filter<T> { label: string; options: { value: string; label: string }[]; pred: (r: T, value: string) => boolean }
/** Searchable, sortable, filterable table with loading / empty / error states. Search matches the `text` of every column. */
export function DataTable<T>({ rows, cols, rowKey, filters = [], searchLabel = "Search", empty, loading, error, pageSize = 25, caption, defaultSort }: { rows: T[] | null; cols: Col<T>[]; rowKey: (r: T) => string; filters?: Filter<T>[]; searchLabel?: string; empty: ReactNode; loading?: boolean; error?: string | null; pageSize?: number; caption: string; defaultSort?: { key: string; dir: 1 | -1 } }) {
  const [q, setQ] = useState(""); const [fv, setFv] = useState<Record<string, string>>({}); const [sort, setSort] = useState(defaultSort ?? null); const [shown, setShown] = useState(pageSize);
  const view = useMemo(() => {
    if (!rows) return [];
    let r = rows.filter((x) => filters.every((f, i) => !fv[i] || f.pred(x, fv[i]!)));
    const needle = q.trim().toLowerCase(); if (needle) r = r.filter((x) => cols.some((c) => (c.text ? c.text(x) : "").toLowerCase().includes(needle)));
    const c = sort && cols.find((k) => k.key === sort.key); if (c?.sort) r = [...r].sort((a, b) => c.sort!(a, b) * sort!.dir);
    return r;
  }, [rows, q, fv, sort, cols, filters]);
  if (error) return <div className="body"><Notice n={error} /></div>;
  if (loading || !rows) return <Skeleton />;
  const tools = rows.length > 0 && (rows.length > 4 || filters.length > 0);
  return (<>
    {tools && <div className="ws-tools" role="search">
      <input type="search" aria-label={searchLabel} placeholder={searchLabel} value={q} onChange={(e) => { setQ(e.target.value); setShown(pageSize); }} />
      {filters.map((f, i) => <select key={f.label} aria-label={f.label} value={fv[i] ?? ""} onChange={(e) => { setFv({ ...fv, [i]: e.target.value }); setShown(pageSize); }}><option value="">{f.label}: all</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}
    </div>}
    {rows.length === 0 ? <div>{empty}</div> : view.length === 0 ? <Empty title="No matching records" body="Nothing matches the current search and filters." action={<button className="btn sm" onClick={() => { setQ(""); setFv({}); }}>Clear filters</button>} /> : (
      <div tabIndex={0} className="ws-tablewrap" role="region" aria-label={caption}><table><caption className="sr-only">{caption}</caption>
        <thead><tr>{cols.map((c) => <th key={c.key} className={c.num ? "num" : ""} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
          {c.sort ? <button onClick={() => setSort(sort?.key === c.key ? { key: c.key, dir: sort.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 })}>{c.label}<span aria-hidden="true">{sort?.key === c.key ? (sort.dir === 1 ? "↑" : "↓") : ""}</span></button> : c.label}</th>)}</tr></thead>
        <tbody>{view.slice(0, shown).map((r) => <tr key={rowKey(r)}>{cols.map((c) => <td key={c.key} className={c.num ? "num" : ""}>{c.render(r)}</td>)}</tr>)}</tbody></table></div>)}
    {rows.length > 0 && <div className="ws-foot"><span>{view.length === rows.length ? `${rows.length} record${rows.length === 1 ? "" : "s"}` : `${view.length} of ${rows.length} records`}</span>{view.length > shown && <button className="btn sm" onClick={() => setShown(shown + pageSize)}>Show {Math.min(pageSize, view.length - shown)} more</button>}</div>}
  </>);
}

export const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
export const ICONS: Record<string, string> = {
  overview: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  obligations: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7",
  liquidity: "M3 7h18v12H3zM3 11h18M7 15h3",
  engine: "M4 18l5-6 4 3 7-9M16 6h4v4",
  settlements: "M5 12l4 4 10-10M4 20h16",
  inbox: "M3 13l3-8h12l3 8v6H3zM3 13h5l1 2h6l1-2h5",
  networks: "M12 5a2 2 0 1 1 0 .01M5 19a2 2 0 1 1 0 .01M19 19a2 2 0 1 1 0 .01M12 7v5M12 12l-6 5M12 12l6 5",
  team: "M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 20v-2a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8",
  proof: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  help: "M12 17v.01M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18",
  panel: "M4 5h16v14H4zM9 5v14",
  menu: "M4 7h16M4 12h16M4 17h16",
};
