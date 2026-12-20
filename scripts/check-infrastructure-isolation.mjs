import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const roots = [".github/workflows", "apps/api", "apps/web/app", "apps/web/components", "apps/web/content", "apps/web/lib", "apps/web/public", "packages", "deployments", ".env.example", "package.json", "README.md"];
const extensions = new Set([".ts", ".tsx", ".js", ".mjs", ".json", ".jsonc", ".yml", ".yaml", ".md", ".html", ".txt"]);
const forbidden = [
  ["standard Clearing Worker", /clearing-api\.delealufejoel\.workers\.dev/i],
  ["standard Clearing Vercel host", /clearing-web\.vercel\.app/i],
  ["standard Clearing primary contract", /CBYTDWS4P7RJR73UTXCF23FZ5HESZIQ7HG655Z3RWJZ2ODQABTQGBTSW/],
  ["standard Clearing settlement token", /CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA/],
  ["standard Clearing sandbox contract", /CAVLOS45PYAXMLD4ACFPEQEF47QL5XL3E5BO2JVZZGLUXSMH4SKMGMMA/],
  ["standard Clearing sandbox token", /CDKZBYEH5Z6MYPUEORZC6WQIPYODL5HPNQL2TVBMLL4EYKHZYWXGPRBN/],
  ["standard Clearing flagship contract", /CAAW5J4DTVVHKRREPLUTANCPYGDLBJ2CKIE525SGEBD2MN5PSE3XAGLB/],
  ["standard Clearing flagship token", /CB46X6Y6IB3AUN6QZJEW5JUU7EOXNJ6QOKSBRUIGLJX2ZMBVDZ3UYBIP/],
  ["standard Clearing flagship participant A", /GAHA6OIPZEYWLSO6JSXJWTGBXNIEJIMD2FLJN5YKBBCRNIDPSR2A7LPA/],
  ["standard Clearing flagship participant B", /GBSJJ5CU67DHDDONNIUXNYKH7QQNXRPL23PDMIK2PRK2XKLXNWC6JCE4/],
  ["standard Clearing flagship participant C", /GA2HKCNP3C4FXOWXNABW5IIOIXD34IUDEW7SEXFQW2IYOFLSOJPYLULU/],
  ["standard Clearing D1 id", /(?:22acb1a9-b65a-4b5d-a184-daede64f2db9|650cc433-ba03-4e83-ab80-241e31edc7d6)/i],
  ["standard package namespace", /@clearing-stellar\//],
  ["standard internal package namespace", /@clearing\//],
];
const files = [];
function walk(path) {
  let entries;
  try { entries = readdirSync(path, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = join(path, e.name);
    if (e.isDirectory()) {
      if (["node_modules", ".next", ".git", ".wrangler", "evidence", "upstream-clearing", "test", "tests", "fixtures", "data"].includes(e.name)) continue;
      walk(full);
    } else if (extensions.has(full.slice(full.lastIndexOf(".")))) files.push(full);
  }
}
for (const root of roots) {
  try { if (readFileSync(root).length >= 0) { files.push(root); continue; } } catch {}
  walk(root);
}

const failures = [];
for (const file of new Set(files)) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { continue; }
  for (const [label, pattern] of forbidden) if (pattern.test(text)) failures.push(`${label}: ${relative(process.cwd(), file)}`);
}
const wrangler = readFileSync("apps/api/wrangler.jsonc", "utf8");
if (!/"name"\s*:\s*"clearing-confidential-api"/.test(wrangler)) failures.push("Worker name is not product-specific: apps/api/wrangler.jsonc");
if (!/"database_name"\s*:\s*"clearing-confidential"/.test(wrangler)) failures.push("D1 name is not product-specific: apps/api/wrangler.jsonc");
if (!/"database_id"\s*:\s*"e988dd2b-e849-4a14-890e-69112d8921df"/.test(wrangler)) failures.push("D1 binding is not the independent Clearing Confidential database: apps/api/wrangler.jsonc");
if (!/"status"\s*:\s*"not_deployed"/.test(readFileSync("deployments/clearing-confidential-testnet.json", "utf8"))) failures.push("settlement manifest must remain not_deployed until independent settlement infrastructure exists");
if (failures.length) {
  console.error("Infrastructure isolation check failed:\n- " + [...new Set(failures)].join("\n- "));
  process.exit(1);
}
console.log(`Infrastructure isolation check passed across ${new Set(files).size} active source/config files.`);
