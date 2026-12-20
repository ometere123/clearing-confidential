"use client";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/components/Session";
import { addTrustline, buyOnDex, friendbot, loadBalances, quoteDex, type Balances, type DexQuote } from "@/lib/funding";
import { Dialog, Notice, PageHeader, Panel, Pill, Stat, useAsset } from "@/components/app/ui";

export default function WalletPage() {
  const s = useSession(); const me = s.address!; const { code, sandbox } = useAsset(); const issuer: string | null = s.config?.settlement_asset?.issuer ?? null;
  const [b, setB] = useState<Balances | null>(null); const [busy, setBusy] = useState<string | null>(null); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [dex, setDex] = useState(false); const [amt, setAmt] = useState("100"); const [q, setQ] = useState<DexQuote | null | undefined>(undefined);
  const load = useCallback(() => { loadBalances(me, code, issuer).then(setB, (e) => setNote({ ok: false, text: `Could not read balances: ${e.message}` })); }, [me, code, issuer]);
  useEffect(() => { load(); }, [load]);
  const run = async (key: string, fn: () => Promise<string | void>, done: string) => {
    setBusy(key); setNote(null);
    try { const h = await fn(); setNote({ ok: true, text: done + (h ? ` Transaction ${String(h).slice(0, 12)}…` : "") }); setTimeout(load, 1500); }
    catch (e: any) { setNote({ ok: false, text: e?.response?.data?.extras?.result_codes ? `The network rejected it: ${JSON.stringify(e.response.data.extras.result_codes)}` : e.message }); }
    finally { setBusy(null); }
  };
  const steps = [
    { done: !!b?.exists, label: "Testnet XLM for network fees", body: "Create and fund your account with Friendbot. Fees are paid in XLM.", act: <button className="btn btn-primary sm" disabled={!!busy || !!b?.exists} onClick={() => void run("fb", () => friendbot(me), "Account funded with Testnet XLM.")}>{b?.exists ? "Funded" : busy === "fb" ? "Funding…" : "Fund with Friendbot"}</button> },
    { done: !!b?.hasTrustline, label: `${code} trustline`, body: `Your account must opt in to ${code} before it can hold it.`, act: <button className="btn btn-primary sm" disabled={!!busy || !b?.exists || !!b?.hasTrustline || !issuer} onClick={() => void run("tl", () => addTrustline(me, code, issuer!), `${code} trustline added.`)}>{b?.hasTrustline ? "Added" : busy === "tl" ? "Waiting for wallet…" : "Add trustline"}</button> },
    { done: !!b?.asset && Number(b.asset) > 0, label: `${code} balance`, body: sandbox ? `${code} is a disposable sandbox asset; it is not available outside its issuing test flow.` : "Fund the configured Testnet asset through its issuer or an available Testnet market.", act: sandbox ? null : <button className="btn sm" disabled={!b?.hasTrustline} onClick={() => { setDex(true); setQ(undefined); }}>Buy on Testnet DEX…</button> },
  ];
  return (<>
    <PageHeader title="Wallet & funding" sub="Everything here is Stellar Testnet. Your wallet signs every transaction; Clearing never holds your keys." actions={<button className="btn" onClick={load}>Refresh</button>} />
    <Notice n={note} />
    <div className="ws-stats">
      <Stat k="Address" v={<span className="mono" style={{ fontSize: 14 }}>{me.slice(0, 6)}…{me.slice(-6)}</span>} n="Your connected wallet" />
      <Stat k="XLM balance" v={b ? (b.xlm ? Number(b.xlm).toLocaleString(undefined, { maximumFractionDigits: 2 }) : "Not funded") : "…"} n="Network fees" tone={b && !b.exists ? "warn" : undefined} />
      <Stat k={`${code} balance`} v={b ? (b.hasTrustline ? Number(b.asset ?? 0).toLocaleString(undefined, { maximumFractionDigits: 7 }) : "No trustline") : "…"} n={sandbox ? "Sandbox asset" : "Configured Testnet asset"} />
      <Stat k="Asset issuer" v={<span className="mono" style={{ fontSize: 12 }}>{issuer ? `${issuer.slice(0, 6)}…${issuer.slice(-6)}` : "n/a"}</span>} n={issuer ? "Pinned in the deployment manifest" : undefined} />
    </div>
    <Panel title="Get ready to settle" sub="Three one-time steps.">
      <ol className="ws-steps" style={{ padding: 16 }}>{steps.map((st) => <li key={st.label}><div className="row between"><span><b>{st.label}</b> {st.done && <Pill tone="ok">Done</Pill>}<br />{st.body}</span>{st.act}</div></li>)}</ol>
    </Panel>
    <Panel title="Testnet asset funding" sub="Only for a separately configured Standard-mode deployment">
      <div style={{ padding: 16 }}><p>Use the faucet shown by the configured Testnet asset issuer, then add the matching trustline. Testnet assets have no real value. The optional DEX route uses public Testnet order books and is capped by a maximum XLM input that you confirm first. Clearing Confidential has no settlement asset configured for its confidential mode.</p></div>
    </Panel>
    <Dialog open={dex} onClose={() => setDex(false)} title={`Buy Testnet ${code} with XLM (optional)`} footer={<><button className="btn" onClick={() => setDex(false)}>Cancel</button><button className="btn btn-primary" disabled={!q || !!busy} onClick={() => void run("dex", async () => { const h = await buyOnDex(me, code, issuer!, amt, q!.sendMax); setDex(false); return h; }, `Bought ${amt} ${code} on the Testnet DEX.`)}>{busy === "dex" ? "Waiting for wallet…" : q ? `Sign: spend at most ${q.sendMax} XLM` : "Get a quote first"}</button></>}>
      <p className="label">This swaps Testnet XLM for Testnet {code} through the public Stellar Testnet order books. Get a quote first; the transaction carries a hard ceiling on XLM spent, so the network rejects it instead of overspending.</p>
      <form className="row" style={{ alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); setQ(undefined); quoteDex(code, issuer!, amt).then(setQ, () => setQ(null)); }}>
        <label className="field" style={{ flex: 1 }}>{code} to receive<input inputMode="decimal" value={amt} onChange={(e) => { setAmt(e.target.value); setQ(undefined); }} /></label><button className="btn" type="submit" disabled={!/^[1-9][0-9]{0,8}(\.[0-9]{1,7})?$/.test(amt)}>Get quote</button></form>
      {q === null && <div className="banner warn" role="alert">No path found: the Testnet order books may have no liquidity for this amount. Try a smaller amount or use the configured asset issuer's faucet.</div>}
      {q && <div className="banner ok" role="status">Receive <b>{q.destAmount} {code}</b> for about <b>{Number(q.sourceAmount).toFixed(4)} XLM</b>. Ceiling signed: <b>{q.sendMax} XLM</b> (quote + 5%).</div>}
    </Dialog>
  </>);
}
