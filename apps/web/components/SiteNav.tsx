"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Wordmark } from "./Wordmark";
import { WalletButton } from "./WalletButton";

const LINKS = [["/", "Home"], ["/demo", "Demo"], ["/lab", "Lab"], ["/app", "App"], ["/developers", "Developers"], ["/docs", "Docs"]] as const;
const active = (p: string, h: string) => (h === "/" ? p === "/" : p === h || p.startsWith(h + "/"));

export function SiteNav() {
  const p = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  return (
    <header className="site-header">
      <div className="wrap bar">
        <Link href="/" className="brand" aria-label="Clearing home"><Wordmark /></Link>
        <nav className="capsule" aria-label="Primary">
          {LINKS.map(([h, l]) => <Link key={h} href={h} aria-current={active(p, h) ? "page" : undefined}>{l}</Link>)}
        </nav>
        <span className="spacer" />
        <span className="net-chip"><i /> Stellar Testnet only</span>
        <span className="wallet-slot"><WalletButton /></span>
        <button className="btn menu-btn" aria-expanded={open} aria-controls="mnav" onClick={() => setOpen(!open)}>{open ? "Close" : "Menu"}</button>
      </div>
      {open && (
        <div className="wrap"><nav id="mnav" className="mobile-menu" aria-label="Mobile">
          {LINKS.map(([h, l]) => <Link key={h} href={h} aria-current={active(p, h) ? "page" : undefined} onClick={() => setOpen(false)}>{l}</Link>)}
          <div style={{ padding: "8px" }}><WalletButton /></div>
        </nav></div>
      )}
    </header>
  );
}
