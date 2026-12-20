"use client";
import { useMemo, useRef, useState } from "react";
import { useSession } from "@/components/Session";
import { highlight } from "@/lib/docs/highlight";
import { Copy } from "./CodeTabs";

export interface PgEndpoint { id: string; tag: string; method: string; path: string; summary: string; auth: string; role?: string; idempotency: string; pathParams?: Record<string, string>; query?: { name: string; description: string; optional?: boolean }[]; example?: unknown; notImplemented?: boolean }
type Result = { status: number; ms: number; headers: [string, string][]; body: string } | { error: string };

/** Canonical request identity: the JSON body is parsed and re-serialised with sorted keys, so formatting (whitespace between tokens, key order) does not matter
 *  but every value does, including spaces inside strings. A body that is not valid JSON is compared byte for byte. */
export function canonicalBody(raw: string): string {
  const t = raw.trim(); if (!t) return "";
  try { return JSON.stringify(sortKeys(JSON.parse(t))); } catch { return `raw:${raw}`; }
}
function sortKeys(v: unknown): unknown { return Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortKeys((v as any)[k])])) : v; }

/** A real client for the real API (same-origin /v1, which Vercel rewrites to the Worker). Nothing is simulated.
 *  Stateless maths and chain reads send immediately. Anything that changes server state needs a signed-in wallet session AND an explicit confirmation. */
