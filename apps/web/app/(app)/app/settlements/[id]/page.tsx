"use client";
import Link from "next/link";
import { FrontierPanel } from "@/components/FrontierPanel";
import { useSearchParams } from "next/navigation";
import { use, useCallback, useEffect, useMemo, useState } from "react";
import { transferPlan } from "@clearing-confidential/schema";
import { api } from "@/lib/api";
import { useSession } from "@/components/Session";
import { StatusChip } from "@/components/StatusChip";
import { Amount, Pill, useAsset } from "@/components/app/ui";
import { signAuth, walletPassphrase, WalletError } from "@/lib/wallet";
import { prepareForSigning, PINNED, AuthRejection, type SigningDossier } from "@/lib/trust";
import { verifyBundle, confirmExecutionOnline, type BundleVerdict } from "@clearing-confidential/soroban";
import { EXPLORER, fmtAmount, shortAddr, shortHash } from "@/lib/format";

function SharePanel({ orgId, proposalId }: { orgId: string; proposalId: string }) {
  const [nets, setNets] = useState<any[]>([]); const [sel, setSel] = useState(""); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  useEffect(() => { api("GET", `/v1/orgs/${orgId}/networks`).then((r) => { const a = r.networks.filter((n: any) => n.status === "active"); setNets(a); setSel(a[0]?.id ?? ""); }, () => {}); }, [orgId]);
  if (!nets.length) return null;
  return (
    <div className="card"><h2 className="h3">Share with a clearing network</h2>
      <p className="label" style={{ margin: "6px 0 12px" }}>Participants in organisations of that network will see this proposal in their approval inbox, verify it in their own browser, and approve only for their own address. They cannot release it.</p>
      <div className="row"><select aria-label="Network" value={sel} onChange={(e) => setSel(e.target.value)} style={{ width: "auto" }}>{nets.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select>
        <button className="btn" onClick={async () => { setMsg(null); try { await api("POST", `/v1/orgs/${orgId}/proposals/${proposalId}/share`, { network_id: sel }); setMsg({ ok: true, t: "Shared." }); } catch (e: any) { setMsg({ ok: false, t: e.message }); } }}>Share</button></div>
      {msg && <div className={`banner ${msg.ok ? "ok" : "err"}`} role="status" style={{ marginTop: 8 }}>{msg.t}</div>}
    </div>);
}

export default function Settlement({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const s = useSession(); const org = s.activeOrg!;
  const sp = useSearchParams(); const roomNet = sp.get("room"), roomOrg = sp.get("org");
  // In a shared room the proposal belongs to the coordinating organisation; participants only read it and approve for their own address.
  const base = roomNet && roomOrg ? `/v1/rooms/${roomNet}/${roomOrg}/proposals/${id}` : `/v1/orgs/${org.id}/proposals/${id}`;
  const inRoom = !!(roomNet && roomOrg);
  const [d, setD] = useState<any>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const [reqs, setReqs] = useState<any[] | null>(null); const [reviewed, setReviewed] = useState(false); const [dossier, setDossier] = useState<SigningDossier | null>(null); const [rejection, setRejection] = useState<string | null>(null);
  const load = useCallback(async () => { try { setD(await api("GET", base)); setErr(null); } catch (e: any) { setErr(e.message); } }, [base]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (d && ["SUBMITTING", "UNKNOWN"].includes(d.proposal.status)) { const t = setTimeout(() => void load(), 4000); return () => clearTimeout(t); } }, [d, load]);

  const plan = d?.plan; const { code } = useAsset();
  const outstanding = d?.snapshot ? (d.snapshot.edges as any[]).reduce((a: bigint, e: any) => a + BigInt(e.amount), 0n) : 0n;
  const view = useMemo(() => {
    if (!plan) return null;
    const addrs: string[] = plan.participants.map((p: any) => p.address);
    const net: bigint[] = plan.expected_net.map((n: string) => BigInt(n));
    return { addrs, net, transfers: transferPlan(addrs, net), gross: plan.clearings.reduce((a: bigint, c: any) => a + BigInt(c.amount), 0n) };
  }, [plan]);
  const mine = view && s.address ? view.addrs.indexOf(s.address) : -1;
  const haveMine = d && s.address ? d.approvals.have.includes(s.address) : false;
  const act = async (name: string, f: () => Promise<void>) => { setBusy(name); setErr(null); try { await f(); await load(); } catch (e: any) { setErr(e instanceof WalletError ? e.message : `${e.code ?? ""} ${e.message}`.trim()); } finally { setBusy(null); } };

  const prepare = () => act("prepare", async () => { const r = await api("POST", `${base}/prepare-auth`, {}); setReqs(r.requests); });
  /** Independent verification: nothing is shown to the wallet until the browser has re-derived everything itself. */
  const verifyLocally = () => act("verify", async () => {
    const r = reqs?.find((x) => x.address === s.address); if (!r) throw new Error("Load your approval request first.");
    setDossier(null); setRejection(null);
    try {
      const sp = d.plan;
      const serverPlan = { ...sp, clearings: sp.clearings.map((c: any) => ({ ...c, amount: BigInt(c.amount) })), expected_net: sp.expected_net.map((n: string) => BigInt(n)) };
      setDossier(await prepareForSigning({ apiConfig: { passphrase: s.config.passphrase, contract_id: s.config.contract_id, settlement_token_id: s.config.settlement_token_id }, snapshot: d.snapshot, serverPlan, req: r, signer: s.address!, walletPassphrase: await walletPassphrase() }));
    } catch (e: any) { setRejection(e instanceof AuthRejection ? `${e.code}: ${e.message}` : `VERIFICATION_FAILED: ${e.message}`); }
  });
  const approve = () => act("approve", async () => {
    const r = reqs?.find((x) => x.address === s.address); if (!r || !dossier) throw new Error("Verify the request first.");
    const sig = await signAuth(dossier.verifiedAuth.preimageXdr, s.address!, PINNED.passphrase);
    await api("POST", `${base}/approvals`, { address: s.address, entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: sig });
  });
  const execute = () => act("execute", async () => { await api("POST", `${base}/execute`, {}); });

  if (!d) return err ? <div className="banner err" role="alert">{err}</div> : <div className="card" aria-busy="true">Loading…</div>;
  const p = d.proposal; const verified = d.result?.verdict?.verified;
  return (<div className="stack" style={{ ["--gap" as any]: "20px" }}>
    <div className="ws-head"><div><span className="eyebrow">Settlement proposal</span><h1 style={{ marginTop: 4, fontSize: 18, wordBreak: "break-all" }}>{p.id}</h1></div><StatusChip s={p.status} /></div>
    {err && <div className="banner err" role="alert">{err}</div>}
    {p.status === "CONFIRMED" && <div className="banner ok"><b>Confirmed on chain.</b> Receipt read back from Soroban at ledger {p.evidence_ledger}. <a href={`${EXPLORER}/tx/${p.tx_hash}`}>View transaction</a> · <Link href={`/proof/${p.batch_id}`}>Proof page</Link></div>}
    {p.status === "CONFIRMED" && !(roomNet && roomOrg) && <BundlePanel basePath={base} />}
    {["SUBMITTING", "UNKNOWN"].includes(p.status) && <div className="banner warn" aria-live="polite"><b>{p.status === "UNKNOWN" ? "Outcome not yet known." : "Submitted, waiting for the chain."}</b> This is not confirmed. The status updates only after the receipt is verified on-chain. Transaction {p.tx_hash ?? d.attempts?.[0]?.tx_hash ? shortHash(d.attempts[0].tx_hash) : ""}.</div>}
    {["EXPIRED", "STALE"].includes(p.status) && <div className="banner err"><b>This plan can no longer be executed.</b> Its snapshot expired or the chain moved on. Existing approvals are not reused; build a new proposal.</div>}
    {!plan && <div className="card err"><h2 className="h3">No executable plan</h2><p className="label" style={{ marginTop: 8, fontSize: 15 }}>Solver status: {p.solve_status}. {d.result?.result?.message ?? "No plan satisfies every limit for this snapshot."}</p></div>}
    {plan && view && (<>
      <div className="ws-auth-grid" role="group" aria-label="What this settlement does">
        <div><span className="k">Outstanding in this plan</span><span className="v"><Amount v={outstanding} asset={false} /></span><span className="n">{(d.snapshot?.edges ?? []).length} obligation{(d.snapshot?.edges ?? []).length === 1 ? "" : "s"} in the snapshot · {code}</span></div>
        <div><span className="k">Proposed discharge</span><span className="v"><Amount v={view.gross} asset={false} /></span><span className="n">Debt extinguished by clearing</span></div>
        <div><span className="k">Cash moved</span><span className="v"><Amount v={view.transfers.reduce((a, t) => a + BigInt(t.amount), 0n)} asset={false} /></span><span className="n">Actual {code} transferred between wallets</span></div>
        <div><span className="k">Outstanding after</span><span className="v"><Amount v={outstanding - view.gross} asset={false} /></span><span className="n">Stays open; reconciled after execution</span></div>
      </div>
      <div className="row" role="group" aria-label="Verification status">
        {verified ? <Pill tone="ok">Mathematically verified (optimality certificate checked independently)</Pill> : <Pill tone="warn">Not mathematically verified</Pill>}
        <Pill tone="info">Feasibility enforced by the contract at settlement</Pill>
        {p.status === "CONFIRMED" ? <Pill tone="ok">Confirmed on-chain</Pill> : <Pill>Not executed on-chain</Pill>}
      </div>
      <div className="card"><h2 className="h3">Net positions</h2><div tabIndex={0} className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Party</th><th className="num">Net payment (+) / receipt (−)</th><th>Approval</th></tr></thead><tbody>
        {view.addrs.map((a, i) => <tr key={a}><td className="mono">{shortAddr(a)}{a === s.address && " (you)"}</td><td className="num">{fmtAmount(view.net[i]!, 7)}</td><td>{d.approvals.have.includes(a) ? <span className="chip ok">approved</span> : <span className="chip mute">waiting</span>}</td></tr>)}</tbody></table></div>
        {view.transfers.length > 0 && <><h3 className="h3" style={{ marginTop: 16 }}>Net cash payments</h3><ul>{view.transfers.map((t, i) => <li key={i} className="mono" style={{ fontSize: 13 }}>{shortAddr(t.from)} → {shortAddr(t.to)}: {fmtAmount(t.amount, 7)}</li>)}</ul></>}</div>
      {d.snapshot && mine >= 0 && p.status !== "CONFIRMED" && <FrontierPanel snapshot={d.snapshot} party={s.address!} />}
      {p.status !== "CONFIRMED" && <div className="card"><h2 className="h3">What you would sign</h2><p className="label" style={{ marginTop: 4 }}>Your wallet signs one authorization for exactly this call and these transfers, and nothing else.</p><dl className="kv" style={{ marginTop: 12 }}>
        <dt>Network</dt><dd>{s.config?.network} ({s.config?.passphrase})</dd><dt>Clearing contract</dt><dd className="mono">{s.config?.contract_id}</dd><dt>Settlement token</dt><dd className="mono">{plan.token}</dd>
        <dt>Batch id</dt><dd className="mono">{plan.batch_id}</dd><dt>Certificate hash</dt><dd className="mono">{plan.cert_hash}</dd><dt>Plan expires at ledger</dt><dd>{plan.expires_ledger}</dd>
        <dt>Obligations discharged</dt><dd>{plan.clearings.length}</dd><dt>Fee payer</dt><dd>Clearing relayer (Testnet fee account; holds no obligations)</dd></dl>
        {mine >= 0 && <p style={{ marginTop: 12 }}>Your position: you <b>{view.net[mine]! >= 0n ? "pay" : "receive"} {fmtAmount(view.net[mine]! < 0n ? -view.net[mine]! : view.net[mine]!, 7)}</b> net.</p>}</div>}
      {!inRoom && p.status !== "CONFIRMED" && ["accountant", "treasury_approver", "owner"].includes(org.role) && <SharePanel orgId={org.id} proposalId={id} />}
      <div className="card"><h2 className="h3">Approvals and submission</h2>
        <div className="row" style={{ marginTop: 12 }}>
          {p.status === "VERIFIED" && !inRoom && <button className="btn" disabled={!!busy} onClick={() => void prepare()}>{busy === "prepare" ? "Preparing…" : "Prepare approvals"}</button>}
          {["COLLECTING_APPROVALS", "READY"].includes(p.status) && !reqs && mine >= 0 && !haveMine && <button className="btn" disabled={!!busy} onClick={() => void prepare()}>{busy === "prepare" ? "Preparing…" : "Load my approval request"}</button>}
        </div>
        {reqs && mine >= 0 && !haveMine && (<div className="stack" style={{ ["--gap" as any]: "12px", marginTop: 12 }}>
          {!dossier && <button className="btn" disabled={!!busy} onClick={() => void verifyLocally()}>{busy === "verify" ? "Verifying in your browser…" : "Verify independently in this browser"}</button>}
          {rejection && <div className="banner err" role="alert"><b>Signing blocked.</b> This browser refused the request before any wallet prompt: <span className="mono">{rejection}</span>. Do not approve; the server or the plan it sent is inconsistent with the pinned Testnet deployment.</div>}
          {dossier && (<>
            <div className="banner ok" role="status"><b>Independently verified in this browser</b> against the pinned deployment (not against the API): network Stellar Testnet, contract <span className="mono">{shortAddr(PINNED.contractId)}</span>, token <span className="mono">{shortAddr(PINNED.tokenId)}</span>; plan re-solved and certified locally ({dossier.localSolveMs.toFixed(0)} ms); obligations, policies and balances re-read from Soroban at ledger {dossier.chainLedger}; authorization entry, nested token transfers, nonce {dossier.verifiedAuth.nonce}, expiry ledger {dossier.verifiedAuth.validUntil} and the signing preimage rebuilt locally and matched byte for byte.</div>
            <div className="card"><h3 className="h3">Invoices in this settlement</h3><div tabIndex={0} className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Invoice</th><th>From → to</th><th className="num">Original</th><th className="num">Discharged</th><th className="num">Stays open</th></tr></thead><tbody>
              {dossier.review.invoices.map((v) => <tr key={v.id}><td className="mono">{v.id.slice(0, 10)}…</td><td className="mono">{shortAddr(v.debtor)} → {shortAddr(v.creditor)}</td><td className="num">{fmtAmount(BigInt(v.original), 7)}</td><td className="num">{fmtAmount(BigInt(v.discharged), 7)}</td><td className="num">{fmtAmount(BigInt(v.residual), 7)}</td></tr>)}</tbody></table></div>
              <h3 className="h3" style={{ marginTop: 16 }}>Positions after settlement</h3><div tabIndex={0} className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Party</th><th className="num">Pays (+) / receives (−)</th><th className="num">Balance now</th><th className="num">Balance after</th><th className="num">Protected reserve</th><th>Limits</th></tr></thead><tbody>
              {dossier.review.parties.map((v) => <tr key={v.address}><td className="mono">{shortAddr(v.address)}{v.address === s.address && " (you)"}</td><td className="num">{fmtAmount(BigInt(v.net), 7)}</td><td className="num">{fmtAmount(BigInt(v.balanceBefore), 7)}</td><td className="num">{fmtAmount(BigInt(v.balanceAfter), 7)}</td><td className="num">{fmtAmount(BigInt(v.reserve), 7)}</td><td>{v.meetsPolicy ? <span className="chip ok">within limits</span> : <span className="chip err">violates limits</span>}</td></tr>)}</tbody></table></div></div>
            <label className="row" style={{ alignItems: "flex-start" }}><input type="checkbox" style={{ minHeight: 24, width: 24 }} checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} /><span>I reviewed the invoices, my net position and the limits above. My wallet will sign the exact authorization this browser verified.</span></label>
            <button className="btn btn-primary" disabled={!reviewed || !!busy} onClick={() => void approve()}>{busy === "approve" ? "Waiting for wallet…" : "Approve in wallet"}</button></>)}</div>)}
        {mine < 0 && p.status !== "CONFIRMED" && <p className="label" style={{ marginTop: 12 }}>Your address is not a participant in this plan; participants approve with their own wallets.</p>}
        {p.status === "READY" && !inRoom && !["owner", "treasury_approver"].includes(org.role) && <p className="label" style={{ marginTop: 12 }}>All parties approved. Releasing a settlement needs a treasury approver or owner of this organisation.</p>}
        {inRoom && <p className="label" style={{ marginTop: 12 }}>Shared room: you can approve for your own address. The coordinating organisation releases the settlement.</p>}
        {haveMine && <p className="chip ok" style={{ marginTop: 12 }}>You approved</p>}
        {p.status === "READY" && !inRoom && ["owner", "treasury_approver"].includes(org.role) && <div style={{ marginTop: 16 }}><button className="btn btn-bronze" disabled={!!busy} onClick={() => void execute()}>{busy === "execute" ? "Submitting…" : "Submit settlement to Stellar Testnet"}</button><p className="label" style={{ marginTop: 8 }}>All parties have approved. Submission is idempotent; if the network is unreachable the outcome is resolved by transaction hash.</p></div>}
        {p.status === "COLLECTING_APPROVALS" && <p className="label" style={{ marginTop: 12 }}>{d.approvals.have.length} of {d.approvals.required.length} approvals collected.</p>}
      </div>
      {d.attempts?.length > 0 && <div className="card"><h2 className="h3">Attempts</h2><div tabIndex={0} className="table-wrap" style={{ marginTop: 12 }}><table><thead><tr><th>Transaction</th><th>Status</th><th>Note</th></tr></thead><tbody>{d.attempts.map((a: any) => <tr key={a.id}><td className="mono"><a href={`${EXPLORER}/tx/${a.tx_hash}`}>{shortHash(a.tx_hash)}</a></td><td>{a.status}</td><td>{a.error ?? ""}</td></tr>)}</tbody></table></div></div>}
    </>)}
  </div>);
}

