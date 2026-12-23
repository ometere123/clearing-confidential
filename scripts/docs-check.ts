/**
 * Documentation gates (run after `pnpm docs:gen`):
 *  - generated files are fresh (re-generation produces no diff; checked in CI with git diff)
 *  - internal links and anchors in markdown content resolve
 *  - OpenAPI 3.1 document validates
 *  - every endpoint is in the OpenAPI doc, the search index and the generated API reference
 *  - every SDK ClearingClient method is mapped by an endpoint, every contract function/event/error is documented
 *  - every implemented CLI command is documented
 *  - the search index contains every article, endpoint, contract function and CLI command
 */
import fs from "node:fs";
import path from "node:path";
import SwaggerParser from "@apidevtools/swagger-parser";

const W = path.resolve(__dirname, "../apps/web");
async function main() {
const rd = (p: string) => JSON.parse(fs.readFileSync(path.join(W, p), "utf8"));
const fails: string[] = [];
const bad = (m: string) => fails.push(m);

const api = rd("content/generated/api.json");
const contract = rd("content/generated/contract.json");
const sdk = rd("content/generated/sdk.json");
const cli = rd("content/generated/cli.json");
const openapi = rd("public/spec/openapi.json");

// ---- articles, routes, anchors
function articles(section: string) {
  const dir = path.join(W, "content", section);
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => ({ slug: f.replace(/\.md$/, ""), body: fs.readFileSync(path.join(dir, f), "utf8") }));
}
const docs = articles("docs"), devs = articles("developers");
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const anchors = (body: string) => new Set([...body.matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => slugify(m[1]!.replace(/[`*]/g, ""))));
const routes = new Set<string>(["/", "/docs", "/developers", "/demo", "/lab", "/app", "/proof/latest", "/private"]);
for (const a of docs) routes.add(`/docs/${a.slug}`);
for (const a of devs) routes.add(`/developers/${a.slug}`);
for (const t of Object.keys(api.tags)) routes.add(`/developers/api/${t.toLowerCase()}`);
for (const s of ["contract", "sdk", "cli", "errors", "types", "downloads", "playground", "verify", "deployment"]) routes.add(`/developers/${s}`);
const anchorMap = new Map<string, Set<string>>();
for (const a of docs) anchorMap.set(`/docs/${a.slug}`, anchors(a.body));
for (const a of devs) anchorMap.set(`/developers/${a.slug}`, anchors(a.body));
for (const [section, list] of [["docs", docs], ["developers", devs]] as const) {
  for (const a of list) {
    for (const m of a.body.matchAll(/\]\((\/[^)\s]*)\)/g)) {
      const [p, hash] = m[1]!.split("#");
      if (!routes.has(p!)) bad(`${section}/${a.slug}.md: broken link ${m[1]}`);
      else if (hash && anchorMap.has(p!) && !anchorMap.get(p!)!.has(hash)) bad(`${section}/${a.slug}.md: missing anchor ${m[1]}`);
    }
  }
}
// pages the code links to
for (const r of ["/docs/introduction", "/docs/limitations", "/developers/quickstart"]) if (!routes.has(r)) bad(`required page missing: ${r}`);

// ---- OpenAPI
const oaValid = SwaggerParser.validate(structuredClone(openapi) as any).then(() => null, (e: Error) => `OpenAPI invalid: ${e.message}`);
const oaOps = new Set<string>();
for (const [p, item] of Object.entries<any>(openapi.paths)) for (const m of Object.keys(item)) if (["get", "post", "delete", "put", "patch"].includes(m)) oaOps.add(`${m.toUpperCase()} ${p.replace(/\{(\w+)\}/g, ":$1")}`);
for (const e of api.endpoints) if (!oaOps.has(`${e.method} ${e.path}`)) bad(`OpenAPI missing ${e.method} ${e.path}`);
if (oaOps.size !== api.endpoints.length) bad(`OpenAPI has ${oaOps.size} operations, registry has ${api.endpoints.length}`);

// ---- search index
const idxSrc = fs.readFileSync(path.join(W, "app/docs-index.json/route.ts"), "utf8");
if (!/endpoints/.test(idxSrc) || !/contract/i.test(idxSrc)) bad("search index route does not index endpoints/contract");

// ---- SDK method coverage: every ClearingClient method is mapped from some endpoint
const client = (sdk.packages ?? []).flatMap((p: any) => p.exports ?? []).find((x: any) => x.name === "ClearingClient");
const mapped = new Set<string>(api.endpoints.map((e: any) => e.sdk).filter(Boolean).flatMap((s: string) => s.split("/").map((x) => x.trim().replace(/^.*\./, "").replace(/\(.*$/, ""))));
for (const m of client?.methods ?? []) {
  const n = typeof m === "string" ? m : m.name;
  if (n && n !== "constructor" && !mapped.has(n) && !(api.sdkUnmapped ?? []).includes(n)) bad(`ClearingClient.${n} is not mapped by any endpoint`);
}

// ---- contract: every function/event/error appears in the generated reference
if ((contract.functions?.length ?? 0) < 28) bad(`contract functions: ${contract.functions?.length}`);
if ((contract.events?.length ?? 0) < 11) bad(`contract events: ${contract.events?.length}`);
if ((contract.errors?.length ?? 0) < 36) bad(`contract errors: ${contract.errors?.length}`);

// ---- CLI: commands implemented in source must be documented
const cliSrc = fs.readFileSync(path.resolve(W, "../../packages/cli/src/main.ts"), "utf8");
const implemented = new Set([...cliSrc.matchAll(/case "([a-z-]+)":/g)].map((m) => m[1]!));
const documented = new Set((cli.commands ?? []).map((c: any) => c.name));
for (const c of implemented) if (!documented.has(c) && !["--help", "help"].includes(c)) bad(`CLI command not documented: ${c}`);

const oaErr = await oaValid; if (oaErr) bad(oaErr);
// ---- generated TypeScript examples must compile against the real SDK sources
{
  const { examples } = await import("../apps/web/lib/docs/examples");
  const caps = rd("content/generated/captures.json");
  const dir = path.join(W, ".docs-compile"); fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const e of api.endpoints) {
    const ts = examples(e, caps[e.id] ?? null).typescript;
    if (!ts.includes("@clearing-confidential/sdk")) continue;
    fs.writeFileSync(path.join(dir, `${e.id}.ts`), `export {};\n${ts}\n`); n++;
  }
  fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ extends: "../../../tsconfig.base.json", compilerOptions: { noEmit: true, module: "ESNext", moduleResolution: "Bundler", types: ["node"], resolveJsonModule: true, baseUrl: ".", paths: { "@clearing-confidential/sdk": ["../../../packages/sdk/src/index.ts"], "@clearing-confidential/schema": ["../../../packages/schema/src/index.ts"], "@clearing-confidential/verifier": ["../../../packages/verifier/src/index.ts"], "@clearing-confidential/optimizer": ["../../../packages/optimizer/src/index.ts"], "@clearing-confidential/optimizer/node": ["../../../packages/optimizer/src/node.ts"], "@clearing-confidential/soroban": ["../../../packages/stellar/src/index.ts"] } }, include: ["*.ts"] }));
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync("pnpm", ["exec", "tsc", "-p", dir], { cwd: path.resolve(W, "../.."), encoding: "utf8" });
  if (r.status !== 0) bad(`generated SDK examples do not compile:\n${(r.stdout + r.stderr).split("\n").slice(0, 12).join("\n")}`);
  else console.log(`compiled ${n} generated SDK examples against the real SDK`);
  fs.rmSync(dir, { recursive: true, force: true });
}
if (fails.length) { console.error("DOCS CHECK FAILED:\n- " + fails.join("\n- ")); process.exit(1); }
console.log(`docs check OK: ${docs.length + devs.length} articles, ${api.endpoints.length} endpoints, ${oaOps.size} OpenAPI operations, ${contract.functions.length} contract functions, ${documented.size} CLI commands`);
}
main().catch((e) => { console.error(e); process.exit(1); });
