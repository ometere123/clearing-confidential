import fs from "node:fs";
import path from "node:path";

export type Section = "docs" | "developers";
export interface Article { section: Section; slug: string; title: string; group: string; order: number; summary: string; body: string; version?: string }
const ROOT = path.join(process.cwd(), "content");
export const readGenerated = <T = any>(name: string): T => JSON.parse(fs.readFileSync(path.join(ROOT, "generated", `${name}.json`), "utf8"));

function parse(file: string, section: Section): Article {
  const raw = fs.readFileSync(file, "utf8");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (!m) throw new Error(`${file}: missing front matter`);
  const fm: Record<string, string> = {};
  for (const l of m[1]!.split("\n")) { const i = l.indexOf(":"); if (i > 0) fm[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^"|"$/g, ""); }
  for (const k of ["title", "group", "order", "summary"]) if (!fm[k]) throw new Error(`${file}: front matter needs ${k}`);
  return { section, slug: path.basename(file, ".md"), title: fm.title!, group: fm.group!, order: Number(fm.order), summary: fm.summary!, body: m[2]!, version: fm.version };
}
export function articles(section: Section): Article[] {
  const dir = path.join(ROOT, section);
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => parse(path.join(dir, f), section)).sort((a, b) => a.order - b.order);
}
export const article = (section: Section, slug: string) => articles(section).find((a) => a.slug === slug);

export interface NavItem { href: string; title: string; badge?: string; method?: string }
export interface NavGroup { title: string; items: NavItem[] }

export function docsNav(): NavGroup[] {
  const groups: NavGroup[] = [];
  for (const a of articles("docs")) { let g = groups.find((x) => x.title === a.group); if (!g) groups.push((g = { title: a.group, items: [] })); g.items.push({ href: `/docs/${a.slug}`, title: a.title }); }
  return groups;
}
export function developersNav(): NavGroup[] {
  const api = readGenerated("api");
  const groups: NavGroup[] = [];
  const add = (title: string, items: NavItem[]) => groups.push({ title, items });
  const arts = articles("developers");
  const byGroup = (g: string) => arts.filter((a) => a.group === g).map((a) => ({ href: `/developers/${a.slug}`, title: a.title }));
  const order: string[] = []; for (const a of arts) if (!order.includes(a.group)) order.push(a.group);
  for (const g of order) {
    if (g === "API reference") continue;
    add(g, byGroup(g));
    if (g === "Conventions") {
      add("API reference", Object.keys(api.tags).map((t) => ({ href: `/developers/api/${t.toLowerCase()}`, title: t, badge: String(api.endpoints.filter((e: any) => e.tag === t).length) })));
    }
  }
  add("Reference", [{ href: "/developers/contract", title: "Soroban contract" }, { href: "/developers/sdk", title: "SDK reference" }, { href: "/developers/cli", title: "CLI reference" }, { href: "/developers/errors", title: "Error codes" }, { href: "/developers/types", title: "Data schemas" }, { href: "/developers/downloads", title: "Downloads" }]);
  add("Interactive tools", [{ href: "/developers/playground", title: "API playground" }, { href: "/developers/verify", title: "Certificate verifier" }, { href: "/developers/deployment", title: "Deployment & evidence" }]);
  return groups;
}
export const flatten = (n: NavGroup[]) => n.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title })));
