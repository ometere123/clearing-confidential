"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useSession } from "@/components/Session";
import { DataTable, Empty, Notice, PageHeader, Panel, Pill, type Col } from "@/components/app/ui";
import { shortAddr, shortHash } from "@/lib/format";
import { JOINT_LABEL, myJointActions, signJoint, type JointKind } from "@/lib/joint";

export default function Inbox() {
  const me = useSession().address!;
  const [rows, setRows] = useState<any[] | null>(null); const [joint, setJoint] = useState<any[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => { api("GET", "/v1/me/inbox").then((r) => setRows(r.inbox), (e) => setErr(e.message)); myJointActions().then(setJoint, () => setJoint([])); }, []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  const sign = async (a: any) => { setBusy(a.id); setNote(null); try { const r = await signJoint(a, me); setNote({ ok: true, text: r.status === "COLLECTING" ? "Your authorisation was recorded. The counterparty must now sign theirs." : `Both parties authorised. Submitted as transaction ${shortHash(r.tx_hash ?? "")}.` }); load(); } catch (e: any) { setNote({ ok: false, text: e.message }); } finally { setBusy(null); } };
  const scols: Col<any>[] = [
    { key: "p", label: "Settlement", render: (r) => <span className="mono">{shortHash(r.proposal_id)}</span>, text: (r) => r.proposal_id },
    { key: "o", label: "Coordinator", render: (r) => r.org_name, text: (r) => r.org_name },
    { key: "s", label: "Source", render: (r) => <Pill>{r.network_id ? "Shared room" : "Your organisation"}</Pill>, text: (r) => (r.network_id ? "room" : "organisation") },
    { key: "n", label: "Participants", num: true, render: (r) => r.participants },
    { key: "e", label: "Expires (ledger)", num: true, render: (r) => r.expires_ledger },
    { key: "a", label: "", render: (r) => <Link className="btn btn-primary sm" href={r.network_id ? `/app/settlements/${r.proposal_id}?room=${r.network_id}&org=${r.org_id}` : `/app/settlements/${r.proposal_id}`}>Review &amp; approve</Link> },
  ];
  const jcols: Col<any>[] = [
    { key: "k", label: "Action", render: (a) => JOINT_LABEL[a.kind as JointKind], text: (a) => a.kind },
    { key: "o", label: "Obligation", render: (a) => <span className="mono">{shortHash(a.obligation_id)}</span>, text: (a) => a.obligation_id },
    { key: "cp", label: "Counterparty", render: (a) => <span className="mono">{shortAddr(a.debtor === me ? a.creditor : a.debtor)}</span>, text: (a) => a.debtor + a.creditor },
    { key: "st", label: "Status", render: (a) => <Pill tone={a.status === "CONFIRMED" ? "ok" : a.status === "FAILED" || a.status === "EXPIRED" ? "err" : "warn"}>{a.status === "COLLECTING" ? (a.signed.includes(me) ? "Waiting for counterparty" : "Needs your signature") : a.status.toLowerCase()}</Pill>, text: (a) => a.status },
    { key: "a", label: "", render: (a) => a.my_request ? <button className="btn btn-primary sm" disabled={!!busy} onClick={() => void sign(a)}>{busy === a.id ? "Waiting for wallet…" : "Review & sign"}</button> : null },
  ];
  const openJoint = (joint ?? []).filter((a) => a.my_request).length;
  return (<>
    <PageHeader title="Approvals" sub="Everything waiting for your wallet. Opening a settlement runs an independent verification in this browser before anything reaches your wallet." />
    <Notice n={err} /><Notice n={note} />
    <Panel title="Settlements awaiting your approval" sub="From your own organisations and from networks you belong to.">
      <DataTable caption="Settlements awaiting approval" rows={rows} cols={scols} rowKey={(r) => r.proposal_id} empty={<Empty title="Nothing is waiting for your approval" body="When a settlement includes your address you will see it here, and in the sidebar." />} />
    </Panel>
    <Panel title="Mutual obligation actions" sub={`Cancellations by agreement and dispute resolutions need both parties' authorisation. ${openJoint ? `${openJoint} need your signature.` : ""}`}>
      <DataTable caption="Mutual obligation actions" rows={joint} cols={jcols} rowKey={(a) => a.id} empty={<Empty title="No mutual actions in progress" body="Start one from an obligation's detail view." />} />
    </Panel>
  </>);
}
