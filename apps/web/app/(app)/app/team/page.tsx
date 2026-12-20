"use client";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/components/Session";
import { ROLE_HELP, ROLE_LABEL } from "@/components/AppGate";
import { api } from "@/lib/api";
import { shortAddr } from "@/lib/format";
import { DataTable, Empty, Notice, PageHeader, Panel, Pill, type Col } from "@/components/app/ui";

const ROLES = ["owner", "treasury_approver", "accountant", "reviewer"] as const;
const G = /^G[A-Z2-7]{55}$/;

export default function Team() {
  const s = useSession(); const org = s.activeOrg!; const isOwner = org.role === "owner";
  const [members, setMembers] = useState<any[] | null>(null); const [invites, setInvites] = useState<any[]>([]); const [ents, setEnts] = useState<any[] | null>(null); const [reqs, setReqs] = useState<any[]>([]);
  const [addr, setAddr] = useState(""); const [role, setRole] = useState<string>("accountant"); const [ea, setEa] = useState(""); const [el, setEl] = useState(""); const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    try {
      setMembers((await api("GET", `/v1/orgs/${org.id}/members`)).members); setEnts((await api("GET", `/v1/orgs/${org.id}/entities`)).entities);
      if (isOwner) setInvites((await api("GET", `/v1/orgs/${org.id}/invitations`)).invitations);
      setReqs((await api("GET", "/v1/me/entity-requests")).requests);
    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  }, [org.id, isOwner]);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<unknown>, done: string) => { setMsg(null); try { await f(); setMsg({ ok: true, text: done }); await load(); } catch (e: any) { setMsg({ ok: false, text: e.message }); } };

  const mcols: Col<any>[] = [
    { key: "a", label: "Wallet", render: (m) => <><span className="mono" title={m.address}>{shortAddr(m.address)}</span>{m.address === s.address && <span className="muted"> (you)</span>}</>, text: (m) => m.address },
    { key: "r", label: "Workspace role", render: (m) => isOwner ? <select aria-label={`Role of ${m.address}`} value={m.role} onChange={(e) => void run(() => api("POST", `/v1/orgs/${org.id}/members`, { address: m.address, role: e.target.value }), "Role updated.")} style={{ width: "auto" }}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select> : ROLE_LABEL[m.role] ?? m.role, text: (m) => m.role },
    ...(isOwner ? [{ key: "x", label: "", render: (m: any) => <button className="btn sm btn-danger" onClick={() => void run(() => api("DELETE", `/v1/orgs/${org.id}/members/${m.address}`), "Member removed.")}>Remove</button> } as Col<any>] : []),
  ];
  const ecols: Col<any>[] = [
    { key: "l", label: "Entity", render: (e) => <>{e.label}<span className="sub mono">{shortAddr(e.address)}</span></>, text: (e) => `${e.label} ${e.address}` },
    { key: "s", label: "Status", render: (e) => <Pill tone={e.status === "active" ? "ok" : e.status === "pending" ? "warn" : ""}>{e.status === "pending" ? "Awaiting wallet consent" : e.status}</Pill>, text: (e) => e.status },
    ...(isOwner ? [{ key: "x", label: "", render: (e: any) => e.status !== "revoked" ? <button className="btn sm btn-danger" onClick={() => void run(() => api("DELETE", `/v1/orgs/${org.id}/entities/${e.address}`), "Entity revoked.")}>Revoke</button> : null } as Col<any>] : []),
  ];
  return (<>
    <PageHeader title="Team & authority" sub={<>{org.name}. You are signed in as <b>{ROLE_LABEL[org.role] ?? org.role}</b>. Workspace roles limit what this app lets a wallet do; they never grant authority over funds.</>} />
    <Notice n={msg} />
    {reqs.length > 0 && <div className="banner" role="status"><b>Financial entity requests for your wallet</b><ul style={{ listStyle: "none", padding: 0 }}>{reqs.map((r) => <li key={r.org_id} className="row" style={{ marginTop: 6 }}><span><b>{r.org_name}</b> asks to treat your address as its entity “{r.label}”.</span>
      <button className="btn btn-primary sm" onClick={() => void run(() => api("POST", `/v1/orgs/${r.org_id}/entities/me/accept`, {}), "You are now an active entity of that organisation.")}>Consent</button><button className="btn sm" onClick={() => void run(() => api("POST", `/v1/orgs/${r.org_id}/entities/me/decline`, {}), "Declined.")}>Decline</button></li>)}</ul></div>}
    <Panel title="Workspace members" sub="Who may operate this workspace and with what permission.">
      <DataTable caption="Workspace members" rows={members} cols={mcols} rowKey={(m) => m.address} empty={<Empty title="No members" />} />
      <dl className="kv" style={{ padding: 16, borderTop: "1px solid var(--ws-line)" }}>{ROLES.map((r) => <><dt key={r + "t"}>{ROLE_LABEL[r]}</dt><dd key={r + "d"}>{ROLE_HELP[r]}</dd></>)}</dl>
    </Panel>
    <Panel title="Financial entities" sub="The Stellar addresses this organisation speaks for on-chain. Separate from members: a member operates the workspace, an entity is a party to obligations. An entity becomes active only when its own wallet consents.">
      <DataTable caption="Financial entities" rows={ents} cols={ecols} rowKey={(e) => e.address} empty={<Empty title="No financial entities declared" body="Until you declare entities, network discovery uses the wallets of your workspace members. Declare the address(es) that hold your obligations to make that explicit." />} />
      {isOwner && <form className="ws-form two" style={{ padding: 16, borderTop: "1px solid var(--ws-line)", alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", `/v1/orgs/${org.id}/entities`, { address: ea.trim(), label: el.trim() }); setEa(""); setEl(""); }, "Entity requested. The wallet must consent from its own session."); }}>
        <label className="field">Stellar address<input value={ea} onChange={(e) => setEa(e.target.value)} aria-invalid={!!ea && !G.test(ea.trim())} placeholder="G…" required /></label>
        <label className="field">Label<input value={el} onChange={(e) => setEl(e.target.value)} maxLength={120} placeholder="Treasury account" required /></label>
        <div><button className="btn btn-primary" type="submit" disabled={!G.test(ea.trim()) || !el.trim()}>Request entity</button></div></form>}
    </Panel>
    {isOwner && <Panel title="Invite a wallet to the workspace" sub="The person joins only after signing in with that wallet and accepting. Nothing changes before that.">
      <form className="ws-form two" style={{ padding: 16, alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("POST", `/v1/orgs/${org.id}/invitations`, { address: addr.trim(), role }); setAddr(""); }, "Invitation sent."); }}>
        <label className="field">Stellar address<input value={addr} onChange={(e) => setAddr(e.target.value)} aria-invalid={!!addr && !G.test(addr.trim())} placeholder="G…" required /></label>
        <label className="field">Role<select value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
        <div><button className="btn btn-primary" type="submit" disabled={!G.test(addr.trim())}>Send invitation</button></div></form>
      {invites.length > 0 && <div className="ws-tablewrap" style={{ borderTop: "1px solid var(--ws-line)" }}><table><thead><tr><th>Invitee</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>{invites.map((i) => <tr key={i.id}><td className="mono">{shortAddr(i.address)}</td><td>{ROLE_LABEL[i.role] ?? i.role}</td><td><Pill tone={i.status === "pending" ? "warn" : i.status === "accepted" ? "ok" : ""}>{i.status}</Pill></td><td>{i.status === "pending" && <button className="btn sm" onClick={() => void run(() => api("DELETE", `/v1/orgs/${org.id}/invitations/${i.id}`), "Invitation revoked.")}>Revoke</button>}</td></tr>)}</tbody></table></div>}
    </Panel>}
    <Panel title="Create another organisation">
      <form className="ws-form two" style={{ padding: 16, alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api("POST", "/v1/orgs", { name }); setName(""); await s.refresh(); s.selectOrg(r.id); }, "Organisation created and selected."); }}>
        <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></label><div><button className="btn btn-primary" type="submit" disabled={!name.trim()}>Create</button></div></form>
    </Panel>
  </>);
}
