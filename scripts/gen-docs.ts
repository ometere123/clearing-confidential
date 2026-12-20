// Generates every machine-derived documentation artefact from the real code. Nothing here is hand-maintained:
//   apps/web/content/generated/{api,contract,sdk,cli,types}.json   consumed by the /developers portal
//   apps/web/public/spec/{openapi.json,contract-spec.json,...}      downloadable specifications
// Run: pnpm exec tsx scripts/gen-docs.ts [--capture]   (--capture re-runs the API test chain to refresh real request/response examples)
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import ts from "typescript";
import { z } from "zod";
import { contract } from "@stellar/stellar-sdk";
import { ENDPOINTS, ERROR_CODES, TAGS, type Ep } from "../apps/api/src/api-spec";

const ROOT = path.resolve(import.meta.dirname, "..");
const GEN = `${ROOT}/apps/web/content/generated`, SPEC = `${ROOT}/apps/web/public/spec`;
fs.mkdirSync(GEN, { recursive: true }); fs.mkdirSync(SPEC, { recursive: true });
const rd = (p: string) => fs.readFileSync(`${ROOT}/${p}`, "utf8");
const wr = (p: string, o: unknown) => fs.writeFileSync(p, JSON.stringify(o, null, 2) + "\n");
const sha = execSync("git rev-parse HEAD", { cwd: ROOT }).toString().trim();
const REPO = "https://github.com/ometere123/clearing-confidential/blob/work";

// ------------------------------------------------------------------ captures (real exchanges)
if (process.argv.includes("--capture")) {
  const out = execSync("npx vitest run test/docs-capture.test.ts --silent=false --reporter=default", { cwd: `${ROOT}/apps/api`, maxBuffer: 1 << 28 }).toString();
  const caps = out.split("\n").filter((l) => l.includes("@@CAP@@")).map((l) => JSON.parse(l.slice(l.indexOf("@@CAP@@") + 7)));
  // stable labels instead of random ids, so examples read the same on every regeneration
  const map = new Map<string, string>(); const cnt: Record<string, number> = {};
  const norm = (s: string) => s.replace(/\b(org|inv|net|snap|prop|att)_[A-Za-z0-9]{6,}\b/g, (m) => { if (!map.has(m)) { const p = m.split("_")[0]!; cnt[p] = (cnt[p] ?? 0) + 1; map.set(m, `${p}_example${cnt[p]}`); } return map.get(m)!; });
  const stable = caps.map((c: any) => JSON.parse(norm(JSON.stringify(c))));
  wr(`${GEN}/captures.json`, { captured_from: "the Clearing Worker running in the project test harness against a deterministic test chain (addresses/ids are test values)", captures: stable });
}
const captures: Record<string, any> = Object.fromEntries((JSON.parse(rd("apps/web/content/generated/captures.json")).captures as any[]).map((c) => [c.id, c]));

// ------------------------------------------------------------------ API + OpenAPI
const appSrc = rd("apps/api/src/app.ts").split("\n");
const lineOf = (e: Ep) => {
  const m = e.method.toLowerCase(), p = e.path;
  let i = appSrc.findIndex((l) => l.includes(`app.${m}("${p}"`));
  if (i < 0 && /\/invitations\/:id\/(accept|decline)/.test(p)) i = appSrc.findIndex((l) => l.includes("app.post(`/v1/invitations/:id/${verb}`"));
  if (i < 0 && /prepare$|\/actions\/prepare/.test(p) && e.notImplemented) i = appSrc.findIndex((l) => l.includes('for (const path of ["/v1/obligations/prepare"'));
  return i < 0 ? null : i + 1;
};
const jsonSchema = (s?: z.ZodType) => (s ? (z as any).toJSONSchema(s, { unrepresentable: "any" }) : undefined);
const api = ENDPOINTS.map((e) => ({
  ...e, body: undefined, bodySchema: jsonSchema(e.body),
  fullPath: e.path, source: { file: "apps/api/src/app.ts", line: lineOf(e), url: `${REPO}/apps/api/src/app.ts#L${lineOf(e) ?? 1}` },
  capture: captures[e.id] ?? null,
}));
wr(`${GEN}/api.json`, { tags: TAGS, errors: ERROR_CODES, endpoints: api, rateLimitNote: "Rate limits are per client IP in fixed one-minute windows, counted in D1; a limited call returns 429 RATE_LIMITED with details.retry_after_s." });

