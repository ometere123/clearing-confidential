"use client";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { obligationCommitmentPreimage } from "@clearing-confidential/privacy-core/commitment-format";

type Fields = { context: string; debtor: string; creditor: string; amount: string; reference: string };
type Opening = { digest: string; salt: Uint8Array; saltBase64: string };
const INITIAL: Fields = { context: "testnet / sample-network / round-01", debtor: "Supplier North", creditor: "Distributor West", amount: "125000000", reference: "INV-SYNTH-001" };

function hex(bytes: ArrayBuffer) { return [...new Uint8Array(bytes)].map((v) => v.toString(16).padStart(2, "0")).join(""); }
function base64(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)); }

export function ConfidentialCommitmentDemo() {
  const [fields, setFields] = useState(INITIAL);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const change = (key: keyof Fields) => (event: ChangeEvent<HTMLInputElement>) => setFields((old) => ({ ...old, [key]: event.currentTarget.value }));
  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(""); setCopied(false);
    if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) { setError("Secure browser cryptography is unavailable. Open this page over localhost or HTTPS."); return; }
    const context = fields.context.trim(); const amount = fields.amount.trim();
    if (!context || new TextEncoder().encode(context).length > 256 || !/^[0-9]+$/.test(amount)) { setError("Enter a context of at most 256 UTF-8 bytes and a non-negative integer amount in base units."); return; }
    const value = { amount, creditor: fields.creditor.trim(), debtor: fields.debtor.trim(), reference: fields.reference.trim() };
    if (!value.creditor || !value.debtor || !value.reference) { setError("Enter fictional debtor, creditor, and reference values."); return; }
    try {
      const salt = crypto.getRandomValues(new Uint8Array(32));
      const preimage = obligationCommitmentPreimage(value, context, salt);
      const digest = hex(await crypto.subtle.digest("SHA-256", preimage.buffer as ArrayBuffer));
      setOpening({ digest, salt, saltBase64: base64(salt) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Commitment creation failed."); }
  };
  const clear = () => { opening?.salt.fill(0); setOpening(null); setFields({ context: "", debtor: "", creditor: "", amount: "", reference: "" }); setError(""); setCopied(false); };
  const copy = async () => { if (!opening) return; try { await navigator.clipboard.writeText(opening.digest); setCopied(true); } catch { setError("Clipboard access is unavailable in this browser."); } };

  return (
    <section className="stack" style={{ ["--gap" as any]: "16px" }} aria-label="Local commitment demonstration">
      <div className="banner warn" role="note"><b>Research only.</b> This salted digest is not an authenticated obligation or a clearing proof. Use synthetic values only; the device and browser extensions remain outside this demonstration's protection.</div>
      {error && <div className="banner err" role="alert">{error}</div>}
      <div className="grid g2" style={{ alignItems: "start" }}>
        <form className="card" onSubmit={(event) => void create(event)}>
          <div className="row between"><span className="eyebrow">A · Synthetic obligation</span><span className="chip mute">Local only</span></div>
          <p className="label" style={{ margin: "12px 0 18px" }}>The values are processed in this browser and are not sent to an API.</p>
          <div className="stack" style={{ ["--gap" as any]: "12px" }}>
            <label className="field">Round context<input value={fields.context} onChange={change("context")} required maxLength={256} autoComplete="off" /></label>
            <div className="grid g2">
              <label className="field">Owes from<input value={fields.debtor} onChange={change("debtor")} required maxLength={80} autoComplete="off" /></label>
              <label className="field">Owes to<input value={fields.creditor} onChange={change("creditor")} required maxLength={80} autoComplete="off" /></label>
              <label className="field">Amount in integer units<input value={fields.amount} onChange={change("amount")} required inputMode="numeric" pattern="[0-9]+" autoComplete="off" /></label>
              <label className="field">Reference<input value={fields.reference} onChange={change("reference")} required maxLength={80} autoComplete="off" /></label>
            </div>
            <button className="btn btn-primary" type="submit">Create local commitment</button>
          </div>
        </form>
        <div className="card" aria-live="polite">
          <div className="row between"><span className="eyebrow">B · Commitment output</span><span className={`chip ${opening ? "ok" : "mute"}`}>{opening ? "Generated in this page" : "Waiting for synthetic input"}</span></div>
          {!opening ? <p className="label" style={{ marginTop: 20 }}>A randomized digest will appear here after you submit fictional values.</p> : <>
            <div className="label" style={{ marginTop: 20 }}>SHA-256 digest</div>
            <code className="mono" style={{ display: "block", marginTop: 8, padding: 12, background: "var(--ivory)", overflowWrap: "anywhere", fontSize: 12 }}>{opening.digest}</code>
            <button className="link-btn" style={{ marginTop: 10 }} type="button" onClick={() => void copy()}>{copied ? "Copied" : "Copy digest"}</button>
            <details style={{ marginTop: 18 }}>
              <summary>Show commitment opening</summary>
              <p className="label">Keep this salt private. Anyone with the digest, exact values, and salt can check the opening.</p>
              <div className="label">Random 32-byte salt</div>
              <code className="mono" style={{ display: "block", marginTop: 8, padding: 12, background: "var(--ivory)", overflowWrap: "anywhere", fontSize: 12 }}>{opening.saltBase64}</code>
            </details>
            <div className="banner" style={{ marginTop: 18 }}><b>What this establishes</b><p style={{ marginBottom: 0 }}>A later verifier can check that the same value and context match this digest if given the salt. It proves nothing about consent, truth, completeness, feasibility, optimality, or settlement.</p></div>
            <button className="link-btn" style={{ marginTop: 14 }} type="button" onClick={clear}>Clear local values</button>
          </>}
        </div>
      </div>
    </section>
  );
}
