import Link from "next/link";
import type { Article, NavGroup } from "@/lib/docs/content";
import { renderMarkdown } from "@/lib/docs/md";
import { Crumbs, PrevNext, Toc } from "./PageNav";

export function ArticleView({ a, nav, root }: { a: Article; nav: NavGroup[]; root: { href: string; title: string } }) {
  const { html, headings } = renderMarkdown(a.body);
  return (
    <div className="dx-article">
      <article className="dx-content">
        <Crumbs nav={nav} root={root} />
        <div className="dx-titlerow"><h1>{a.title}</h1><span className="chip info">{a.version ?? "v1 · Testnet"}</span></div>
        <p className="dx-lede">{a.summary}</p>
        <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
        <p className="label small" style={{ marginTop: 28 }}>Found an error? <a href={`https://github.com/ometere123/clearing-confidential/blob/work/apps/web/content/${a.section}/${a.slug}.md`}>Edit this page on GitHub</a> · <Link href={a.section === "docs" ? "/developers" : "/docs"}>{a.section === "docs" ? "Developer reference →" : "Product documentation →"}</Link></p>
        <PrevNext nav={nav} />
      </article>
      <Toc headings={headings} />
    </div>
  );
}
export function RefPage({ title, summary, nav, root, children, toc }: { title: string; summary: string; nav: NavGroup[]; root: { href: string; title: string }; children: React.ReactNode; toc?: { id: string; text: string; depth: number }[] }) {
  return (
    <div className="dx-article wide">
      <article className="dx-content wide">
        <Crumbs nav={nav} root={root} />
        <div className="dx-titlerow"><h1>{title}</h1><span className="chip info">API v1</span></div>
        <p className="dx-lede">{summary}</p>
        {children}
        <PrevNext nav={nav} />
      </article>
      {toc && <Toc headings={toc} />}
    </div>
  );
}