function BundlePanel({ basePath }: { basePath: string }) {
  const [state, setState] = useState<{ busy?: boolean; err?: string; verdict?: BundleVerdict }>({});
  async function load(mode: "download" | "verify") {
    setState({ busy: true });
    try {
      const b = await api("GET", `${basePath}/bundle`);
      if (mode === "download") {
        const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: "application/json" }));
        const a = document.createElement("a"); a.href = url; a.download = `clearing-proof-${String(b.plan.batch_id).slice(0, 12)}.json`; a.click(); URL.revokeObjectURL(url);
        setState({});
      } else {
        const offline = verifyBundle(b);
        setState({ busy: true, verdict: offline });
        const online = await confirmExecutionOnline(b, offline, PINNED.rpcUrl);
        setState({ verdict: online });
      }
    } catch (e: any) { setState({ err: e.message ?? "Could not load the proof bundle." }); }
  }
  const v = state.verdict;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2 className="h3">Proof bundle</h2>
      <p className="label">A self-contained file with the approved snapshot, the optimality certificate, the plan, the on-chain receipt and the settling transaction itself. Verify it here, or offline with <code>clearing verify-bundle</code>.</p>
      <div className="row" style={{ margin: "12px 0" }}>
        <button className="btn btn-primary" disabled={state.busy} onClick={() => void load("download")}>Download proof bundle</button>
        <button className="btn" disabled={state.busy} onClick={() => void load("verify")}>{state.busy ? "Verifying…" : "Verify in this browser + public chain"}</button>
      </div>
      {state.err && <div className="banner err" role="alert">{state.err}</div>}
      {v && (
        <div role="status">
          <div className={`banner ${v.status === "EXECUTION_VERIFIED" ? "ok" : v.status === "UNVERIFIED" ? "err" : "warn"}`}><b>{v.status.replace(/_/g, " ")}</b>. {v.execution.note}</div>
          <ul className="label" style={{ marginTop: 8 }}>{[...v.math.checks, ...v.execution.checks].map((c) => <li key={c.name}>{c.ok ? "✓" : "✗"} {c.name}{c.detail ? `, ${c.detail}` : ""}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
