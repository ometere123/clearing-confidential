// Request examples are derived from the endpoint registry and a REAL captured exchange, never written by hand.
export const API_BASE = "http://localhost:8787";
export type Lang = "curl" | "typescript" | "javascript" | "python";
export const LANGS: { id: Lang; label: string; hl: string }[] = [{ id: "curl", label: "cURL", hl: "bash" }, { id: "typescript", label: "TypeScript", hl: "ts" }, { id: "javascript", label: "JavaScript", hl: "ts" }, { id: "python", label: "Python", hl: "python" }];

interface E { id: string; method: string; path: string; auth: string; idempotency: string; sdk?: string; query?: { name: string }[]; pathParams?: Record<string, string> }
const fill = (e: E, cap: any) => {
  let p = cap?.path ?? e.path;
  if (!cap) for (const k of Object.keys(e.pathParams ?? {})) p = p.replace(`:${k}`, `<${k}>`);
  return p as string;
};
import sdkClient from "../../content/generated/sdk-client.json";
const compact = (v: unknown) => JSON.stringify(v);
const pretty = (v: unknown, pad: string) => JSON.stringify(v, null, 2).split("\n").join("\n" + pad);

export function examples(e: E, cap: any | null): Record<Lang, string> {
  const path = fill(e, cap); const hasBody = e.method !== "GET" && e.method !== "DELETE" && cap?.request !== undefined;
  const session = e.auth !== "none"; const mut = e.method !== "GET";
  const idem = e.idempotency === "required" ? (cap?.idempotency_key ?? "docs-example-0001") : null;
  const body = hasBody ? cap.request : undefined;
  const bodyKind = (body as any)?.kind as string | undefined;
  // curl
  const c: string[] = [`curl -sS -X ${e.method} '${API_BASE}${path}'`];
  if (session) c.push(`  -b cookies.txt`);
  if (session && mut) c.push(`  -H 'x-csrf-token: '"$CSRF"`);
  if (idem) c.push(`  -H 'Idempotency-Key: ${idem}'`);
  if (hasBody) { c.push(`  -H 'content-type: application/json'`); c.push(`  -d '${compact(body).replace(/'/g, "'\\''")}'`); }
  const curl = (session ? `# 1) sign in once: POST /v1/session/challenge, sign, POST /v1/session/verify -c cookies.txt (see Authentication)\n# 2) export CSRF=<csrf_token from /v1/session/verify>\n` : "") + c.join(" \\\n");
  // fetch helper shared by ts/js
  const headers: string[] = [];
  if (hasBody) headers.push(`"content-type": "application/json"`);
  if (session && mut) headers.push(`"x-csrf-token": csrfToken`);
  if (idem) headers.push(`"idempotency-key": "${idem}"`);
  const init = [`method: "${e.method}"`, ...(headers.length ? [`headers: { ${headers.join(", ")} }`] : []), ...(session ? [`credentials: "include"`] : []), ...(hasBody ? [`body: JSON.stringify(${pretty(body, "      ")})`] : [])];
  const fetchBlock = (ts: boolean) => `${session && mut ? `// csrfToken comes from POST /v1/session/verify\n${ts ? "declare const csrfToken: string;\n" : ""}` : ""}const res = await fetch("${API_BASE}${path}", {\n  ${init.join(",\n  ")},\n});\nconst data${ts ? ": unknown" : ""} = await res.json();\nif (!res.ok) throw new Error(\`\${res.status} \${JSON.stringify(data)}\`);\nconsole.log(data);`;
  let typescript = fetchBlock(true);
  if (e.sdk && !session) {
    const names = e.sdk.split(" / ").map((x) => x.trim().replace("ClearingClient.", ""));
    // /v1/verify maps to two SDK methods: pick the one that matches the example body's `kind`
    const m = names.find((n) => n === (bodyKind === "receipt" ? "verifyReceipt" : "verifyCertificate")) ?? names[0]!;
    const spec = (sdkClient as Record<string, { params: string[]; optional: string[] }>)[m];
    const params = (spec?.params ?? []).filter((x) => !(spec?.optional ?? []).includes(x) || m === "events");
    const setup: string[] = [];
    if (params.includes("snapshot")) setup.push(`import { readFileSync } from "node:fs";`);
    const decl: string[] = [];
    if (params.includes("snapshot")) decl.push(`const snapshot = JSON.parse(readFileSync("flagship-snapshot.json", "utf8")); // download: /developers/downloads`);
    if (params.includes("result")) decl.push(`const result = JSON.parse(readFileSync("flagship-result.json", "utf8")); // output of client.solve(snapshot).result`);
    if (params.includes("party")) decl.push(params.includes("snapshot") ? `const party = snapshot.parties[0].address;` : `const party = "G…"; // a Stellar public key (G…)`);
    if (params.includes("caps")) decl.push(`const caps = ["0", "200000000", "400000000"]; // party's outbound cash caps, 7-decimal units`);
    if (params.includes("batchId")) decl.push(`const batchId = "<64-hex batch id from a batch_settled event>";`);
    if (params.includes("hash")) decl.push(`const hash = "<64-hex transaction hash>";`);
    const callArgs = m === "events" ? "" : params.join(", ");
    typescript = `${[...setup, `import { ClearingClient } from "@clearing-confidential/sdk";`].join("\n")}\n\nconst client = new ClearingClient({ baseUrl: "${API_BASE}" });\n${decl.join("\n")}${decl.length ? "\n" : ""}const out = await client.${m}(${callArgs});\nconsole.log(out);`;
  }
  const javascript = fetchBlock(false);
  // python
  const ph: string[] = []; if (session && mut) ph.push(`"x-csrf-token": csrf_token`); if (idem) ph.push(`"Idempotency-Key": "${idem}"`);
  const py = `import requests\n\n${session ? "s = requests.Session()  # keep the cookie from /v1/session/verify\n" : ""}${session && mut ? "# csrf_token comes from POST /v1/session/verify\n" : ""}r = ${session ? "s" : "requests"}.request(\n    "${e.method}", "${API_BASE}${path}"${ph.length ? `,\n    headers={${ph.join(", ")}}` : ""}${hasBody ? `,\n    json=${pretty(body, "    ").replace(/\btrue\b/g, "True").replace(/\bfalse\b/g, "False").replace(/\bnull\b/g, "None")}` : ""},\n    timeout=30,\n)\nr.raise_for_status()\nprint(r.json())`;
  return { curl, typescript, javascript, python: py };
}