export function Playground({ endpoints }: { endpoints: PgEndpoint[] }) {
  const s = useSession();
  const [id, setId] = useState("getConfig"); const ep = endpoints.find((e) => e.id === id)!;
  const [params, setParams] = useState<Record<string, string>>({}); const [body, setBody] = useState<string>(""); const [loadedFor, setLoadedFor] = useState("");
  const [confirmedFp, setConfirmedFp] = useState<string | null>(null); const [typedFp, setTypedFp] = useState<string | null>(null); const [typed, setTyped] = useState("");
  const [idemKey, setIdemKey] = useState<{ fp: string; key: string } | null>(null); const seq = useRef(0); const [invalidated, setInvalidated] = useState(false); const [resFp, setResFp] = useState<string | null>(null); const [res, setRes] = useState<Result | null>(null); const [busy, setBusy] = useState(false);
  if (loadedFor !== id) { setLoadedFor(id); setParams({}); setBody(ep.example !== undefined ? JSON.stringify(ep.example, null, 2) : ""); setConfirmedFp(null); setTypedFp(null); setTyped(""); setInvalidated(false); setRes(null); setIdemKey(null); seq.current++; setBusy(false); setResFp(null); }
  const stateful = ep.auth !== "none" && ep.method !== "GET";            // changes server state
  const statelessPost = ep.auth === "none" && ep.method === "POST" && !ep.notImplemented;
  const isExecute = ep.id === "executeProposal";
  const path = useMemo(() => {
    let p = ep.path; for (const k of Object.keys(ep.pathParams ?? {})) p = p.replace(`:${k}`, encodeURIComponent(params[k] || `<${k}>`));
    const q = (ep.query ?? []).filter((x) => params[x.name]).map((x) => `${x.name}=${encodeURIComponent(params[x.name]!)}`).join("&");
    return q ? `${p}?${q}` : p;
  }, [ep, params]);
  const missing = Object.keys(ep.pathParams ?? {}).some((k) => !params[k]) || (ep.query ?? []).some((x) => !x.optional && !params[x.name]);
  let bodyErr = ""; if (body.trim() && ep.method !== "GET") { try { JSON.parse(body); } catch (e: any) { bodyErr = `Body is not valid JSON: ${e.message}`; } }
  const needSession = ep.auth !== "none" && !s.address;
  // Everything that makes this request a different financial operation: endpoint, method, resolved path (org, ids, query), body and signed-in wallet.
  const fp = useMemo(() => JSON.stringify([ep.id, ep.method, path, canonicalBody(body), s.address ?? ""]), [ep, path, body, s.address]);
  // Any change to the request clears the confirmation for good: restoring the old values does not revive it.
  if (confirmedFp !== null && confirmedFp !== fp) { setConfirmedFp(null); setTypedFp(null); setTyped(""); setInvalidated(true); }
  const confirm = confirmedFp === fp; const typedOk = typedFp === fp && typed === "EXECUTE";
  const stale = res !== null && resFp !== null && resFp !== fp;
  const keyFor = idemKey && idemKey.fp === fp ? idemKey.key : null;
  const okToSend = !busy && !missing && !bodyErr && !needSession && (!stateful || (confirm && (!isExecute || typedOk)));

  async function send() {
    const mySeq = ++seq.current; const myFp = fp;
    setBusy(true); setRes(null);
    const h: Record<string, string> = {}; const t0 = performance.now();
    if (ep.method !== "GET" && body.trim()) h["content-type"] = "application/json";
    if (ep.method !== "GET" && ep.auth !== "none") h["x-csrf-token"] = sessionStorage.getItem("clearing_csrf") ?? "";
    if (ep.idempotency === "required") { const k = keyFor ?? `playground-${crypto.randomUUID()}`; if (!keyFor) setIdemKey({ fp: myFp, key: k }); h["idempotency-key"] = k; }
    try {
      const r = await fetch(path, { method: ep.method, headers: h, credentials: "same-origin", body: ep.method === "GET" || !body.trim() ? undefined : body });
      const text = await r.text(); let pretty = text; try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not json */ }
      if (mySeq !== seq.current) return;           // a newer request or an edit superseded this one
      setResFp(myFp);
      setRes({ status: r.status, ms: Math.round(performance.now() - t0), headers: [...r.headers.entries()].filter(([k]) => ["content-type", "idempotent-replay", "retry-after"].includes(k)), body: pretty });
    } catch (e: any) { if (mySeq === seq.current) setRes({ error: `Network error: ${e.message}. The API may be unreachable.` }); } finally { if (mySeq === seq.current) setBusy(false); }
  }
  const curl = `curl -sS -X ${ep.method} 'http://localhost:8787${path}'${ep.auth !== "none" ? " -b cookies.txt" : ""}${ep.auth !== "none" && ep.method !== "GET" ? ` -H 'x-csrf-token: '"$CSRF"` : ""}${ep.idempotency === "required" ? " -H 'Idempotency-Key: <8-128 chars>'" : ""}${body.trim() && ep.method !== "GET" && !bodyErr ? ` -H 'content-type: application/json' -d '${JSON.stringify(JSON.parse(body)).replace(/'/g, "'\\''")}'` : ""}`;
  return (
    <div className="pg">
      <div className="callout info"><p><b>Testnet.</b> Requests go to the live Clearing API for Stellar Testnet. Read-only and stateless endpoints send immediately. Endpoints that change state require your wallet session and an explicit confirmation; nothing is ever sent automatically, and no secret or key is entered here.</p></div>
      <label className="field">Endpoint
        <select value={id} onChange={(e) => setId(e.target.value)}>
          {[...new Set(endpoints.map((e) => e.auth === "none" ? "Public" : "Needs wallet session"))].map((g) => <optgroup key={g} label={g}>{endpoints.filter((e) => (e.auth === "none" ? "Public" : "Needs wallet session") === g).map((e) => <option key={e.id} value={e.id}>{e.method} {e.path}</option>)}</optgroup>)}
        </select>
      </label>
      <p className="label">{ep.summary} · <a href={`/developers/api/${tagOf(ep)}#${ep.id}`}>full reference</a></p>
      {ep.notImplemented && <div className="callout warn"><p><b>Not implemented.</b> This route always answers 501; try it to see the typed error.</p></div>}
      {needSession && <div className="callout warn"><p><b>Wallet session required.</b> Connect your Testnet wallet with the button in the page header, then return here. Role needed: {ep.role ?? "any signed-in wallet"}. The server enforces this regardless of what this page allows.</p></div>}
      <div className="grid g2">
        {[...Object.entries(ep.pathParams ?? {}).map(([k, d]) => ({ k, d, req: true })), ...(ep.query ?? []).map((q) => ({ k: q.name, d: q.description, req: !q.optional }))].map(({ k, d, req }) => (
          <label key={k} className="field">{k}{req ? " *" : ""}<input className="mono" value={params[k] ?? ""} onChange={(e) => setParams({ ...params, [k]: e.target.value.trim() })} placeholder={d} /></label>))}
      </div>
      {ep.method !== "GET" && ep.method !== "DELETE" && <label className="field">Request body (JSON){bodyErr && <span className="err-t" role="alert">, {bodyErr}</span>}<textarea className="mono pg-body" spellCheck={false} value={body} onChange={(e) => setBody(e.target.value)} rows={12} aria-invalid={!!bodyErr} /></label>}
      <p className="label mono small">Will send: {ep.method} {path}{ep.idempotency === "required" ? (keyFor ? ` · Idempotency-Key ${keyFor} (reused on retry)` : " · new Idempotency-Key for this operation") : ""}</p>
      {ep.idempotency === "required" && keyFor && <p className="label small">Retrying the same request reuses this key, so a repeat cannot apply the operation twice. <button type="button" className="btn btn-ghost" onClick={() => setIdemKey(null)}>Start a new operation</button> generates a new key (use it only for a different logical operation).</p>}
      {stateful && !confirm && invalidated && <div className="callout warn" role="status"><p>The request changed, so the earlier confirmation no longer applies. Review it and confirm again.</p></div>}
      {stateful && <div className="callout warn"><label className="row"><input type="checkbox" checked={confirm} onChange={(e) => { setConfirmedFp(e.target.checked ? fp : null); setInvalidated(false); }} /> I understand this changes state on the Clearing Testnet deployment{isExecute ? " and submits a Stellar Testnet transaction" : ""}.</label>
        {isExecute && <label className="field">Type EXECUTE to enable<input value={typedFp === fp ? typed : ""} onChange={(e) => { setTyped(e.target.value); setTypedFp(fp); }} /></label>}</div>}
      <div className="row"><button className="btn btn-primary" disabled={!okToSend} onClick={() => void send()}>{busy ? "Sending…" : statelessPost || !stateful ? "Send request" : "Send (confirmed)"}</button><Copy text={curl} label="Copy as cURL" /></div>
      <div aria-live="polite" className="pg-out">
        {!res && !busy && <p className="label">No request sent yet. The response appears here.</p>}
        {busy && <p className="label" aria-busy="true">Waiting for the API…</p>}
        {stale && <div className="callout warn" role="status"><p>This response belongs to an earlier version of the request.</p></div>}
        {res && "error" in res && <div className="callout err" role="alert"><p>{res.error}</p></div>}
        {res && "status" in res && <>
          <p><span className={`chip ${res.status < 300 ? "ok" : res.status < 500 ? "warn" : "err"}`}>HTTP {res.status}</span> <span className="label">{res.ms} ms {res.headers.map(([k, v]) => `· ${k}: ${v}`).join(" ")}</span></p>
          <div className="codeblock"><div className="cb-bar"><span>response</span><Copy text={res.body} /></div><pre tabIndex={0} className="scroll"><code dangerouslySetInnerHTML={{ __html: highlight(res.body, "json") }} /></pre></div></>}
      </div>
    </div>
  );
}
const tagOf = (e: PgEndpoint) => e.tag.toLowerCase();
