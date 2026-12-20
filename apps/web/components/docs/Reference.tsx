import Link from "next/link";
import { highlight, esc } from "@/lib/docs/highlight";
import { examples, LANGS, type Lang } from "@/lib/docs/examples";
import { CodeTabs, Copy } from "./CodeTabs";

const REPO = "https://github.com/ometere123/clearing-confidential/blob/work";
const Table = ({ head, rows }: { head: string[]; rows: (React.ReactNode)[][] }) => (
  <div className="table-wrap" tabIndex={0}><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
);
export const Json = ({ v, label }: { v: unknown; label: string }) => {
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 2);
  return <div className="codeblock"><div className="cb-bar"><span>{label}</span><Copy text={s} /></div><pre tabIndex={0} className="scroll"><code dangerouslySetInnerHTML={{ __html: highlight(s, "json") }} /></pre></div>;
};

function schemaRows(schema: any, prefix = ""): React.ReactNode[][] {
  if (!schema) return [];
  if (schema.oneOf || schema.anyOf) return (schema.oneOf ?? schema.anyOf).flatMap((s: any, i: number) => [[<b key={i}>{`Variant ${i + 1}: kind = ${s.properties?.kind?.const ?? s.properties?.kind?.enum?.[0] ?? "…"}`}</b>, "", "", ""], ...schemaRows(s, prefix)]);
  const req = new Set<string>(schema.required ?? []);
  return Object.entries<any>(schema.properties ?? {}).flatMap(([k, p]) => {
    const t = p.type === "array" ? `${p.items?.type ?? "any"}[]` : Array.isArray(p.type) ? p.type.join("|") : p.type ?? (p.const !== undefined ? "const" : "any");
    const rules = [p.const !== undefined && `must equal "${p.const}"`, p.enum && `one of ${p.enum.join(", ")}`, p.pattern && <>pattern <code>{p.pattern}</code></>, p.minLength !== undefined && `length ${p.minLength}${p.maxLength !== undefined ? `–${p.maxLength}` : "+"}`, p.minItems !== undefined && `${p.minItems}–${p.maxItems ?? "∞"} items`, p.maxItems !== undefined && p.minItems === undefined && `≤ ${p.maxItems} items`, p.items?.pattern && <>each <code>{p.items.pattern}</code></>].filter(Boolean) as React.ReactNode[];
    const row: React.ReactNode[] = [<code key={k}>{prefix + k}</code>, t, req.has(k) ? "Yes" : "No", rules.length ? rules.map((r, i) => <span key={i}>{i ? "; " : ""}{r}</span>) : "n/a"];
    return p.type === "object" && p.properties ? [row, ...schemaRows(p, `${prefix}${k}.`)] : [row];
  });
}
const rolesText = (e: any) => (e.auth === "none" ? "None (public)" : e.auth === "session+network" ? "Session + active network membership" : `Session${e.role ? ` · role ≥ ${e.role}` : " · any signed-in wallet"}`);

