import Link from "next/link";
import type { Metadata } from "next";
import { articles } from "@/lib/docs/content";
export const metadata: Metadata = { title: "Documentation", description: "Product documentation for Clearing: concepts, mathematics, settlement, security and limits." };
export default function DocsHome() {
  const arts = articles("docs"); const groups = [...new Set(arts.map((a) => a.group))];
  return (
    <div className="dx-article wide"><div className="dx-content wide">
      <span className="eyebrow">Documentation</span>
      <h1 style={{ marginTop: 12 }}>Clearing documentation</h1>
      <p className="dx-lede">Everything about multilateral obligation clearing on Stellar Soroban: what it does for a business, the mathematics behind it, how settlement and proofs work, what is enforced on-chain, and, plainly, what is not supported. Stellar Testnet only.</p>
      <div className="row" style={{ margin: "16px 0 28px" }}><Link className="btn btn-primary" href="/docs/introduction">Start here</Link><Link className="btn" href="/developers">Developer reference</Link><Link className="btn" href="/demo">Try the demo</Link></div>
      <div className="grid g3">{groups.map((g) => <div key={g} className="card"><h2 className="h3">{g}</h2><ul className="dx-list">{arts.filter((a) => a.group === g).map((a) => <li key={a.slug}><Link href={`/docs/${a.slug}`}>{a.title}</Link><span>{a.summary}</span></li>)}</ul></div>)}</div>
    </div></div>
  );
}
