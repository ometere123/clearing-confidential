// clearing-confidential: command-line access to the optimizer, the independent verifier, XDR inspection and receipt checks.
import { readFileSync, realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { Address, xdr } from "@stellar/stellar-sdk";
import { installProxyAwareFetch } from "./proxy-fetch";
import { Chain, ConfidentialRoundClient, CONFIDENTIAL_ROUND_INTERFACE_VERSION, TESTNET, verifyBundle, confirmExecutionOnline } from "@clearing-confidential/soroban";
import { ClearingClient, loadSolver, optimizerWasmPath, parseObligationCsv, verifyResult } from "@clearing-confidential/sdk";
import { loadReferenceCases, fixtureToSnapshot } from "@clearing-confidential/fixtures";

const DEFAULT_WASM = optimizerWasmPath();
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const out = (o: unknown) => console.log(JSON.stringify(o, null, 2));
const USAGE = `clearing-confidential <command>

  solve <snapshot.json> [--wasm file]        solve with the Rust optimizer (WASM) and independently verify the result
  verify-certificate <snapshot.json> <result.json>
                                             re-check a certificate with the independent TypeScript verifier (exit 1 if it fails)
  verify-receipt <batch_id> --api <url>      fetch and show a settlement receipt as read from Soroban by the API
  verify-bundle <bundle.json> [--online]     verify a proof bundle. Offline: MATHEMATICALLY_VERIFIED at best (exit 3). --online asks the public RPC and may return EXECUTION_VERIFIED (exit 0)
  inspect-xdr <base64> --type <T>            decode XDR (TransactionEnvelope | SorobanAuthorizationEntry | ScVal | HashIdPreimage)
  inspect-confidential-round <contract> <round-id> <source-account>
                                             read an experimental inventory round on Stellar Testnet
  import-csv <file.csv>                      validate an obligation CSV (canonical integer amounts, G… addresses)
  demo                                       run all reference fixtures end to end and print a verification table
`;

export async function run(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { online: { type: "boolean" }, wasm: { type: "string" }, api: { type: "string" }, type: { type: "string" } } });
  switch (cmd) {
    case "solve": {
      if (!positionals[0]) { console.error(USAGE); return 2; }
      const snap = read(positionals[0]);
      const result = loadSolver(values.wasm ?? DEFAULT_WASM)(snap);
      const verdict = verifyResult(snap, result);
      out({ result, verdict: { verified: verdict.verified, status: verdict.status, errors: verdict.errors } });
      return verdict.verified ? 0 : 1;
    }
    case "verify-certificate": {
      if (positionals.length < 2) { console.error(USAGE); return 2; }
      const v = verifyResult(read(positionals[0]!), read(positionals[1]!));
      out(v);
      return v.verified ? 0 : 1;
    }
    case "verify-receipt": {
      if (!positionals[0] || !values.api) { console.error(USAGE); return 2; }
      out(await new ClearingClient({ baseUrl: values.api }).verifyReceipt(positionals[0]));
      return 0;
    }
    case "verify-bundle": {
      if (!positionals[0]) { console.error(USAGE); return 2; }
      const b = read(positionals[0]) as any;
      let v = verifyBundle(b);
      if (values.online) {
        const rpcUrl = b.network === "testnet" ? "https://soroban-testnet.stellar.org" : null;
        if (!rpcUrl) { console.error(`no public RPC known for network ${b.network}`); return 2; }
        v = await confirmExecutionOnline(b, v, rpcUrl);
      }
      out(v);
      // exit 0 only for a verdict the file+chain actually support; MATHEMATICALLY_VERIFIED alone exits 3 so scripts cannot mistake it for execution proof
      return v.status === "EXECUTION_VERIFIED" ? 0 : v.status === "MATHEMATICALLY_VERIFIED" ? 3 : 1;
    }
    case "inspect-xdr": {
      if (!positionals[0] || !values.type) { console.error(USAGE); return 2; }
      const T = (xdr as any)[values.type];
      if (!T || typeof T.fromXDR !== "function") { console.error(`unknown XDR type ${values.type}`); return 2; }
      const v = T.fromXDR(positionals[0], "base64");
      out(JSON.parse(JSON.stringify(v.toXdrObject?.() ?? v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof Uint8Array ? Buffer.from(x).toString("hex") : x))));
      return 0;
    }
    case "inspect-confidential-round": {
      if (positionals.length < 3) { console.error(USAGE); return 2; }
      const [contractId, roundId, sourceAccount] = positionals;
      try { new Address(contractId!); new Address(sourceAccount!); }
      catch { console.error("contract and source-account must be valid Stellar addresses"); return 2; }
      installProxyAwareFetch();
      const rounds = new ConfidentialRoundClient(new Chain(TESTNET), contractId!);
      const [round, roots] = await Promise.all([
        rounds.getRound(sourceAccount!, roundId!),
        rounds.previewRoots(sourceAccount!, roundId!),
      ]);
      const asJson = (value: unknown): unknown => {
        if (typeof value === "bigint") return value.toString();
        if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
        if (Array.isArray(value)) return value.map(asJson);
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, asJson(child)]));
        return value;
      };
      out({ network: "stellar-testnet", interface_version: CONFIDENTIAL_ROUND_INTERFACE_VERSION, round: asJson(round), roots: asJson(roots), scope: "inventory-only; no clearing proof or asset settlement" });
      return 0;
    }
    case "import-csv": {
      if (!positionals[0]) { console.error(USAGE); return 2; }
      const r = parseObligationCsv(readFileSync(positionals[0], "utf8"));
      out(r);
      return r.errors.length ? 1 : 0;
    }
    case "demo": {
      const solve = loadSolver(values.wasm ?? DEFAULT_WASM);
      const rows = loadReferenceCases().map((c) => {
        const s = fixtureToSnapshot(c); const r = solve(s); const v = verifyResult(s, r);
        return { case: c.name, status: r.status, discharged: r.D, cash_moved: r.cash_moved, verified: v.verified };
      });
      console.table(rows);
      return rows.every((r) => r.verified) ? 0 : 1;
    }
    default: console.error(USAGE); return cmd ? 2 : 0;
  }
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) run(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
