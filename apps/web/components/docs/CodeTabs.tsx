"use client";
import { useState } from "react";
import { useLang } from "./DocsShell";
import { LANGS, type Lang } from "@/lib/docs/examples";

export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [s, setS] = useState(label);
  return <button type="button" className="copy" onClick={() => navigator.clipboard?.writeText(text).then(() => { setS("Copied"); setTimeout(() => setS(label), 1500); }, () => setS("Copy failed"))}>{s}</button>;
}
/** Language tabs whose choice is shared by every example on every page (persisted). `code` is pre-highlighted HTML per language. */
export function CodeTabs({ code, html, title }: { code: Record<Lang, string>; html: Record<Lang, string>; title?: string }) {
  const { lang, setLang } = useLang();
  return (
    <div className="codeblock tabs">
      <div className="cb-bar">
        <div role="tablist" aria-label={`${title ?? "Example"} language`}>
          {LANGS.map((l) => <button key={l.id} role="tab" id={`t-${title}-${l.id}`} aria-selected={lang === l.id} tabIndex={lang === l.id ? 0 : -1} onClick={() => setLang(l.id)}
            onKeyDown={(e) => { const i = LANGS.findIndex((x) => x.id === lang); if (e.key === "ArrowRight") setLang(LANGS[(i + 1) % LANGS.length]!.id); if (e.key === "ArrowLeft") setLang(LANGS[(i + LANGS.length - 1) % LANGS.length]!.id); }}>{l.label}</button>)}
        </div>
        <Copy text={code[lang]} />
      </div>
      <pre tabIndex={0} role="tabpanel" aria-label={`${lang} example`}><code dangerouslySetInnerHTML={{ __html: html[lang] }} /></pre>
    </div>
  );
}
