"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { buildReview } from "@clearing-confidential/soroban";
import { transferPlan } from "@clearing-confidential/schema";
import { api } from "@/lib/api";
import { useSession } from "@/components/Session";
import { Amount, DataTable, Empty, Notice, PageHeader, Panel, Stat, useAsset, type Col } from "@/components/app/ui";
import { EXPLORER, fmtAmount, shortHash } from "@/lib/format";
import { planFromApi } from "@/lib/plan";

const cell = (v: unknown) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

/** Reconciliation: what was actually settled on-chain. Rows exist only for proposals confirmed against the on-chain receipt. */
export default function Reconciliation() {
  const s = useSession(); const org = s.activeOrg!; const { code } = useAsset();
  const [p, setP] = useState<any[] | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { api("GET", `/v1/orgs/${org.id}/proposals`).then((r) => setP(r.proposals.filter((x: any) => x.status === "CONFIRMED")), (e) => setErr(e.message)); }, [org.id]);
  const exportLedger = async () => {
    setBusy(true); setNote(null);
    try {
      const lines: string[] = [["settlement_id", "batch_id", "tx_hash", "confirmed_ledger", "obligation_id", "debtor", "creditor", "asset", "original_outstanding", "discharged", "outstanding_after"].join(",")];
      const cash: string[] = [["settlement_id", "tx_hash", "asset", "from", "to", "cash_amount"].join(",")];
      for (const x of p ?? []) {
        const d = await api("GET", `/v1/orgs/${org.id}/proposals/${x.id}`); if (!d.plan || !d.snapshot) continue;
        const plan = planFromApi(d.plan); const rev = buildReview(d.snapshot, plan);
        for (const i of rev.invoices) lines.push([x.id, x.batch_id, x.tx_hash, x.evidence_ledger, i.id, i.debtor, i.creditor, code, fmtAmount(i.original, 7).replace(/,/g, ""), fmtAmount(i.discharged, 7).replace(/,/g, ""), fmtAmount(i.residual, 7).replace(/,/g, "")].map(cell).join(","));
        for (const t of transferPlan(plan.participants.map((q) => q.address), plan.expected_net)) cash.push([x.id, x.tx_hash, code, t.from, t.to, fmtAmount(t.amount, 7).replace(/,/g, "")].map(cell).join(","));
      }
      for (const [name, rows] of [[`clearing-settled-invoices-${code}.csv`, lines], [`clearing-cash-movements-${code}.csv`, cash]] as const) { const url = URL.createObjectURL(new Blob([rows.join("\n") + "\n"], { type: "text/csv" })); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url); }
      setNote({ ok: true, text: `Exported ${lines.length - 1} settled invoice line(s) and ${cash.length - 1} cash movement(s) from ${p?.length ?? 0} confirmed settlement(s).` });
    } catch (e: any) { setNote({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const cols: Col<any>[] = [
    { key: "id", label: "Settlement", render: (x) => <Link className="mono" href={`/app/settlements/${x.id}`}>{shortHash(x.id)}</Link>, text: (x) => x.id },
    { key: "b", label: "Batch", render: (x) => <span className="mono">{shortHash(x.batch_id ?? "")}</span>, text: (x) => x.batch_id ?? "" },
    { key: "tx", label: "Transaction", render: (x) => <a className="mono" href={`${EXPLORER}/tx/${x.tx_hash}`} target="_blank" rel="noreferrer">{shortHash(x.tx_hash)}</a>, text: (x) => x.tx_hash ?? "" },
    { key: "l", label: "Ledger", num: true, sort: (a, b) => a.evidence_ledger - b.evidence_ledger, render: (x) => x.evidence_ledger },
    { key: "pf", label: "Proof", render: (x) => <Link className="btn sm" href={`/proof/${x.batch_id}`}>Proof page</Link> },
  ];
  return (<>
    <PageHeader title="Reconciliation" sub={<>Settlements confirmed against the on-chain receipt. Exports list, per invoice, what was discharged, what stays outstanding and which cash actually moved.</>} actions={<button className="btn btn-primary" disabled={busy || !p?.length} onClick={() => void exportLedger()}>{busy ? "Preparing…" : "Export accounting CSV"}</button>} />
    <Notice n={err} /><Notice n={note} />
    <div className="ws-stats"><Stat k="Confirmed settlements" v={p ? String(p.length) : "…"} n="Verified against Soroban receipts" /><Stat k="Asset" v={code} n="All amounts in 7-decimal base units, displayed as decimals" /><Stat k="Source of truth" v={<span style={{ fontSize: 15 }}>Soroban</span>} n="The database never declares a settlement confirmed" /><Stat k="Verification" v={<span style={{ fontSize: 15 }}>Independent</span>} n="Open a proof page to re-check in your browser" /></div>
    <Panel title="Confirmed settlements"><DataTable caption="Confirmed settlements" rows={p} cols={cols} rowKey={(x) => x.id} searchLabel="Search by id or hash" empty={<Empty title="No confirmed settlements yet" body="Settled batches appear here once the chain receipt is verified." />} /></Panel>
  </>);
}
