// Tiny dependency-free syntax highlighter (build-time, server-side). Tokenises comments, strings, numbers and keywords for the languages used in
// the documentation; anything else is escaped plain text.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const KW: Record<string, string> = {
  ts: "const let var function return if else for while await async import from export type interface class new throw try catch as of in extends implements true false null undefined typeof void",
  python: "def return if else elif for while import from as with class try except raise True False None in not and or lambda await async print",
  bash: "curl export cd echo npx pnpm node git if then fi for do done",
  rust: "pub fn let mut struct enum impl use mod const match if else for in return self Self true false Ok Err Some None",
  json: "true false null",
};
const ALIAS: Record<string, string> = { typescript: "ts", javascript: "ts", js: "ts", tsx: "ts", sh: "bash", shell: "bash", curl: "bash", py: "python", http: "bash" };
export function highlight(code: string, langIn: string): string {
  const lang = ALIAS[langIn] ?? langIn;
  if (!KW[lang]) return esc(code);
  const kw = new Set(KW[lang]!.split(" "));
  const cm = lang === "python" || lang === "bash" ? "#.*" : lang === "json" ? "(?!)" : "\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/";
  const re = new RegExp(`(${cm})|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d[\\d_.]*n?\\b)|([A-Za-z_][\\w]*)`, "g");
  let out = "", last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index)); last = m.index + m[0].length;
    const t = m[0];
    if (m[1]) out += `<span class="tk-c">${esc(t)}</span>`;
    else if (m[2]) out += lang === "json" && /^"[^"]*"\s*:/.test(code.slice(m.index)) ? `<span class="tk-k">${esc(t)}</span>` : `<span class="tk-s">${esc(t)}</span>`;
    else if (m[3]) out += `<span class="tk-n">${esc(t)}</span>`;
    else if (kw.has(t)) out += `<span class="tk-kw">${esc(t)}</span>`;
    else out += esc(t);
  }
  return out + esc(code.slice(last));
}
export { esc };
