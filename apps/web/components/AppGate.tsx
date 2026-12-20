"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "./Session";
import { Wordmark } from "./Wordmark";
import { Shell, ROLE_LABEL } from "./app/Shell";
import { ModeSwitch } from "./ModeSwitch";
import { Notice } from "./app/ui";
import { api } from "@/lib/api";

export function useOrg() { const s = useSession(); return s.activeOrg; }
export { ROLE_LABEL };
export const ROLE_HELP: Record<string, string> = {
  owner: "Manages members and invitations; can do everything below.",
  treasury_approver: "Approves on behalf of the organisation's addresses and releases settlements.",
  accountant: "Registers obligations, builds snapshots and proposals; cannot release a settlement.",
  reviewer: "Read-only, plus signing their own approval.",
};

/** Pending invitations addressed to the signed-in wallet. Accepting changes membership only after this wallet's own session says so. */
export function Invitations({ onChange }: { onChange: () => void }) {
  const [list, setList] = useState<any[]>([]); const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => { try { setList((await api("GET", "/v1/me/invitations")).invitations); } catch {} }, []);
  useEffect(() => { void load(); }, [load]);
  if (!list.length) return null;
  const act = async (id: string, verb: "accept" | "decline") => { setErr(null); try { await api("POST", `/v1/invitations/${id}/${verb}`, {}); await load(); onChange(); } catch (e: any) { setErr(e.message); } };
  return (
    <section className="banner" aria-label="Invitations">
      <b>You have {list.length} pending invitation{list.length > 1 ? "s" : ""}</b>
      <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "grid", gap: 8 }}>
        {list.map((i) => (
          <li key={i.id} className="row">
            <span>Join <b>{i.org_name}</b> as <b>{ROLE_LABEL[i.role] ?? i.role}</b></span>
            <button className="btn btn-primary sm" onClick={() => void act(i.id, "accept")}>Accept</button>
            <button className="btn sm" onClick={() => void act(i.id, "decline")}>Decline</button>
          </li>
        ))}
      </ul>
      {err && <div style={{ marginTop: 8 }}><Notice n={err} /></div>}
    </section>
  );
}

function Auth({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className="ws-auth"><main id="main" className="box" style={wide ? { width: "min(640px,100%)" } : undefined}><div className="ws-auth-brand"><Link href="/" aria-label="Clearing website" style={{ color: "inherit", textDecoration: "none", fontWeight: 650, fontSize: 20 }}><Wordmark /></Link><ModeSwitch /></div>{children}</main></div>;
}

export function AppGate({ children }: { children: ReactNode }) {
  const s = useSession();
  const path = usePathname() ?? "";
  const [name, setName] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  if (path.startsWith("/app/confidential")) return <Shell>{children}</Shell>;
  if (s.apiUp === null) return <Auth><h1>Connecting…</h1><div className="ws-skel" aria-busy="true"><i style={{ width: "70%" }} /><i style={{ width: "50%" }} /></div></Auth>;
  if (s.apiUp === false) return <Auth><h1>Independent API unavailable</h1><div className="banner warn" role="alert">The workspace needs a separately configured Clearing Confidential API for wallet sign-in and organisation data. No request is sent to the original Clearing service. The <Link href="/demo">no-wallet demo</Link>, <Link href="/lab">math lab</Link>, and <Link href="/app/confidential">Confidential mode</Link> remain available.</div><button className="btn btn-primary" onClick={() => void s.refresh()}>Retry local API</button></Auth>;
  if (!s.address) return (
    <Auth wide>
      <div><h1>Sign in to your workspace</h1><p className="label" style={{ marginTop: 4 }}>Clearing signs you in with a Stellar wallet. No password and no account on our side that can move money.</p></div>
      <ol className="ws-steps">
        <li><span><b>Install a Stellar wallet</b> such as Varial (formerly Freighter) and switch it to <b>Testnet</b>. Clearing is Testnet-only: no real funds are involved.</span></li>
        <li><span><b>Connect and sign a message.</b> This proves you control the address. It authorises no transaction and moves no funds.</span></li>
        <li><span><b>Fund the wallet</b> with Testnet XLM and the configured Testnet settlement asset from <Link href="/app/wallet">Wallet &amp; funding</Link> after signing in.</span></li>
      </ol>
      <div className="row"><button className="btn btn-primary" disabled={s.busy} onClick={() => void s.signIn()}>{s.busy ? "Waiting for wallet…" : "Connect wallet"}</button><Link className="btn" href="/demo">Try the no-wallet demo</Link></div>
      <Notice n={s.error} />
      <p className="label">Wallet support: Varial (formerly Freighter) is the supported wallet. Other wallets are evaluated in the <Link href="/docs/wallets">compatibility matrix</Link>; a wallet is listed as supported only after it has signed Clearing's transactions and authorisation entries.</p>
    </Auth>);
  if (!s.orgs.length) return (
    <Auth wide>
      <div><h1>Set up your organisation</h1><p className="label" style={{ marginTop: 4 }}>An organisation is the business entity that owns obligations. Your wallet address becomes its first authorised address; you can add team members and addresses later.</p></div>
      <Invitations onChange={() => void s.refresh()} />
      <form className="ws-form" onSubmit={async (e) => { e.preventDefault(); setErr(null); setBusy(true); try { await api("POST", "/v1/orgs", { name }); await s.refresh(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } }}>
        <label className="field">Organisation name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required autoComplete="organization" /><span className="hint">For example “Northwind Logistics Ltd”. Shown to counterparties and network members.</span></label>
        <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create organisation"}</button>
        <Notice n={err} />
      </form>
      <div className="row"><button className="btn sm" onClick={() => void s.signOut()}>Sign out</button></div>
    </Auth>);
  return <Shell><Invitations onChange={() => void s.refresh()} />{children}</Shell>;
}
