// Validates packed @clearing-confidential archives: manifest sanity, declared entry files exist, no workspace protocol, no secrets, WASM present and hashed.
import { readdirSync, mkdtempSync, readFileSync, existsSync, statSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os"; import { join } from "node:path";
const dir = process.argv[2]; const fails = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith(".tgz"))) {
  const out = mkdtempSync(join(tmpdir(), "arc-")); execFileSync("tar", ["-xzf", join(dir, f), "-C", out]);
  const root = join(out, "package"); const pj = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const bad = (m) => fails.push(`${f}: ${m}`);
  if (!pj.name.startsWith("@clearing-confidential/")) bad(`unexpected name ${pj.name}`);
  if (pj.license !== "MIT") bad("license must be MIT");
  if (pj.private) bad("private flag set");
  for (const sect of ["dependencies", "peerDependencies", "optionalDependencies"]) for (const [k, v] of Object.entries(pj[sect] ?? {})) if (String(v).startsWith("workspace:") || String(v).startsWith("file:")) bad(`${sect}.${k} = ${v}`);
  const entries = new Set([pj.main, pj.module, pj.types, ...(pj.bin ? Object.values(pj.bin) : [])].filter(Boolean));
  const walk = (x) => typeof x === "string" ? entries.add(x) : x && typeof x === "object" && Object.values(x).forEach(walk); walk(pj.exports);
  for (const e of entries) if (!existsSync(join(root, e))) bad(`declared entry missing: ${e}`);
  if (pj.bin) for (const b of Object.values(pj.bin)) { if (!readFileSync(join(root, b), "utf8").startsWith("#!/usr/bin/env node")) bad(`bin ${b} lacks shebang`); }
  if (pj.name.endsWith("/optimizer")) { const w = join(root, "clearing_optimizer.wasm"); if (!existsSync(w)) bad("WASM missing"); else if (!readFileSync(join(root, "clearing_optimizer.wasm.sha256"), "utf8").includes(createHash("sha256").update(readFileSync(w)).digest("hex"))) bad("WASM hash file mismatch"); }
  const g = spawnSync("grep", ["-rIEl", "npm_[A-Za-z0-9]{30,}|_authToken|BEGIN (RSA |EC )?PRIVATE KEY", root], { encoding: "utf8" });
  const text = g.status === 0 ? g.stdout.trim() : "";
  if (text) bad(`possible secret in ${text}`);
  console.log(`${f}: ${pj.name}@${pj.version} ${statSync(join(dir, f)).size} bytes ok=${!fails.some((x) => x.startsWith(f))}`);
}
if (fails.length) { console.error("ARCHIVE VALIDATION FAILED:\n- " + fails.join("\n- ")); process.exit(1); }