export function Endpoint({ e, map }: { e: any; map: Record<string, any> }) {
  const code = examples(e, e.capture) as Record<Lang, string>; const html = Object.fromEntries(LANGS.map((l) => [l.id, highlight(code[l.id], l.hl)])) as Record<Lang, string>;
  const bodyRows = schemaRows(e.bodySchema);
  const hdr: [string, string, string][] = [["content-type", e.body !== undefined || e.bodySchema ? "Yes" : "No", "application/json"], ...(e.auth !== "none" ? [["cookie", "Yes", "clearing_session set by POST /v1/session/verify"] as [string, string, string]] : []), ...(e.auth !== "none" && e.method !== "GET" ? [["x-csrf-token", "Yes", "csrf_token from POST /v1/session/verify"] as [string, string, string]] : []), ...(e.idempotency === "required" ? [["Idempotency-Key", "Yes", "8–128 chars [A-Za-z0-9_.:-]; same key + same request replays the stored outcome"] as [string, string, string]] : [])];
  return (
    <section id={e.id} className="ep" aria-labelledby={`${e.id}-h`}>
      <div className="ep-doc">
        <h3 id={`${e.id}-h`}><a className="anchor" href={`#${e.id}`} aria-label="Link to this endpoint">#</a>{e.summary}</h3>
        <p className="ep-line"><span className={`mth m-${e.method}`}>{e.method}</span><code>{e.path}</code></p>
        {e.notImplemented && <aside className="callout warn"><p><b>Not implemented.</b> This route exists only to say so; it always returns 501 NOT_IMPLEMENTED.</p></aside>}
        <p>{e.description}</p>
        <dl className="ep-meta">
          <div><dt>Authentication</dt><dd>{rolesText(e)}</dd></div>
          <div><dt>Rate limit</dt><dd>{e.rate ? `${e.rate.max} requests / ${e.rate.window_s}s per IP` : "None enforced on this route"}</dd></div>
          <div><dt>Idempotency</dt><dd>{e.idempotency === "required" ? "Idempotency-Key required" : e.idempotency === "natural" ? "Naturally idempotent (pure function of the body)" : "Not applicable"}</dd></div>
          <div><dt>Success</dt><dd>HTTP {e.success}</dd></div>
          {e.sdk && <div><dt>SDK</dt><dd><code>{e.sdk}</code></dd></div>}
          <div><dt>Source</dt><dd><a href={e.source.url}>{e.source.file}{e.source.line ? `:${e.source.line}` : ""}</a></dd></div>
        </dl>
        <h4>Headers</h4>
        <Table head={["Header", "Required", "Value"]} rows={hdr.map(([a, b, c]) => [<code key={a}>{a}</code>, b, c])} />
        {e.pathParams && <><h4>Path parameters</h4><Table head={["Name", "Type", "Required", "Description"]} rows={Object.entries<string>(e.pathParams).map(([k, d]) => [<code key={k}>{k}</code>, "string", "Yes", d])} /></>}
        {e.query && <><h4>Query parameters</h4><Table head={["Name", "Type", "Required", "Description"]} rows={e.query.map((q: any) => [<code key={q.name}>{q.name}</code>, q.type, q.optional ? "No" : "Yes", q.description])} /></>}
        {bodyRows.length > 0 && <><h4>Request body (validated by the server's zod schema)</h4><Table head={["Field", "Type", "Required", "Validation"]} rows={bodyRows} /></>}
        <h4>Response (HTTP {e.success})</h4>
        {e.response.length ? <Table head={["Field", "Type", "Description"]} rows={e.response.map((f: any) => [<code key={f.name}>{f.name}</code>, f.type, f.description + (f.optional ? " (optional)" : "")])} /> : <p className="label">Error body only.</p>}
        <h4>Errors</h4>
        {e.errors.length ? <Table head={["Code", "HTTP", "When"]} rows={e.errors.map(([c, w]: [string, string]) => [<Link key={c} href="/developers/errors#codes"><code>{c}</code></Link>, map[c] ?? "", w])} /> : <p className="label">No endpoint-specific errors.</p>}
        <h4>Side effects</h4><p>{e.effects}</p>
        <h4>Retry and idempotency</h4><p>{e.retry}</p>
        <h4>Security</h4><p>{e.security}</p>
        {e.related.length > 0 && <p className="label">Related: {e.related.map((r: string, i: number) => <span key={r}>{i ? ", " : ""}<a href={`#${r}`}>{r}</a></span>)}</p>}
      </div>
      <div className="ep-ex">
        <b className="ep-exh">Request example</b>
        <CodeTabs code={code} html={html} title={e.id} />
        {e.capture ? <>
          <b className="ep-exh">Response example · HTTP {e.capture.status}</b>
          <Json v={e.capture.response} label="json" />
          <p className="label small">Captured from the real Worker running in the test harness against a deterministic chain; ids and addresses are test values. Regenerate with <code>pnpm docs:gen -- --capture</code>.</p>
        </> : null}
      </div>
    </section>
  );
}

export function ContractRef({ c }: { c: any }) {
  return <>
    <p className="label">Generated from the compiled contract spec (<code>clearing.wasm</code>), not from prose. Contract id <code>{c.contract_id}</code> · token <code>{c.token}</code> · deployed WASM sha256 <code>{c.deployed_wasm_sha256}</code>. <a href={c.source}>Source</a>.</p>
    <h2 id="functions">Functions ({c.functions.length})</h2>
    {c.functions.map((f: any) => (
      <section key={f.name} id={`fn-${f.name}`} className="ep"><div className="ep-doc">
        <h3><a className="anchor" href={`#fn-${f.name}`}>#</a><code>{f.name}</code></h3>
        <p><span className={`mth ${f.kind === "read" ? "m-GET" : "m-POST"}`}>{f.kind === "read" ? "READ" : "WRITE"}</span> {f.doc || "n/a"} {f.line && <a href={`${REPO}/contracts/clearing/src/lib.rs#L${f.line}`}>source</a>}</p>
        {f.inputs.length ? <Table head={["Argument", "Type"]} rows={f.inputs.map((i: any) => [<code key={i.name}>{i.name}</code>, <code key="t">{i.type}</code>])} /> : <p className="label">No arguments.</p>}
        <p className="label">Returns <code>{f.output}</code></p>
      </div><div className="ep-ex"><CodeTabs title={f.name} code={contractCode(f, c) as any} html={Object.fromEntries(Object.entries(contractCode(f, c)).map(([k, v]) => [k, highlight(v as string, k === "python" ? "python" : k === "curl" ? "bash" : "ts")])) as any} /></div></section>))}
    <h2 id="types">Types</h2>
    {c.structs.map((s: any) => <div key={s.name} id={`type-${s.name}`}><h3><code>{s.name}</code></h3><Table head={["Field", "Type"]} rows={s.fields.map((f: any) => [<code key={f.name}>{f.name}</code>, <code key="t">{f.type}</code>])} /></div>)}
    {c.enums.map((s: any) => <div key={s.name}><h3><code>{s.name}</code></h3><p>{s.cases.join(" · ")}</p></div>)}
    <h2 id="events">Events ({c.events.length})</h2>
    <Table head={["Event", "Topics", "Data fields"]} rows={c.events.map((e: any) => [<code key={e.name}>{e.prefixTopics.join(" / ")}</code>, e.params.filter((p: any) => String(p.location).includes("topic")).map((p: any) => p.name).join(", ") || "n/a", e.params.filter((p: any) => !String(p.location).includes("topic")).map((p: any) => `${p.name}: ${p.type}`).join(", ")])} />
    <h2 id="contract-errors">Contract errors ({c.errors.length})</h2>
    <Table head={["Code", "Name"]} rows={c.errors.map((e: any) => [e.code, <code key={e.name}>{e.name}</code>])} />
  </>;
}
function contractCode(f: any, c: any): Record<Lang, string> {
  const args = f.inputs.map((i: any) => `${i.name}=<${i.type}>`).join(" ");
  const cli = `stellar contract invoke --id ${c.contract_id} --source-account <your-testnet-key> --network testnet \\\n  -- ${f.name}${f.inputs.map((i: any) => ` \\\n  --${i.name} <${i.type}>`).join("")}`;
  const ts = `import { Contract, rpc, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";\n\nconst server = new rpc.Server("https://soroban-testnet.stellar.org");\nconst contract = new Contract("${c.contract_id}");\n// ${f.kind === "read" ? "read-only: simulate, do not submit" : "write: simulate, then sign with the owning wallet and submit (testnet only)"}\nconst op = contract.call("${f.name}"${f.inputs.map((i: any) => `, /* ${i.name}: ${i.type} */ nativeToScVal(/* … */)`).join("")});\n// build a transaction around \`op\`, then await server.simulateTransaction(tx)`;
  const py = `# arguments: ${args || "none"}\n# Soroban invocations are built with the Stellar SDK for Python (stellar_sdk)\nfrom stellar_sdk import SorobanServer, Network\nserver = SorobanServer("https://soroban-testnet.stellar.org")\n# contract id: ${c.contract_id}\n# function:    ${f.name}`;
  return { curl: cli, typescript: ts, javascript: ts, python: py };
}

export function SdkRef({ s }: { s: any }) {
  return <>{s.packages.map((p: any) => (
    <section key={p.package} id={p.package.replace(/[^a-z]+/g, "-")}>
      <h2><code>{p.package}</code></h2><p className="label">{p.exports.length} public exports · <a href={p.source}>entry point</a>. Generated from the TypeScript checker.</p>
      {p.exports.map((x: any) => (
        <div key={x.name} id={`${p.package.split("/")[1]}-${x.name}`} className="sdk-item">
          <h3><span className="mth m-GET">{x.kind}</span> <code>{x.name}</code></h3>
          {x.doc && <p>{x.doc}</p>}
          {x.signature && <pre tabIndex={0} className="scroll"><code dangerouslySetInnerHTML={{ __html: highlight(x.signature, "ts") }} /></pre>}
          {x.methods?.length > 0 && <Table head={["Method", "Signature"]} rows={x.methods.map((m: any) => [<code key={m.name}>{m.name}</code>, <code key="s" className="wrap-sig">{m.signature}</code>])} />}
          {x.fields?.length > 0 && <Table head={["Field", "Type"]} rows={x.fields.map((f: any) => [<code key={f.name}>{f.name}{f.optional ? "?" : ""}</code>, <code key="t">{f.type}</code>])} />}
        </div>))}
    </section>))}</>;
}
export function CliRef({ c }: { c: any }) {
  return <>
    <p className="label">Generated from the CLI's own usage text and dispatcher. <a href={c.source}>Source</a>. Run any command with <code>pnpm exec tsx packages/cli/src/main.ts &lt;command&gt;</code>.</p>
    {c.commands.map((m: any) => (
      <section key={m.name} id={m.name} className="ep"><div className="ep-doc"><h3><a className="anchor" href={`#${m.name}`}>#</a><code>{m.name}</code></h3><p>{m.description}</p><pre tabIndex={0}><code>{m.usage}</code></pre></div>
        <div className="ep-ex"><div className="codeblock"><div className="cb-bar"><span>bash</span><Copy text={m.usage} /></div><pre tabIndex={0}><code dangerouslySetInnerHTML={{ __html: highlight(m.usage, "bash") }} /></pre></div></div></section>))}
    <h2 id="exit-codes">Exit codes</h2><Table head={["Code", "Meaning"]} rows={c.exitCodes.map(([a, b]: string[]) => [<code key={a}>{a}</code>, b])} />
  </>;
}
export function ErrorsRef({ api }: { api: any }) {
  return <><h2 id="envelope">Error envelope</h2>
    <Json label="json" v={{ error: { code: "BAD_REQUEST", message: "invalid request", details: [{ path: "address", message: "Invalid string: must match pattern /^G[A-Z2-7]{55}$/" }] } }} />
    <h2 id="codes">HTTP API error codes</h2>
    <Table head={["Code", "HTTP", "Meaning", "Endpoints that can return it"]} rows={api.errors.map(([c, s, m]: [string, number, string]) => [<code key={c}>{c}</code>, s, m, api.endpoints.filter((e: any) => e.errors.some(([k]: string[]) => k === c)).map((e: any, i: number) => <span key={e.id}>{i ? ", " : ""}<Link href={`/developers/api/${e.tag.toLowerCase()}#${e.id}`}>{e.id}</Link></span>)])} /></>;
}
export function TypesRef({ t }: { t: any }) {
  return <>{t.types.map((x: any) => <section key={x.name} id={x.name}><h2><code>{x.name}</code></h2><p className="label">Defined in <a href={`${REPO}/${x.file}`}>{x.file}</a></p><Table head={["Field", "Type", "Optional"]} rows={x.fields.map((f: any) => [<code key={f.name}>{f.name}</code>, <code key="t">{f.type}</code>, f.optional ? "Yes" : "No"])} /></section>)}</>;
}
export { esc };
