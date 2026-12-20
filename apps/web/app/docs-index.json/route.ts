import { articles, readGenerated } from "@/lib/docs/content";
import { renderMarkdown } from "@/lib/docs/md";

export const dynamic = "force-static";
export function GET() {
  const out: { title: string; section: string; href: string; kind: string; snippet: string }[] = [];
  for (const sec of ["docs", "developers"] as const) for (const a of articles(sec)) {
    const r = renderMarkdown(a.body);
    out.push({ title: a.title, section: sec === "docs" ? "Documentation" : "Developers", href: `/${sec}/${a.slug}`, kind: "Guide", snippet: `${a.summary} ${r.text.slice(0, 900)}` });
    for (const h of r.headings) out.push({ title: `${a.title} › ${h.text}`, section: sec === "docs" ? "Documentation" : "Developers", href: `/${sec}/${a.slug}#${h.id}`, kind: "Section", snippet: h.text });
  }
  const api = readGenerated("api");
  for (const e of api.endpoints) out.push({ title: `${e.method} ${e.path}`, section: "API reference", href: `/developers/api/${e.tag.toLowerCase()}#${e.id}`, kind: "Endpoint", snippet: `${e.id} ${e.summary} ${e.description}` });
  for (const [c, s, m] of api.errors) out.push({ title: c, section: "Error codes", href: "/developers/errors#codes", kind: "Error", snippet: `${s} ${m}` });
  const k = readGenerated("contract");
  for (const f of k.functions) out.push({ title: `contract.${f.name}`, section: "Soroban contract", href: `/developers/contract#fn-${f.name}`, kind: "Contract", snippet: `${f.doc} ${f.inputs.map((i: any) => i.name).join(" ")}` });
  for (const e of k.events) out.push({ title: `event ${e.prefixTopics.join("/")}`, section: "Soroban contract", href: "/developers/contract#events", kind: "Event", snippet: e.params.map((p: any) => p.name).join(" ") });
  for (const e of k.errors) out.push({ title: `contract error ${e.code} ${e.name}`, section: "Soroban contract", href: "/developers/contract#contract-errors", kind: "Contract error", snippet: e.name });
  for (const p of readGenerated("sdk").packages) for (const x of p.exports) out.push({ title: `${p.package} ${x.name}`, section: "SDK", href: `/developers/sdk#${p.package.split("/")[1]}-${x.name}`, kind: x.kind, snippet: `${x.doc} ${x.signature}`.slice(0, 300) });
  for (const c of readGenerated("cli").commands) out.push({ title: `clearing ${c.name}`, section: "CLI", href: `/developers/cli#${c.name}`, kind: "CLI", snippet: `${c.usage} ${c.description}` });
  return Response.json(out);
}
