"use client";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/components/Session";
import { api } from "@/lib/api";
import { shortAddr, shortHash } from "@/lib/format";
import { Amount, DataTable, Dialog, Empty, Notice, PageHeader, Panel, Pill, type Col } from "@/components/app/ui";

export default function Networks() {
  const s = useSession(); const org = s.activeOrg!; const isOwner = org.role === "owner";
  const [nets, setNets] = useState<any[] | null>(null); const [name, setName] = useState(""); const [invite, setInvite] = useState<Record<string, string>>({});
  const [disc, setDisc] = useState<Record<string, any[]>>({}); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const [dlg, setDlg] = useState<null | "new" | { leave: any }>(null);
  const load = useCallback(async () => { try { setNets((await api("GET", `/v1/orgs/${org.id}/networks`)).networks); } catch (e: any) { setMsg({ ok: false, text: e.message }); setNets([]); } }, [org.id]);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, ok: string) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); await load(); } catch (e: any) { setMsg({ ok: false, text: e.message }); } };
  const dcols: Col<any>[] = [
    { key: "id", label: "Obligation", render: (o) => <span className="mono">{shortHash(o.id)}</span>, text: (o) => o.id },
    { key: "d", label: "Debtor", render: (o) => <span className="mono">{shortAddr(o.debtor)}</span>, text: (o) => o.debtor },
    { key: "c", label: "Creditor", render: (o) => <span className="mono">{shortAddr(o.creditor)}</span>, text: (o) => o.creditor },
    { key: "r", label: "Outstanding", num: true, sort: (a, b) => (BigInt(a.remaining) < BigInt(b.remaining) ? -1 : 1), render: (o) => <Amount v={o.remaining} asset={false} /> },
  ];
  return (<>
    <PageHeader title="Networks" sub="A network is a group of organisations that agree to clear against each other. Members can discover obligations between participants and share settlement proposals. A network never holds funds and cannot sign for anyone. Membership needs each organisation's consent, and can end at any time."
      actions={isOwner ? <button className="btn btn-primary" onClick={() => setDlg("new")}>Create network</button> : undefined} />
    <Notice n={msg} />
    {nets === null ? <div className="ws-panel"><div className="ws-skel"><i /><i /><i /></div></div> : nets.length === 0 ? <div className="ws-panel"><Empty title={`${org.name} is not in a network yet`} body={isOwner ? "Create a network and invite organisations by id, or ask a network owner to invite your organisation." : "Ask an owner of your organisation to create or join a network."} action={isOwner ? <button className="btn btn-primary" onClick={() => setDlg("new")}>Create network</button> : undefined} /></div> : null}
    {nets?.map((n) => (
      <Panel key={n.id} title={n.name} sub={<>Organisations: {n.orgs.map((o: any) => `${o.name} (${o.status})`).join(", ")}</>} actions={<><Pill tone={n.status === "active" ? "ok" : "warn"}>{n.status === "invited" ? "Invitation pending" : "Active"}</Pill>
        {isOwner && n.status === "invited" && <><button className="btn btn-primary sm" onClick={() => void run(() => api("POST", `/v1/orgs/${org.id}/networks/${n.id}/join`, {}), "Joined the network.")}>Accept</button><button className="btn sm" onClick={() => void run(() => api("POST", `/v1/orgs/${org.id}/networks/${n.id}/leave`, {}), "Invitation declined.")}>Decline</button></>}
        {isOwner && n.status === "active" && <button className="btn sm btn-danger" onClick={() => setDlg({ leave: n })}>Leave</button>}</>}>
        {n.status === "active" && <div style={{ padding: 16, display: "grid", gap: 12 }}>
          {isOwner && <form className="row" style={{ alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); void run(() => api("POST", `/v1/orgs/${org.id}/networks/${n.id}/invite`, { org_id: invite[n.id] ?? "" }), "Organisation invited. It becomes a member only when its owner accepts."); }}>
            <label className="field" style={{ minWidth: 280, flex: 1, maxWidth: 420 }}>Invite an organisation by id<input value={invite[n.id] ?? ""} onChange={(e) => setInvite({ ...invite, [n.id]: e.target.value })} placeholder="org_…" required /></label><button className="btn" type="submit">Invite</button></form>}
          <div className="row"><button className="btn" onClick={() => void run(async () => { setDisc({ ...disc, [n.id]: (await api("GET", `/v1/networks/${n.id}/obligations`)).obligations }); }, "Network obligations refreshed.")}>Discover obligations across the network</button>
            {isOwner && n.orgs.filter((o: any) => o.id !== org.id && o.status === "active").map((o: any) => <button key={o.id} className="btn sm" title="Only the organisation that created the network can remove a member" onClick={() => void run(() => api("POST", `/v1/orgs/${org.id}/networks/${n.id}/remove`, { org_id: o.id }), `${o.name} removed from the network.`)}>Remove {o.name}</button>)}</div>
        </div>}
        {disc[n.id] && <DataTable caption={`Obligations discoverable in ${n.name}`} rows={disc[n.id]!} cols={dcols} rowKey={(o) => o.id} empty={<Empty title="Nothing to discover yet" body="No open accepted obligations between network participants were found." />} />}
      </Panel>))}
    <Panel title="Your organisation id" sub="Give this to a network owner so they can invite you."><div style={{ padding: 16 }}><code>{org.id}</code></div></Panel>
    <Dialog open={dlg === "new"} onClose={() => setDlg(null)} title="Create a network" footer={<><button className="btn" onClick={() => setDlg(null)}>Cancel</button><button className="btn btn-primary" type="submit" form="net-form" disabled={!name.trim()}>Create</button></>}>
      <form id="net-form" className="ws-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", `/v1/orgs/${org.id}/networks`, { name }); setName(""); setDlg(null); }, "Network created."); }}>
        <label className="field">Network name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></label></form>
    </Dialog>
    <Dialog open={!!dlg && typeof dlg === "object"} onClose={() => setDlg(null)} title="Leave this network?" footer={<><button className="btn" onClick={() => setDlg(null)}>Stay</button><button className="btn btn-danger" onClick={() => { const n = (dlg as any).leave; setDlg(null); void run(() => api("POST", `/v1/orgs/${org.id}/networks/${n.id}/leave`, {}), "You left the network and your shared proposals were withdrawn from its rooms."); }}>Leave network</button></>}>
      <p>Leaving ends discovery between your organisation and the other members, and withdraws any of your proposals shared into its rooms. Obligations and on-chain policies are unaffected.</p></Dialog>
  </>);
}
