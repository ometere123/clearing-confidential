import Link from "next/link";
import type { Metadata } from "next";
import { articles, readGenerated } from "@/lib/docs/content";
export const metadata: Metadata = { title: "Developers", description: "Clearing developer reference: HTTP API, SDK, CLI, Soroban contract, proof bundles and an integration cookbook." };
export default function DevHome() {
  const api = readGenerated("api"), c = readGenerated("contract"), sdk = readGenerated("sdk"), cli = readGenerated("cli");
  const stats: [string, string, string][] = [[String(api.endpoints.length), "HTTP endpoints", "/developers/api/system"], [String(c.functions.length), "contract functions", "/developers/contract"], [String(sdk.packages.reduce((a: number, p: any) => a + p.exports.length, 0)), "SDK exports", "/developers/sdk"], [String(cli.commands.length), "CLI commands", "/developers/cli"]];
  const arts = articles("developers").filter((a) => a.group === "Cookbook");
  return (
    <div className="dx-article wide"><div className="dx-content wide">
      <span className="eyebrow">Developers · API v1 · Stellar Testnet</span>
      <h1 style={{ marginTop: 12 }}>Build on Clearing</h1>
      <p className="dx-lede">An HTTP API, a typed SDK, a CLI, a native and WASM exact optimizer, a Soroban contract and verifiable proof bundles. Every reference page below is generated from the running code; if something is not implemented, it says so.</p>
      <div className="row" style={{ margin: "16px 0 24px" }}><Link className="btn btn-primary" href="/developers/quickstart">Quickstart</Link><Link className="btn" href="/developers/playground">API playground</Link><Link className="btn" href="/developers/downloads">Downloads</Link><Link className="btn" href="/docs">Product docs</Link></div>
      <div className="grid g4">{stats.map(([n, l, h]) => <Link key={l} href={h} className="card dx-stat"><b>{n}</b><span>{l}</span></Link>)}</div>
      <h2 style={{ margin: "36px 0 12px" }} className="h3">Integration cookbook</h2>
      <div className="grid g3">{arts.map((a) => <Link key={a.slug} className="card" style={{ textDecoration: "none", color: "inherit" }} href={`/developers/${a.slug}`}><h3 className="h3">{a.title}</h3><p className="label" style={{ marginTop: 8 }}>{a.summary}</p></Link>)}</div>
      <div className="callout info" style={{ marginTop: 28 }}><p><b>Honest scope.</b> There are no API keys: programmatic access authenticates with a wallet-signed challenge and a cookie session. Wallet transaction preparation is not available server-side; build and sign transactions locally with the SDK. Optimality is verified off-chain by a certificate; the contract verifies feasibility, authorization and conservation, not optimality. See <Link href="/docs/limitations">Known limitations</Link>.</p></div>
    </div></div>
  );
}
