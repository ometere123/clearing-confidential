"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "../Session";
import { Wordmark } from "../Wordmark";
import { api } from "@/lib/api";
import { shortAddr } from "@/lib/format";
import { Icon, ICONS, useAsset } from "./ui";
import { ModeSwitch } from "../ModeSwitch";

export const ROLE_LABEL: Record<string, string> = { owner: "Owner", treasury_approver: "Treasury approver", accountant: "Accountant", reviewer: "Reviewer" };
const NAV: { group: string; items: [string, string, string][] }[] = [
  { group: "Workspace", items: [["/app", "Overview", "overview"], ["/app/confidential", "Confidential mode", "proof"], ["/app/obligations", "Obligations", "obligations"], ["/app/liquidity", "Liquidity", "liquidity"]] },
  { group: "Clearing", items: [["/app/engine", "Engine", "engine"], ["/app/settlements", "Settlements", "settlements"], ["/app/inbox", "Approvals", "inbox"], ["/app/reconciliation", "Reconciliation", "proof"]] },
  { group: "Organisation", items: [["/app/networks", "Networks", "networks"], ["/app/team", "Team & authority", "team"], ["/app/wallet", "Wallet & funding", "liquidity"]] },
];
const titleOf = (p: string) => { for (const g of NAV) for (const [h, l] of g.items) if (h === "/app" ? p === "/app" : p.startsWith(h)) return [g.group, l] as const; return ["Workspace", "App"] as const; };

export function Shell({ children }: { children: ReactNode }) {
  const s = useSession(); const p = usePathname() ?? ""; const asset = useAsset();
  const [collapsed, setCollapsed] = useState(false); const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<{ inbox: number; invites: number }>({ inbox: 0, invites: 0 });
  useEffect(() => { try { setCollapsed(localStorage.getItem("clearing.sidebar") === "1"); } catch {} }, []);
  useEffect(() => { setOpen(false); }, [p]);
  useEffect(() => { let live = true; const load = async () => { try { const [i, v, j, e] = await Promise.all([api("GET", "/v1/me/inbox"), api("GET", "/v1/me/invitations"), api("GET", "/v1/me/joint-actions"), api("GET", "/v1/me/entity-requests")]); if (live) setCounts({ inbox: i.inbox.length + j.actions.filter((a: any) => a.my_request).length, invites: v.invitations.length + e.requests.length }); } catch {} }; void load(); const t = setInterval(load, 30000); return () => { live = false; clearInterval(t); }; }, [s.address, p]);
  const toggle = () => { const n = !collapsed; setCollapsed(n); try { localStorage.setItem("clearing.sidebar", n ? "1" : "0"); } catch {} };
  const [grp, label] = titleOf(p);
  return (
    <div className={`ws-shell${collapsed ? " collapsed" : ""}${open ? " open" : ""}`}>
      <aside className="ws-side" id="ws-side" aria-label="Workspace">
        <div className="ws-brand"><Link href="/app" aria-label="Clearing workspace home"><Wordmark /></Link><button className="ws-iconbtn ws-collapse" onClick={toggle} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed}><Icon d={ICONS.panel!} /></button></div>
        <div className="ws-org" role="group" aria-label="Organisation">
          <span>Organisation</span>
          <select aria-label="Active organisation" value={s.activeOrg?.id ?? ""} onChange={(e) => s.selectOrg(e.target.value)}>{s.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
          <span>{s.activeOrg ? ROLE_LABEL[s.activeOrg.role] ?? s.activeOrg.role : ""}</span>
        </div>
        <nav className="ws-nav" aria-label="Application">
          {NAV.map((g) => (<div key={g.group} style={{ display: "contents" }}><h4>{g.group}</h4>{g.items.map(([h, l, ic]) => {
            const cur = h === "/app" ? p === "/app" : p.startsWith(h); const n = h === "/app/inbox" ? counts.inbox : h === "/app/team" ? counts.invites : 0;
            return <Link key={h} href={h} aria-current={cur ? "page" : undefined} title={l}><Icon d={ICONS[ic]!} /><span className="ws-label">{l}</span>{n > 0 && <span className="ws-badge" aria-label={`${n} pending`}>{n}</span>}</Link>; })}</div>))}
        </nav>
        <div className="ws-side-foot">
          <nav className="ws-nav" aria-label="Help"><Link href="/docs"><Icon d={ICONS.help!} /><span className="ws-label">Documentation</span></Link></nav>
          <div className="ws-testnet" title="Stellar Testnet: no real funds"><i /><span>Stellar Testnet · {s.config?.settlement_asset ? asset.sandbox ? `${asset.code} sandbox` : asset.code : "no asset configured"}</span></div>
          {s.address && <div className="ws-wallet row" style={{ justifyContent: "space-between" }}><span className="mono" title={s.address}>{shortAddr(s.address)}</span><button className="btn sm" onClick={() => void s.signOut()}>Sign out</button></div>}
        </div>
      </aside>
      <button className="ws-scrim" aria-label="Close navigation" onClick={() => setOpen(false)} />
      <div className="ws-main">
        <header className="ws-top">
          <button className="ws-iconbtn ws-menu" onClick={() => setOpen(!open)} aria-label="Open navigation" aria-expanded={open} aria-controls="ws-side"><Icon d={ICONS.menu!} /></button>
          <span className="crumb"><small>{grp}</small>{label}</span><ModeSwitch /><span className="sp" />
          {asset.sandbox && s.config?.settlement_asset && <span className="chip warn" title="A disposable Testnet asset">Sandbox asset</span>}
          <span className="chip info hide-s" title="All activity is on Stellar Testnet">Testnet</span>
        </header>
        <main id="main" className="ws-content">{children}</main>
      </div>
    </div>
  );
}
