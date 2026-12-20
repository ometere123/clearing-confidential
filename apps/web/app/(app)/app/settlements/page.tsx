"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useSession } from "@/components/Session";
import { StatusChip } from "@/components/StatusChip";
import { DataTable, Empty, PageHeader, Panel, type Col } from "@/components/app/ui";
import { EXPLORER, shortHash } from "@/lib/format";

export default function Settlements() {
  const s = useSession(); const org = s.activeOrg!;
  const [p, setP] = useState<any[] | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api("GET", `/v1/orgs/${org.id}/proposals`).then((r) => setP(r.proposals), (e) => setErr(e.message)); }, [org.id]);
  const cols: Col<any>[] = [
    { key: "id", label: "Proposal", render: (x) => <Link className="mono" href={`/app/settlements/${x.id}`}>{shortHash(x.id)}</Link>, text: (x) => x.id },
    { key: "st", label: "Status", render: (x) => <StatusChip s={x.status} />, text: (x) => x.status },
    { key: "when", label: "Created", sort: (a, b) => a.created_at - b.created_at, render: (x) => new Date(x.created_at * 1000).toLocaleString(), text: (x) => new Date(x.created_at * 1000).toLocaleString() },
    { key: "b", label: "Batch", render: (x) => (x.batch_id ? <span className="mono">{shortHash(x.batch_id)}</span> : "n/a"), text: (x) => x.batch_id ?? "" },
    { key: "tx", label: "Transaction", render: (x) => (x.tx_hash ? <a className="mono" href={`${EXPLORER}/tx/${x.tx_hash}`} target="_blank" rel="noreferrer">{shortHash(x.tx_hash)}</a> : "n/a"), text: (x) => x.tx_hash ?? "" },
    { key: "o", label: "", render: (x) => <Link className="btn sm" href={`/app/settlements/${x.id}`}>Open</Link> },
  ];
  const statuses = [...new Set((p ?? []).map((x) => x.status))].map((v) => ({ value: v, label: v }));
  return (<>
    <PageHeader title="Settlements" sub="Proposals built by the Engine. Only a transaction confirmed against the on-chain receipt counts as settled." actions={<Link className="btn btn-primary" href="/app/engine">New settlement</Link>} />
    <Panel title="All proposals"><DataTable caption="Settlement proposals" rows={p} error={err} cols={cols} rowKey={(x) => x.id} searchLabel="Search proposals" defaultSort={{ key: "when", dir: -1 }}
      filters={[{ label: "Status", options: statuses, pred: (x, v) => x.status === v }]}
      empty={<Empty title="No settlements yet" body="Start in the Engine: choose accepted obligations and Clearing will build, verify and present a plan." action={<Link className="btn btn-primary" href="/app/engine">Open the Engine</Link>} />} /></Panel>
  </>);
}
