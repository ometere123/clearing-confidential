/**
 * Reproduce a constrained-context comparison on a public Stellar Mainnet
 * payment sample. The CSV was published by SetOff at the pinned URL below;
 * this script does not relabel observed payments as legal invoices.
 *
 * Usage:
 *   curl -L 'https://raw.githubusercontent.com/SetOff-Org/setoff-engine/d8d3d2e25dbfd4fa84d8788c61f5fdd46e1bef82/data/mainnet-2026-10-21.csv' -o /tmp/mainnet-2026-10-21.csv
 *   node_modules/.bin/tsx scripts/mainnet-day-comparison.ts /tmp/mainnet-2026-10-21.csv
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { bundledSolver } from "../packages/optimizer/src/node";
import { verifyResult } from "../packages/verifier/src/index";
import type { Snapshot } from "../packages/schema/src/index";

const SOURCE = "https://github.com/SetOff-Org/setoff-engine/blob/d8d3d2e25dbfd4fa84d8788c61f5fdd46e1bef82/data/mainnet-2026-10-21.csv";
const EXPECTED_SHA256 = "a1655335987d09fc4ded564234cbd19458dceb5f4fa5a152e9a749dc6fae293d";
const inputPath = process.argv[2];
if (!inputPath) throw new Error("Usage: tsx scripts/mainnet-day-comparison.ts <path-to-source-csv>");
const bytes = readFileSync(inputPath);
const sha256 = createHash("sha256").update(bytes).digest("hex");
if (sha256 !== EXPECTED_SHA256) throw new Error(`Dataset sha256 mismatch: expected ${EXPECTED_SHA256}, got ${sha256}`);

const lines = bytes.toString("utf8").trim().split(/\r?\n/);
if (lines.shift() !== "id,debtor,creditor,asset,amount") throw new Error("Unexpected CSV header");
const obligations = lines.map((line, i) => {
  const [id, debtor, creditor, asset, amount, extra] = line.split(",");
  if (!id || !debtor || !creditor || !asset || !amount || extra !== undefined) throw new Error(`Malformed row ${i + 2}`);
  if (asset !== "USDC" || !/^(0|[1-9][0-9]*)$/.test(amount)) throw new Error(`Invalid asset or stroop amount in row ${i + 2}`);
  return { id, debtor, creditor, amount };
});
const parties = [...new Set(obligations.flatMap((o) => [o.debtor, o.creditor]))].sort();
const gross = obligations.reduce((n, o) => n + BigInt(o.amount), 0n);

// Bilateral comparator: for each unordered pair, offset opposite directions.
const pairNets = new Map<string, bigint>();
for (const o of obligations) {
  const [lo, hi] = [o.debtor, o.creditor].sort();
  const key = `${lo}\0${hi}`;
  const signed = o.debtor === lo ? BigInt(o.amount) : -BigInt(o.amount);
  pairNets.set(key, (pairNets.get(key) ?? 0n) + signed);
}
const bilateral = [...pairNets.values()].reduce((n, x) => n + (x < 0n ? -x : x), 0n);

// Deliberately unconstrained scenario: all observed rows are treated as
// accepted, divisible obligations in one hypothetical clearing window.
// Large headroom ensures liquidity policies do not constrain the outcome;
// this is not a claim about historical participants' actual balances.
const headroom = (gross + 1n).toString();
const snapshot: Snapshot = {
  network: "Test SDF Network ; September 2015",
  contract_id: "SAMPLE",
  token_id: "SAMPLE_USDC",
  ledger: 1,
  objective_version: 1,
  parties: parties.map((address) => ({ address, balance: headroom, reserve: "0", max_debit: headroom, min_receipt: "0", policy_version: 1 })),
  edges: obligations.map((o) => ({ id: o.id, debtor: o.debtor, creditor: o.creditor, amount: o.amount, version: 1, weight: 1, partial_allowed: true })),
};
const result = bundledSolver()(snapshot);
const certificate = verifyResult(snapshot, result);
if (!certificate.verified) throw new Error(`Clearing result did not independently verify: ${JSON.stringify(certificate)}`);
const cashMoved = BigInt(result.cash_moved);
const totalDischarged = BigInt(result.D);
const netPositions = new Map<string, bigint>(parties.map((p) => [p, 0n]));
for (const o of obligations) {
  netPositions.set(o.debtor, netPositions.get(o.debtor)! - BigInt(o.amount));
  netPositions.set(o.creditor, netPositions.get(o.creditor)! + BigInt(o.amount));
}
const multilateral = [...netPositions.values()].filter((x) => x > 0n).reduce((a, b) => a + b, 0n);
if (totalDischarged !== gross || cashMoved !== multilateral) throw new Error("Full-discharge comparator invariant failed");
const toUsdc = (n: bigint) => `${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, "0")}`;
const pct = (n: bigint) => Number((gross - n) * 1_000_000n / gross) / 10_000;
const transfers = Array.isArray(result.transfers) ? result.transfers.length : null;

console.log(JSON.stringify({
  evidence_class: "public-mainnet-payment-sample; hypothetical batch netting; not invoice obligations",
  source: SOURCE,
  sha256,
  rows: obligations.length,
  participants: parties.length,
  asset: "Circle USDC on Stellar mainnet",
  assumptions: {
    window: "all sampled 2026-10-21 UTC payments treated as one batch",
    accepted: true,
    indivisible: false,
    all_priorities_equal: true,
    liquidity_policy_headroom: headroom,
    observed_balance_data: false,
    protocol_fees_or_gas_measured: false,
  },
  outcomes: {
    gross_settlement: { stroops: gross.toString(), usdc: toUsdc(gross), transfers: obligations.length },
    bilateral_netting: { stroops: bilateral.toString(), usdc: toUsdc(bilateral), saved_percent_of_gross: pct(bilateral) },
    multilateral_netting: { stroops: multilateral.toString(), usdc: toUsdc(multilateral), saved_percent_of_gross: pct(multilateral), transfers_upper_bound: parties.length - 1 },
    clearing_exact: { status: result.status, discharged_stroops: totalDischarged.toString(), cash_moved_stroops: cashMoved.toString(), certificate_verified: certificate.verified, transfers_reported: transfers },
  },
  interpretation: "Only payments between labeled public Stellar accounts were sampled. This does not establish that the payments were linked invoices, simultaneously enforceable obligations, or available for netting. The experiment compares arithmetic settlement outcomes on equal full discharge and does not measure initial liquidity, legal discharge, counterparty consent, fees, or adoption.",
}, null, 2));