const parameters = (e: Ep) => [
  ...Object.entries(e.pathParams ?? {}).map(([name, description]) => ({ name, in: "path", required: true, description, schema: { type: "string" } })),
  ...(e.query ?? []).map((q) => ({ name: q.name, in: "query", required: !q.optional, description: q.description, schema: { type: q.type === "integer" ? "integer" : "string" } })),
  ...(e.idempotency === "required" ? [{ name: "Idempotency-Key", in: "header", required: true, description: "8–128 chars of [A-Za-z0-9_.:-]. Same key + same request replays the stored outcome.", schema: { type: "string", minLength: 8, maxLength: 128 } }] : []),
  ...(e.auth !== "none" && e.method !== "GET" ? [{ name: "x-csrf-token", in: "header", required: true, description: "CSRF token from POST /v1/session/verify.", schema: { type: "string" } }] : []),
];
const respSchema = (e: Ep) => { const props: Record<string, unknown> = {}; for (const f of e.response) props[f.name.replace(/\[\]$/, "")] = { description: f.description }; return { type: "object", properties: props }; };
const openapi = {
  openapi: "3.1.0",
  info: { title: "Clearing Confidential API", version: "v1", description: "Inherited Standard-mode API and experimental Clearing Confidential extension. **Stellar Testnet only.** No hosted CCC settlement API or confidential settlement deployment is currently configured. Generated from the local Worker route registry and zod validation schemas.\n\nAuthentication: sign a challenge with a Stellar key (POST /v1/session/challenge → /v1/session/verify) to receive an httpOnly cookie session plus a CSRF token. There are no API keys.", license: { name: "MIT", identifier: "MIT" } },
  servers: [{ url: "http://localhost:8787", description: "Local Clearing Confidential Worker with Stellar Testnet RPC" }, { url: "http://localhost:3000", description: "Local web app's same-origin rewrite when configured" }],
  tags: Object.entries(TAGS).map(([name, description]) => ({ name, description })),
  components: { securitySchemes: { clearingSession: { type: "apiKey", in: "cookie", name: "clearing_session", description: "httpOnly cookie issued by POST /v1/session/verify; mutations also need x-csrf-token." } },
    schemas: { Error: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string", enum: ERROR_CODES.map((x) => x[0]) }, message: { type: "string" }, details: {} } } } } } },
  paths: {} as Record<string, any>,
};
for (const e of ENDPOINTS) {
  const p = e.path.replace(/:(\w+)/g, "{$1}"); (openapi.paths[p] ??= {});
  const cap = captures[e.id];
  openapi.paths[p][e.method.toLowerCase()] = {
    operationId: e.id, tags: [e.tag], summary: e.summary, description: `${e.description}\n\n**Side effects:** ${e.effects}\n\n**Retry:** ${e.retry}\n\n**Security:** ${e.security}`,
    ...(e.auth !== "none" ? { security: [{ clearingSession: [] }] } : { security: [] }),
    ...(e.role ? { "x-required-role": e.role } : {}), ...(e.rate ? { "x-rate-limit": `${e.rate.max} per ${e.rate.window_s}s per IP` } : {}), "x-idempotency": e.idempotency,
    ...(e.notImplemented ? { "x-implemented": false } : {}),
    parameters: parameters(e),
    ...(e.body ? { requestBody: { required: true, content: { "application/json": { schema: jsonSchema(e.body), ...(cap?.request !== undefined ? { example: cap.request } : {}) } } } } : {}),
    responses: {
      [String(e.success)]: { description: "Success", content: { "application/json": { schema: respSchema(e), ...(cap && cap.status === e.success ? { example: cap.response } : {}) } } },
      ...Object.fromEntries([...new Set(e.errors.map(([c]) => c))].map((c) => { const st = ERROR_CODES.find((x) => x[0] === c)![1]; return [String(st), { description: e.errors.filter(([k]) => k === c).map(([, w]) => `${c}: ${w}`).join("; "), content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } }]; })),
    },
  };
}
wr(`${SPEC}/openapi.json`, openapi);

// ------------------------------------------------------------------ Soroban contract (from the compiled spec, not from prose)
(async () => {
  const wasm = fs.readFileSync(`${ROOT}/target/wasm32v1-none/release/clearing.wasm`);
  const spec: any = await contract.Spec.fromWasm(wasm);
  const g = (o: any, a: string, b: string) => o[a] ?? o[b];
  const T = (t: any): string => t == null ? "void" : typeof t === "string" ? t : t.udt ? t.udt.name : t.vec ? `Vec<${T(g(t.vec, "elementType", "element_type"))}>` : t.option ? `Option<${T(g(t.option, "valueType", "value_type"))}>` : t.result ? `Result<${T(g(t.result, "okType", "ok_type"))}, ${T(g(t.result, "errorType", "error_type"))}>` : t.map ? `Map<${T(g(t.map, "keyType", "key_type"))}, ${T(g(t.map, "valueType", "value_type"))}>` : t.tuple ? `(${g(t.tuple, "valueTypes", "value_types").map(T).join(", ")})` : (t.bytesN ?? t.bytes_n) ? `BytesN<${(t.bytesN ?? t.bytes_n).n}>` : String(JSON.stringify(t)).replace(/^"|"$/g, "");
  const lib = rd("contracts/clearing/src/lib.rs").split("\n");
  const lineFor = (name: string) => { const i = lib.findIndex((l) => new RegExp(`pub fn ${name}\\b`).test(l)); return i < 0 ? null : i + 1; };
  const entries = spec.entries as any[];
  const functions = entries.filter((e) => e.type === "scSpecEntryFunctionV0").map((e) => e.functionV0).filter((f: any) => f.name !== "__constructor" || true).map((f: any) => ({
    name: String(f.name), doc: String(f.doc ?? ""), inputs: f.inputs.map((i: any) => ({ name: String(i.name), type: T(i.type) })), output: f.outputs.length ? T(f.outputs[0]) : "void", line: lineFor(String(f.name)),
    kind: /^(get_|plan_id|derive_|obligation_id)/.test(String(f.name)) ? "read" : "write" }));
  const structs = entries.filter((e) => e.type === "scSpecEntryUdtStructV0").map((e) => e.udtStructV0).map((s: any) => ({ name: String(s.name), doc: String(s.doc ?? ""), fields: s.fields.map((x: any) => ({ name: String(x.name), type: T(x.type), doc: String(x.doc ?? "") })) }));
  const enums = entries.filter((e) => e.type === "scSpecEntryUdtEnumV0").map((e) => e.udtEnumV0).map((s: any) => ({ name: String(s.name), cases: s.cases.map((c: any) => String(c.name)) }));
  const errors = entries.filter((e) => e.type === "scSpecEntryUdtErrorEnumV0").flatMap((e) => e.udtErrorEnumV0.cases.map((c: any) => ({ name: String(c.name), code: Number(c.value), doc: String(c.doc ?? "") })));
  const events = entries.filter((e) => e.type === "scSpecEntryEventV0").map((e) => e.eventV0).map((v: any) => ({ name: String(v.name), prefixTopics: v.prefixTopics.map(String), params: v.params.map((p: any) => ({ name: String(p.name), type: T(p.type), location: p.location?.name ?? p.location })), doc: String(v.doc ?? "") }));
  const manifest = JSON.parse(rd("deployments/clearing-confidential-testnet.json"));
  const contractDoc = { wasm_sha256_of_this_build: require_sha(wasm), deployed_wasm_sha256: manifest.wasm_sha256, contract_id: manifest.contract_id, token: manifest.settlement_token_contract, functions, structs, enums, errors, events, source: `${REPO}/contracts/clearing/src/lib.rs` };
  wr(`${GEN}/contract.json`, contractDoc); wr(`${SPEC}/contract-spec.json`, contractDoc);

  // ---------------------------------------------------------------- SDK exports via the TypeScript checker
  const sdkEntries: { pkg: string; entry: string }[] = [["@clearing-confidential/sdk", "packages/sdk/src/index.ts"], ["@clearing-confidential/schema", "packages/schema/src/index.ts"], ["@clearing-confidential/verifier", "packages/verifier/src/index.ts"], ["@clearing-confidential/soroban", "packages/stellar/src/index.ts"]].map(([pkg, entry]) => ({ pkg: pkg!, entry: entry! }));
  const program = ts.createProgram(sdkEntries.map((s) => `${ROOT}/${s.entry}`), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true, strict: true, noEmit: true, types: ["node"], typeRoots: [`${ROOT}/node_modules/@types`], baseUrl: ROOT, paths: { "@clearing-confidential/*": ["packages/*/src/index.ts"] }, allowImportingTsExtensions: true });
  const checker = program.getTypeChecker();
  const kindOf = (s: ts.Symbol) => { const f = (s.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(s) : s; return f.flags & ts.SymbolFlags.Class ? "class" : f.flags & ts.SymbolFlags.Function ? "function" : f.flags & ts.SymbolFlags.Interface ? "interface" : f.flags & ts.SymbolFlags.TypeAlias ? "type" : f.flags & (ts.SymbolFlags.Variable) ? "const" : f.flags & ts.SymbolFlags.Enum ? "enum" : "other"; };
  const sig = (s: ts.Symbol, node: ts.Node) => { const t = checker.getTypeOfSymbolAtLocation(s, node); const cs = t.getCallSignatures(); return cs.length ? cs.map((c) => checker.signatureToString(c, undefined, ts.TypeFormatFlags.NoTruncation)).join("\n") : ""; };
  const doc = (s: ts.Symbol) => ts.displayPartsToString((((s.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(s) : s)).getDocumentationComment(checker));
  const packages = sdkEntries.map(({ pkg, entry }) => {
    const sf = program.getSourceFile(`${ROOT}/${entry}`)!; const mod = checker.getSymbolAtLocation(sf)!;
    const exports = checker.getExportsOfModule(mod).map((s) => {
      const real = (s.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(s) : s; const decl = real.declarations?.[0];
      const kind = kindOf(s); const item: any = { name: s.getName(), kind, doc: doc(s), signature: decl ? sig(real, decl) : "" };
      if (kind === "class" && decl) {
        const ct = checker.getDeclaredTypeOfSymbol(real);
        item.methods = ct.getProperties().filter((p) => p.declarations?.[0] && !(ts.getCombinedModifierFlags(p.declarations[0] as ts.Declaration) & ts.ModifierFlags.Private) && p.getName() !== "constructor").map((p) => {
          const cs = checker.getTypeOfSymbolAtLocation(p, decl).getCallSignatures();
          return { name: p.getName(), signature: cs.length ? cs.map((c) => checker.signatureToString(c, undefined, ts.TypeFormatFlags.NoTruncation)).join("\n") : "", doc: ts.displayPartsToString(p.getDocumentationComment(checker)) };
        });
        item.methods = item.methods.filter((m: any) => m.signature);
      }
      if (kind === "interface" && decl) item.fields = checker.getDeclaredTypeOfSymbol(real).getProperties().map((p) => ({ name: p.getName(), type: checker.typeToString(checker.getTypeOfSymbolAtLocation(p, decl), undefined, ts.TypeFormatFlags.NoTruncation), optional: !!(p.flags & ts.SymbolFlags.Optional), doc: ts.displayPartsToString(p.getDocumentationComment(checker)) }));
      return item;
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { package: pkg, entry, source: `${REPO}/${entry}`, exports };
  });
  wr(`${GEN}/sdk.json`, { packages });
  // parameter names of every ClearingClient method, so generated SDK examples can never drift from the real signatures
  const clientDecl = packages.flatMap((p: any) => p.exports).find((x: any) => x.name === "ClearingClient");
  const clientMethods: Record<string, { params: string[]; optional: string[] }> = {};
  for (const m of clientDecl?.methods ?? []) {
    const inside = /^\((.*)\):/s.exec(m.signature)?.[1] ?? "";
    const parts: string[] = []; let depth = 0, cur = "";
    for (const ch of inside) { if ("{(<[".includes(ch)) depth++; if ("})>]".includes(ch)) depth--; if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch; }
    if (cur.trim()) parts.push(cur);
    clientMethods[m.name] = { params: parts.map((x) => x.trim().split(/[?:]/)[0]!.trim()), optional: parts.filter((x) => /^\s*\w+\?/.test(x)).map((x) => x.trim().split("?")[0]!) };
  }
  wr(`${GEN}/sdk-client.json`, clientMethods);

  // ---------------------------------------------------------------- CLI commands from USAGE
  const cliSrc = rd("packages/cli/src/main.ts");
  const usage = /const USAGE = `([\s\S]*?)`;/.exec(cliSrc)![1]!;
  const cmds: { name: string; usage: string; description: string }[] = []; const lines = usage.split("\n").slice(1);
  for (let i = 0; i < lines.length; i++) {
    const m = /^  (\S+)(?: (.*?))?\s{2,}(\S.*)$/.exec(lines[i]!) ?? null;
    if (m) cmds.push({ name: m[1]!, usage: `clearing-confidential ${m[1]}${m[2] ? " " + m[2].trim() : ""}`, description: m[3]!.trim() });
    else { const m2 = /^  (\S+)(?: (.*))?$/.exec(lines[i]!); if (m2 && lines[i + 1]?.startsWith("                ")) { cmds.push({ name: m2[1]!, usage: `clearing-confidential ${m2[1]}${m2[2] ? " " + m2[2].trim() : ""}`, description: lines[i + 1]!.trim() }); i++; } }
  }
  const switchCases = [...cliSrc.matchAll(/case "([\w-]+)":/g)].map((m) => m[1]!);
  wr(`${GEN}/cli.json`, { commands: cmds, implementedCases: switchCases, source: `${REPO}/packages/cli/src/main.ts`, exitCodes: [["0", "success (verify-bundle --online: EXECUTION_VERIFIED)"], ["1", "failure or verification failed"], ["3", "verify-bundle offline: MATHEMATICALLY_VERIFIED only"]] });

  // ---------------------------------------------------------------- data types (interfaces from source)
  const typeFiles = [["packages/schema/src/index.ts", ["Snapshot", "Party", "Edge", "Transfer"]], ["packages/stellar/src/bundle.ts", ["ProofBundle", "InvoiceState", "BundleCheck"]], ["packages/stellar/src/execution.ts", ["TxEvidence"]]] as const;
  const types: any[] = [];
  for (const [file, names] of typeFiles) {
    const sf = ts.createSourceFile(file, rd(file), ts.ScriptTarget.ES2022, true);
    sf.forEachChild((n) => { if (ts.isInterfaceDeclaration(n) && (names as readonly string[]).includes(n.name.text)) types.push({ name: n.name.text, file, fields: n.members.filter(ts.isPropertySignature).map((m) => ({ name: (m.name as ts.Identifier).text, type: m.type?.getText(sf) ?? "", optional: !!m.questionToken, doc: ts.displayPartsToString(((m as any).jsDoc?.[0]?.comment ? [{ text: String((m as any).jsDoc[0].comment), kind: "text" }] : []) as any) })) }); });
  }
  wr(`${GEN}/types.json`, { types });
  // Product-specific deployment status. Upstream Clearing transactions are historical evidence and are not promoted as CCC evidence.
  wr(`${GEN}/evidence.json`, { deployment: manifest, scenarios: [] });
  fs.copyFileSync(`${ROOT}/apps/web/content/fixtures/flagship-snapshot.json`, `${SPEC}/flagship-snapshot.json`);
  fs.copyFileSync(`${ROOT}/apps/web/content/fixtures/flagship-result.json`, `${SPEC}/flagship-result.json`);
  fs.copyFileSync(`${ROOT}/deployments/clearing-confidential-testnet.json`, `${SPEC}/deployment-testnet.json`);
  fs.mkdirSync(`${SPEC}/examples`, { recursive: true });
  for (const f of fs.readdirSync(`${ROOT}/examples`)) fs.copyFileSync(`${ROOT}/examples/${f}`, `${SPEC}/examples/${f}`);
  for (const f of ["flagship-snapshot.json", "flagship-result.json"]) fs.copyFileSync(`${ROOT}/apps/web/content/fixtures/${f}`, `${ROOT}/examples/${f}`);
  for (const f of ["flagship-snapshot.json", "flagship-result.json"]) fs.copyFileSync(`${ROOT}/apps/web/content/fixtures/${f}`, `${SPEC}/examples/${f}`);
  console.log(`docs generated: ${api.length} endpoints, ${functions.length} contract functions, ${events.length} events, ${packages.reduce((a, p) => a + p.exports.length, 0)} SDK exports, ${cmds.length} CLI commands`);
})();
import { createHash } from "node:crypto";
function require_sha(b: Buffer) { return createHash("sha256").update(b).digest("hex"); }
