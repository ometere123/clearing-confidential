"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useSession } from "@/components/Session";
import { StatusChip } from "@/components/StatusChip";
import { Amount, DataTable, Empty, PageHeader, Panel, Stat, useAsset, type Col } from "@/components/app/ui";
import { readTokenBalance } from "@/lib/tx";
import { shortHash } from "@/lib/format";

/** Overview: every figure is derived from indexed obligation state, the live token balance or stored proposals. Nothing is estimated. */
export default function Overview() {
  const s = useSession(); const org = s.activeOrg!; const { code } = useAsset(); const me = s.address!;
  const [obs, setObs] = useState<any[] | null>(null); const [props, setProps] = useState<any[] | null>(null); const [inbox, setInbox] = useState<any[] | null>(null);
  const [bal, setBal] = useState<bigint | null | undefined>(undefined); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api("GET", `/v1/obligations?party=${me}`).then((r) => setObs(r.obligations), (e) => setErr(e.message));
    api("GET", `/v1/orgs/${org.id}/proposals`).then((r) => setProps(r.proposals), (e) => setErr(e.message));
    api("GET", "/v1/me/inbox").then((r) => setInbox(r.inbox), () => setInbox([]));
    void readTokenBalance(me).then(setBal);
  }, [org.id, me]);
  const f = useMemo(() => {
    if (!obs) return null; let rec = 0n, pay = 0n, recN = 0, payN = 0, needAccept = 0, disputed = 0, proposedOut = 0;
    for (const o of obs) {
      const live = o.state === "Accepted"; const mineC = o.creditor === me, mineD = o.debtor === me;
      if (live && mineC) { rec += BigInt(o.remaining); recN++; } if (live && mineD) { pay += BigInt(o.remaining); payN++; }
      if (o.state === "Proposed" && mineD) needAccept++; if (o.state === "Proposed" && mineC) proposedOut++; if (o.state === "Disputed") disputed++;
    }
    return { rec, pay, recN, payN, needAccept, disputed, proposedOut };
  }, [obs, me]);
  const todo: { text: string; href: string }[] = [];
  if (f?.needAccept) todo.push({ text: `${f.needAccept} obligation${f.needAccept > 1 ? "s" : ""} awaiting your acceptance as debtor`, href: "/app/obligations?state=Proposed" });
  if (f?.disputed) todo.push({ text: `${f.disputed} disputed obligation${f.disputed > 1 ? "s" : ""} need resolution by both parties`, href: "/app/obligations?state=Disputed" });
  if (inbox?.length) todo.push({ text: `${inbox.length} settlement${inbox.length > 1 ? "s" : ""} waiting for your wallet approval`, href: "/app/inbox" });
  const cols: Col<any>[] = [
    { key: "id", label: "Proposal", render: (p) => <Link href={`/app/settlements/${p.id}`} className="mono">{shortHash(p.id)}</Link>, text: (p) => p.id },
    { key: "st", label: "Status", render: (p) => <StatusChip s={p.status} />, text: (p) => p.status },
    { key: "when", label: "Created", sort: (a, b) => a.created_at - b.created_at, render: (p) => new Date(p.created_at * 1000).toLocaleString(), text: (p) => new Date(p.created_at * 1000).toLocaleString() },
  ];
  return (<>
    <PageHeader title={org.name} sub={<>Positions in {code} on Stellar Testnet. Receivables are never counted as spendable cash.</>} actions={<><Link className="btn" href="/app/obligations">Register obligation</Link><Link className="btn btn-primary" href="/app/engine">New settlement</Link></>} />
    {err && <div className="banner err" role="alert">{err}</div>}
    <div className="ws-stats">
      <Stat k="Available liquidity" v={bal === undefined ? "…" : bal === null ? "unavailable" : <Amount v={bal} />} n="Live balance of your wallet on-chain" />
      <Stat k="Receivable outstanding" v={f ? <Amount v={f.rec} /> : "…"} n={f ? `${f.recN} accepted obligation${f.recN === 1 ? "" : "s"} owed to you` : undefined} />
      <Stat k="Payable outstanding" v={f ? <Amount v={f.pay} /> : "…"} n={f ? `${f.payN} accepted obligation${f.payN === 1 ? "" : "s"} you owe` : undefined} />
      <Stat k="Needs your action" v={f ? String(todo.length) : "…"} n={todo.length ? "See the list below" : "Nothing is waiting"} tone={todo.length ? "warn" : "ok"} />
    </div>
    <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,420px),1fr))" }}>
      <Panel title="Action required" sub="Derived from your obligations and approval inbox.">
        {!f || !inbox ? <div className="ws-skel"><i /><i /></div> : todo.length === 0 ? <Empty title="You are up to date" body="No obligations await acceptance or resolution and no settlements need your signature." /> :
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{todo.map((t) => <li key={t.href} style={{ padding: "12px 16px", borderBottom: "1px solid var(--ws-line)", display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}><span>{t.text}</span><Link className="btn sm" href={t.href}>Open</Link></li>)}</ul>}
      </Panel>
      <Panel title="Environment" sub="What this workspace is bound to.">
        <dl className="kv body"><dt>Network</dt><dd>Stellar Testnet</dd><dt>Settlement asset</dt><dd>{code}{s.config?.settlement_asset?.class === "sandbox" ? " (sandbox test asset)" : " · configured Testnet asset"}</dd><dt>Clearing contract</dt><dd className="mono">{s.config?.contract_id}</dd><dt>Your address</dt><dd className="mono">{me}</dd><dt>Your role</dt><dd>{org.role.replace("_", " ")}</dd></dl>
      </Panel>
    </div>
    <Panel title="Recent settlement proposals" actions={<Link className="btn sm" href="/app/settlements">All settlements</Link>}>
      <DataTable caption="Recent settlement proposals" rows={props ? [...props].sort((a, b) => b.created_at - a.created_at).slice(0, 6) : null} cols={cols} rowKey={(p) => p.id} empty={<Empty title="No settlements yet" body="Select accepted obligations in the Engine to build and verify a settlement plan." action={<Link className="btn btn-primary sm" href="/app/engine">Open the Engine</Link>} />} />
    </Panel>
  </>);
}
