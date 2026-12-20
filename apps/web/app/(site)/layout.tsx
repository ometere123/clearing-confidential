import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";

/** Marketing environment: global site navigation, content, footer. */
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (<>
    <SiteNav />
    <main id="main">{children}</main>
          <footer className="footer">
            <div className="wrap grid g3">
              <div><strong style={{ color: "#fff" }}>Clearing</strong><p style={{ marginTop: 8 }}>Settle more. Keep your business running.</p><p style={{ marginTop: 8 }}>Stellar Testnet only. Test assets have no monetary value. Nothing here is financial, legal or tax advice.</p></div>
              <div className="stack" style={{ ["--gap" as any]: "8px" }}><Link href="/demo">No-wallet demo</Link><br /><Link href="/lab">Lab: baselines, frontier, checker</Link><br /><Link href="/proof/latest">Confidential proof status</Link></div>
              <div className="stack" style={{ ["--gap" as any]: "8px" }}><Link href="/developers">Developers: API, SDK, CLI</Link><br /><Link href="/docs">Product docs and known limitations</Link><br /><a href="https://github.com/ometere123/clearing-confidential">Source</a><br /><a href="/release">Release id</a></div>
            </div>
          </footer>
  </>);
}
