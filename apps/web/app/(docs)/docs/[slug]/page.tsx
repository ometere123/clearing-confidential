import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArticleView } from "@/components/docs/ArticleView";
import { article, articles, docsNav } from "@/lib/docs/content";

export const dynamicParams = false;
export const generateStaticParams = () => articles("docs").map((a) => ({ slug: a.slug }));
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> { const a = article("docs", (await params).slug); return a ? { title: a.title, description: a.summary } : {}; }
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const a = article("docs", (await params).slug); if (!a) notFound();
  return <ArticleView a={a} nav={docsNav()} root={{ href: "/docs", title: "Documentation" }} />;
}
