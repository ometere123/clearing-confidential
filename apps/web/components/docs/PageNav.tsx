"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { NavGroup } from "@/lib/docs/content";

export function Crumbs({ nav, root }: { nav: NavGroup[]; root: { href: string; title: string } }) {
  const p = usePathname() ?? ""; const g = nav.find((x) => x.items.some((i) => i.href === p)); const it = g?.items.find((i) => i.href === p);
  return <nav className="dx-crumbs" aria-label="Breadcrumb"><Link href={root.href}>{root.title}</Link>{g && <><span aria-hidden="true">/</span><span>{g.title}</span></>}{it && <><span aria-hidden="true">/</span><span aria-current="page">{it.title}</span></>}</nav>;
}
export function PrevNext({ nav }: { nav: NavGroup[] }) {
  const p = usePathname() ?? ""; const flat = nav.flatMap((g) => g.items); const i = flat.findIndex((x) => x.href === p);
  if (i < 0) return null; const prev = flat[i - 1], next = flat[i + 1];
  return <nav className="dx-prevnext" aria-label="Previous and next">{prev ? <Link href={prev.href} rel="prev"><small>Previous</small>{prev.title}</Link> : <span />}{next ? <Link href={next.href} rel="next" style={{ textAlign: "right" }}><small>Next</small>{next.title}</Link> : <span />}</nav>;
}
/** "On this page" with active-section highlighting. */
export function Toc({ headings }: { headings: { id: string; text: string; depth: number }[] }) {
  const [active, setActive] = useState(headings[0]?.id ?? "");
  useEffect(() => {
    if (!headings.length) return;
    const els = headings.map((h) => document.getElementById(h.id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver((es) => { const v = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]; if (v) setActive(v.target.id); }, { rootMargin: "-80px 0px -65% 0px" });
    els.forEach((e) => io.observe(e)); return () => io.disconnect();
  }, [headings]);
  if (!headings.length) return null;
  return <aside className="dx-toc" aria-label="On this page"><b>On this page</b><ul>{headings.map((h) => <li key={h.id} className={`d${h.depth}`}><a href={`#${h.id}`} aria-current={active === h.id ? "location" : undefined}>{h.text}</a></li>)}</ul></aside>;
}
