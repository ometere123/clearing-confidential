"use client";
import { useState } from "react";
import { verifyResult } from "@clearing-confidential/verifier";
import { highlight } from "@/lib/docs/highlight";
import { Copy } from "./CodeTabs";

/** Certificate verifier running ENTIRELY in this browser with the independent TypeScript verifier (no server call, no upload). */
export function VerifyPlayground({ snapshot, result }: { snapshot: unknown; result: unknown }) {
  const [snap, setSnap] = useState(JSON.stringify(snapshot, null, 2)); const [res, setRes] = useState(JSON.stringify(result, null, 2));
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null); const [mode, setMode] = useState<"local" | "api">("local"); const [busy, setBusy] = useState(false);
  const flip = () => { try { const j = JSON.parse(res); j.D = String(BigInt(j.D) + 1n); setRes(JSON.stringify(j, null, 2)); } catch { setOut({ ok: false, text: "Result is not valid JSON." }); } };
  async function run() {
    setBusy(true); setOut(null);
    let s: any, r: any;
    try { s = JSON.parse(snap); r = JSON.parse(res); } catch (e: any) { setOut({ ok: false, text: `Input is not valid JSON: ${e.message}` }); setBusy(false); return; }
    try {
      if (mode === "local") { const v = verifyResult(s, r); setOut({ ok: v.verified, text: JSON.stringify(v, null, 2) }); }
      else { const x = await fetch("/v1/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "certificate", snapshot: s, result: r }) }); const j = await x.json(); setOut({ ok: !!j.verdict?.verified, text: JSON.stringify(j, null, 2) }); }
    } catch (e: any) { setOut({ ok: false, text: `Verification could not run: ${e.message}` }); } finally { setBusy(false); }
  }
  return (
    <div className="pg">
      <div className="callout info"><p><b>Note.</b> A verified certificate proves the result is optimal for <em>this snapshot</em> (the selected obligations). It does not prove anything executed on-chain: for that, verify a proof bundle online.</p></div>
      <div className="grid g2">
        <label className="field">Snapshot (JSON)<textarea className="mono pg-body" rows={16} spellCheck={false} value={snap} onChange={(e) => setSnap(e.target.value)} /></label>
        <label className="field">Result with certificate (JSON)<textarea className="mono pg-body" rows={16} spellCheck={false} value={res} onChange={(e) => setRes(e.target.value)} /></label>
      </div>
      <fieldset className="row" style={{ border: 0, padding: 0 }}><legend className="label">Where to verify</legend>
        <label className="row"><input type="radio" name="vm" checked={mode === "local"} onChange={() => setMode("local")} /> In this browser (recommended; nothing leaves your device)</label>
        <label className="row"><input type="radio" name="vm" checked={mode === "api"} onChange={() => setMode("api")} /> Via POST /v1/verify</label></fieldset>
      <div className="row"><button className="btn btn-primary" disabled={busy} onClick={() => void run()}>{busy ? "Verifying…" : "Verify certificate"}</button><button className="btn" onClick={flip}>Tamper: add 1 to D</button><button className="btn" onClick={() => { setSnap(JSON.stringify(snapshot, null, 2)); setRes(JSON.stringify(result, null, 2)); setOut(null); }}>Reset to flagship example</button></div>
      <div aria-live="polite">{out && <><p><span className={`chip ${out.ok ? "ok" : "err"}`}>{out.ok ? "VERIFIED" : "NOT VERIFIED"}</span></p><div className="codeblock"><div className="cb-bar"><span>verdict</span><Copy text={out.text} /></div><pre tabIndex={0} className="scroll"><code dangerouslySetInnerHTML={{ __html: highlight(out.text, "json") }} /></pre></div></>}</div>
    </div>
  );
}
