import { Marked } from "marked";
import { highlight, esc } from "./highlight";

export interface Heading { id: string; text: string; depth: number }
export const slugify = (s: string) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Markdown → HTML with deep-linkable headings, highlighted copyable code, equation/diagram blocks and callouts. Content is trusted repository text. */
export function renderMarkdown(md: string): { html: string; headings: Heading[]; text: string } {
  const headings: Heading[] = []; const seen = new Map<string, number>();
  const m = new Marked({ gfm: true });
  m.use({
    renderer: {
      heading({ tokens, depth }) {
        const raw = this.parser.parseInline(tokens); const base = slugify(raw) || "section"; const n = seen.get(base) ?? 0; seen.set(base, n + 1);
        const id = n ? `${base}-${n}` : base;
        if (depth >= 2 && depth <= 3) headings.push({ id, text: raw.replace(/<[^>]+>/g, ""), depth });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${raw}</h${depth}>\n`;
      },
      code({ text, lang }) {
        const l = (lang ?? "").trim();
        if (l === "math") return `<pre class="eq" tabindex="0" aria-label="Equation">${esc(text)}</pre>\n`;
        if (l === "diagram") return `<pre class="diagram" tabindex="0" role="img" aria-label="Diagram">${esc(text)}</pre>\n`;
        return `<div class="codeblock" data-lang="${esc(l || "text")}"><div class="cb-bar"><span>${esc(l || "text")}</span><button type="button" class="copy" data-copy>Copy</button></div><pre tabindex="0"><code>${highlight(text, l)}</code></pre></div>\n`;
      },
      table(tok) {
        const head = tok.header.map((h, i) => `<th${tok.align[i] ? ` style="text-align:${tok.align[i]}"` : ""}>${this.parser.parseInline(h.tokens)}</th>`).join("");
        const rows = tok.rows.map((r) => `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join("")}</tr>`).join("");
        return `<div class="table-wrap" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
      },
      blockquote({ tokens }) {
        const inner = this.parser.parse(tokens);
        const mm = /^<p><strong>(Note|Warning|Testnet|Limitation|Security|Implemented|Not implemented)[:.]?<\/strong>/.exec(inner);
        const kind = mm ? ({ Warning: "warn", Limitation: "warn", "Not implemented": "warn", Security: "err", Testnet: "info", Note: "info", Implemented: "ok" } as Record<string, string>)[mm[1]!] : "info";
        return `<aside class="callout ${kind}">${inner}</aside>\n`;
      },
    },
  });
  const html = m.parse(md) as string;
  const text = md.replace(/```[\s\S]*?```/g, " ").replace(/[#>*_`|\[\]()]/g, " ").replace(/\s+/g, " ").trim();
  return { html, headings, text };
}
