"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useSession } from "@/components/Session";
import { Amount, DataTable, Empty, Notice, PageHeader, Panel, Pill, Stat, useAsset, type Col } from "@/components/app/ui";
import { shortAddr, shortHash } from "@/lib/format";

/** Engine: choose scope and obligations → the API builds a snapshot from LIVE chain state, solves it, and the independent checker verifies it. Nothing is signed here. */
export default function Engine() {
  const s = useSession(); const org = s.activeOrg!; const router = useRouter(); const { code } = useAsset(); const me = s.address!;
  const [nets, setNets] = useState<any[]>([]); const [scope, setScope] = useState("mine"); const [rows, setRows] = useState<any[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set()); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [excluded, setExcluded] = useState<any[] | null>(null);
  useEffect(() => { api("GET", `/v1/orgs/${org.id}/networks`).then((r) => setNets(r.networks.filter((n: any) => n.status === "active")), () => {}); }, [org.id]);
  useEffect(() => {
    setRows(null); setSel(new Set()); setErr(null);
    const p = scope === "mine" ? api("GET", `/v1/obligations?party=${me}`) : api("GET", `/v1/networks/${scope}/obligations`);
    p.then((r) => setRows(r.obligations.filter((o: any) => o.state === "Accepted" && o.remaining !== "0")), (e) => setErr(e.message));
  }, [scope, me]);
  const toggle = (id: string) => setSel((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const total = useMemo(() => (rows ?? []).filter((o) => sel.has(o.id)).reduce((a, o) => a + BigInt(o.remaining), 0n), [rows, sel]);
  async function run() {
    setBusy(true); setErr(null); setExcluded(null);
    try {
      const snap = await api("POST", `/v1/orgs/${org.id}/snapshots`, { obligation_ids: [...sel] });
      if (snap.excluded?.length) setExcluded(snap.excluded);
      const prop = await api("POST", `/v1/orgs/${org.id}/proposals`, { snapshot_id: snap.id });
      router.push(`/app/settlements/${prop.id}`);
    } catch (e: any) { setErr(`${e.code ?? ""} ${e.message}`.trim()); if (e.details?.excluded) setExcluded(e.details.excluded); }
    finally { setBusy(false); }
  }
  const cols: Col<any>[] = [
    { key: "sel", label: "", render: (o) => <input type="checkbox" aria-label={`Include obligation ${shortHash(o.id)}`} checked={sel.has(o.id)} onChange={() => toggle(o.id)} /> },
    { key: "id", label: "Obligation", render: (o) => <span className="mono">{shortHash(o.id)}</span>, text: (o) => o.id },
    { key: "d", label: "Debtor", render: (o) => <span className="mono" title={o.debtor}>{shortAddr(o.debtor)}{o.debtor === me ? " (you)" : ""}</span>, text: (o) => o.debtor },
    { key: "c", label: "Creditor", render: (o) => <span className="mono" title={o.creditor}>{shortAddr(o.creditor)}{o.creditor === me ? " (you)" : ""}</span>, text: (o) => o.creditor },
    { key: "r", label: "Outstanding", num: true, sort: (a, b) => (BigInt(a.remaining) < BigInt(b.remaining) ? -1 : 1), render: (o) => <Amount v={o.remaining} asset={false} /> },
  ];
  return (<>
    <PageHeader title="Engine" sub={<>Select accepted obligations to clear. Clearing builds a snapshot from live chain state, solves it exactly, and has an independent checker verify the result. Nothing is signed or sent from here.</>}
      actions={<><select aria-label="Scope" value={scope} onChange={(e) => setScope(e.target.value)} style={{ width: "auto" }}><option value="mine">My obligations</option>{nets.map((n) => <option key={n.id} value={n.id}>Network: {n.name}</option>)}</select></>} />
    <Notice n={err} />
    {excluded && <div className="banner warn"><b>Left out of the snapshot:</b><ul>{excluded.map((x: any) => <li key={x.id}>{shortHash(x.id)}: {x.reason}</li>)}</ul></div>}
    <div className="ws-stats">
      <Stat k="Eligible obligations" v={rows ? String(rows.length) : "…"} n={scope === "mine" ? "Accepted, with an outstanding amount" : "Accepted, both parties in the network"} />
      <Stat k="Selected" v={String(sel.size)} n="Included in the next plan" />
      <Stat k="Selected outstanding" v={<Amount v={total} />} n="Gross; the plan discharges what feasibly clears" />
      <Stat k="Next" v={<span style={{ fontSize: 14, fontWeight: 600 }}>Plan → verify → approvals</span>} n="You review exactly what each party authorises" />
    </div>
    <Panel title="Choose obligations" sub="Parties without an active on-chain liquidity policy are excluded when the snapshot is built." actions={<><button className="btn sm" disabled={!rows?.length} onClick={() => setSel(new Set((rows ?? []).map((o) => o.id)))}>Select all</button><button className="btn sm" disabled={!sel.size} onClick={() => setSel(new Set())}>Clear</button></>}>
      <DataTable caption="Eligible obligations" rows={rows} cols={cols} rowKey={(o) => o.id} searchLabel="Search by id or address" pageSize={50}
        empty={<Empty title="Nothing to clear yet" body={scope === "mine" ? "No accepted obligations with an outstanding amount involve your address. Register obligations and have counterparties accept them." : "No accepted obligations between members of this network."} />} />
      <div className="ws-foot"><span>{sel.size ? `${sel.size} selected` : "Select at least one obligation."}</span><button className="btn btn-primary" disabled={!sel.size || busy} onClick={() => void run()}>{busy ? "Solving and verifying…" : `Build plan from ${sel.size} obligation${sel.size === 1 ? "" : "s"}`}</button></div>
    </Panel>
  </>);
}
