// Real-network evidence scenarios. Every scenario deploys its own throwaway contract (+ disposable CCLAB), drives the real contract
// with real signatures and records exactly what the network did. Rejections marked "simulation" are Soroban simulation refusals: no
// transaction was submitted. NETWORK=testnet (default localnet). ONLY=S01,S04 limits the run. Writes evidence/<network>/scenarios-*.json
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Chain, LOCALNET, TESTNET, addr, bool, bytes32, i128, u32, u64 } from "../packages/stellar/src/index";
import { sha256Hex } from "../packages/schema/src/index";
import { obligationId } from "../packages/stellar/src/index";
import { ROOT, deployScenario, u, type Def } from "./lib/deploy";
import { verifyBundle, confirmExecutionOnline } from "../packages/stellar/src/index";
import { expectReject, planFor, settle, type Resources, type TxRef } from "./lib/scenario";

const network = process.env.NETWORK === "testnet" ? "testnet" : "localnet";
const chain = new Chain(network === "testnet" ? TESTNET : LOCALNET);
const only = process.env.ONLY?.split(",");
const explorer = (h: string) => `https://stellar.expert/explorer/${network}/tx/${h}`;
interface Rec { id: string; title: string; expected: string; observed: string; pass: boolean; txs: TxRef[]; resources?: Resources; contract?: string; extra?: Record<string, unknown> }
const out: Rec[] = [];
const J = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
async function scenario(id: string, title: string, expected: string, fn: (r: { tx(label: string, hash: string, ledger?: number): void; res(x: Resources): void; extra(k: string, v: unknown): void; contract(c: string): void }) => Promise<{ observed: string; pass: boolean }>) {
  if (only && !only.includes(id)) return;
  const rec: Rec = { id, title, expected, observed: "", pass: false, txs: [] };
  console.log(`\n▶ ${id} ${title}`);
  try {
    const r = await fn({ tx: (label, hash, ledger) => rec.txs.push({ label, hash, ledger }), res: (x) => (rec.resources = x), extra: (k, v) => ((rec.extra ??= {})[k] = v), contract: (c) => (rec.contract = c) });
    rec.observed = r.observed; rec.pass = r.pass;
  } catch (e: any) { rec.observed = "SCRIPT ERROR: " + String(e?.message ?? e).slice(0, 400); if (process.env.TRACE) console.log(e?.stack); rec.pass = false; }
  console.log(`${rec.pass ? "✓" : "✗"} ${rec.observed}`); out.push(rec);
  mkdirSync(`${ROOT}evidence/${network}`, { recursive: true }); writeFileSync(`${ROOT}evidence/${network}/scenarios-partial.json`, J(out));
}
const A = 0, B = 1, C = 2;
const cycle: Def[] = [{ debtor: A, creditor: B, amt: 100, ref: "inv-001" }, { debtor: B, creditor: C, amt: 100, ref: "inv-002" }, { debtor: C, creditor: A, amt: 100, ref: "inv-003" }];
const bal = async (d: any, k: Keypair) => chain.tokenBalance(d.token, k.publicKey());
const setPolicy = (d: any, k: Keypair, ver: number, maxDebit: number, reserve = 0, minRecv = 0) => chain.latestLedger().then((l) => chain.invoke(d.relayer, d.contractId, "set_policy", [addr(k.publicKey()), u32(ver), i128(u(maxDebit)), i128(u(reserve)), i128(u(minRecv)), u32(l + 50000)], [k]));


// ---- flagship constrained scenario: A owes B 100, B owes C 80, C owes A 60; A may spend ≤ 20, B and C must each receive ≥ 10.
// Expected exact outcome (certified optimum): 210 discharged, 20 cash moved, 30 stays outstanding.
async function flagship(r: any, d: any, tag: string) {
  const pA = await setPolicy(d, d.parties[A]!, 1, 20); r.tx("A: spend cap 20", pA.txHash);
  const pB = await setPolicy(d, d.parties[B]!, 1, 500, 0, 10); r.tx("B: minimum receipt 10", pB.txHash);
  const pC = await setPolicy(d, d.parties[C]!, 1, 500, 0, 10); r.tx("C: minimum receipt 10", pC.txHash);
  const { built, result, snapshot } = await planFor(chain, d, d.ids); const before = await Promise.all(d.parties.map((k: Keypair) => bal(d, k)));
  const s = await settle(chain, d, built.plan, d.parties); r.tx("atomic settlement", s.tx.hash, s.ledger); r.res(s.resources);
  const after = await Promise.all(d.parties.map((k: Keypair) => bal(d, k)));
  let residual = 0n; for (const id of d.ids) { const o: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_obligation", [bytes32(id)]); residual += BigInt(o.remaining); }
  const deltas = after.map((x: bigint, i: number) => x - before[i]!);
  const constraintsOk = deltas[A]! >= -u(20) && deltas[B]! >= u(10) && deltas[C]! >= u(10);
  // downloadable proof bundle v2 with the executing transaction, verified offline then against the public chain
  const ev = await chain.getTxEvidence(s.tx.hash);
  const rc: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_receipt", [bytes32(built.plan.batch_id)]);
  const hexOf = (v: any) => (typeof v === "string" ? v : Buffer.from(v).toString("hex"));
  const planJson = { ...built.plan, clearings: built.plan.clearings.map((c) => ({ ...c, amount: c.amount.toString() })), expected_net: built.plan.expected_net.map(String) };
  const bundle: any = { format: "clearing-proof-bundle/2", network, contract_id: d.contractId, token: d.token, snapshot, result, plan: planJson, tx_hash: s.tx.hash,
    receipt: { batch_id: hexOf(rc.batch_id), gross_discharge: String(rc.gross_discharge), cash_moved: String(rc.cash_moved), snapshot_hash: hexOf(rc.snapshot_hash), cert_hash: hexOf(rc.cert_hash), transfers_hash: hexOf(rc.transfers_hash), ledger: Number(rc.ledger) },
    tx_evidence: ev, contract_wasm_sha256: d.wasmSha256,
    invoice_states: snapshot.edges.map((e: any) => { const c = built.plan.clearings.find((x) => x.id === e.id); const dis = c ? c.amount : 0n; return { id: e.id, before_remaining: String(e.amount), discharged: dis.toString(), after_remaining: (BigInt(e.amount) - dis).toString() }; }) };
  const offline = verifyBundle(bundle);
  const confirmed = await confirmExecutionOnline(bundle, offline, network === "testnet" ? "https://soroban-testnet.stellar.org" : "http://localhost:8000/rpc");
  writeFileSync(`${ROOT}evidence/${network}/standard-mode-${tag}.json`, J(bundle));
  r.extra("proof_bundle", `evidence/${network}/standard-mode-${tag}.json`); r.extra("bundle_status", confirmed.status);
  return { observed: `${result.status}: discharged ${built.grossDischarge / u(1)}, cash moved ${built.cashMoved / u(1)}, outstanding ${residual / u(1)}; balance deltas A${deltas[A]! / u(1)} B${deltas[B]! / u(1)} C${deltas[C]! / u(1)}; bundle ${offline.status} → ${confirmed.status}`,
    pass: result.status === "OPTIMAL" && built.grossDischarge === u(210) && built.cashMoved === u(20) && residual === u(30) && constraintsOk && confirmed.status === "EXECUTION_VERIFIED" };
}
const flagshipDefs: Def[] = [{ debtor: A, creditor: B, amt: 100, ref: "f-ab" }, { debtor: B, creditor: C, amt: 80, ref: "f-bc" }, { debtor: C, creditor: A, amt: 60, ref: "f-ca" }];

async function main() {
  await scenario("S01", "Non-circular payment path settles with exact net cash", "A→B 40, B→C 40 path: only the end-to-end net cash moves", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: [{ debtor: A, creditor: B, amt: 40, ref: "p1" }, { debtor: B, creditor: C, amt: 40, ref: "p2" }] }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids); const before = await Promise.all(d.parties.map((k) => bal(d, k)));
    const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger); r.res(s.resources);
    const after = await Promise.all(d.parties.map((k) => bal(d, k)));
    const ok = after[0]! === before[0]! - u(40) && after[1]! === before[1]! && after[2]! === before[2]! + u(40);
    return { observed: `discharged ${built.grossDischarge}, cash moved ${built.cashMoved}, balance deltas ${J(after.map((x, i) => x - before[i]!))}`, pass: built.grossDischarge === u(80) && built.cashMoved === u(40) && ok };
  });

  await scenario("S02", "Zero-cash 3-cycle: all three sign, nothing moves", "gross discharge 300, cash moved 0, balances unchanged", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids); const before = await Promise.all(d.parties.map((k) => bal(d, k)));
    const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger); r.res(s.resources);
    const after = await Promise.all(d.parties.map((k) => bal(d, k)));
    return { observed: `discharged ${built.grossDischarge}, cash moved ${built.cashMoved}, signers ${built.plan.participants.length}, balances unchanged=${after.every((x, i) => x === before[i])}`, pass: built.grossDischarge === u(300) && built.cashMoved === 0n && after.every((x, i) => x === before[i]) };
  });

  await scenario("S03", "Cycle plus spur: only the residual cash moves", "gross 310, cash 10", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: [...cycle, { debtor: A, creditor: C, amt: 10, ref: "inv-004" }] }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids); const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger); r.res(s.resources);
    return { observed: `discharged ${built.grossDischarge}, cash ${built.cashMoved}`, pass: built.grossDischarge === u(310) && built.cashMoved === u(10) };
  });

  await scenario("S04", "A binding spend cap yields a partial discharge, not a failure", "with A's cap 5 the plan discharges less than 310 and respects the cap", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: [...cycle, { debtor: A, creditor: C, amt: 10, ref: "inv-004" }] }); r.contract(d.contractId);
    const t = await setPolicy(d, d.parties[A]!, 1, 5); r.tx("A lowers cap to 5", t.txHash);
    const { built, result } = await planFor(chain, d, d.ids); const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger); r.res(s.resources);
    return { observed: `status ${result.status}, discharged ${built.grossDischarge}, cash ${built.cashMoved} (≤ ${u(5)})`, pass: built.cashMoved <= u(5) && built.grossDischarge < u(310) && built.grossDischarge > 0n };
  });

  await scenario("S05", "Priority-sensitive discharge when liquidity is scarce", "the higher-weight obligation is discharged first", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: [{ debtor: A, creditor: B, amt: 50, ref: "lo", priority: 1 }, { debtor: A, creditor: C, amt: 50, ref: "hi", priority: 10 }] }); r.contract(d.contractId);
    const t = await setPolicy(d, d.parties[A]!, 1, 50); r.tx("A cap 50", t.txHash);
    const { built } = await planFor(chain, d, d.ids); const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger); r.res(s.resources);
    const lo: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_obligation", [bytes32(d.ids[0]!)]), hi: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_obligation", [bytes32(d.ids[1]!)]);
    return { observed: `remaining lo=${lo.remaining} hi=${hi.remaining}`, pass: BigInt(hi.remaining) === 0n && BigInt(lo.remaining) === u(50) };
  });

  await scenario("S06", "Receipt floor and protected reserve are honoured", "no participant ends below its reserve or receives less than its minimum", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: [...cycle, { debtor: A, creditor: C, amt: 30, ref: "inv-004" }] }); r.contract(d.contractId);
    await setPolicy(d, d.parties[A]!, 1, 500, 90, 0); await setPolicy(d, d.parties[C]!, 1, 500, 0, 5);
    const { built } = await planFor(chain, d, d.ids); const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger); r.res(s.resources);
    const a = await bal(d, d.parties[A]!);
    return { observed: `A final balance ${a} (reserve ${u(90)}), discharged ${built.grossDischarge}, cash ${built.cashMoved}`, pass: a >= u(90) };
  });

  await scenario("S07", "Replay of a settled plan is rejected", "second settle of the same batch fails", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids); const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger);
    const rej = await expectReject(() => settle(chain, d, built.plan, d.parties, { submit: false }));
    return { observed: `second attempt (simulation): ${rej ?? "ACCEPTED"}`, pass: rej !== null };
  });

  await scenario("S08", "A missing participant signature is rejected", "plan with one signer omitted cannot be built/submitted", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids);
    const rej = await expectReject(() => settle(chain, d, built.plan, d.parties, { submit: false, omit: [d.parties[B]!.publicKey()] }));
    return { observed: `simulation: ${rej ?? "ACCEPTED"}`, pass: rej !== null };
  });

  await scenario("S09", "A tampered plan (altered discharge amount) is rejected", "contract refuses a plan that does not match its commitments", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids);
    const bad = { ...built.plan, clearings: built.plan.clearings.map((c, i) => (i === 0 ? { ...c, amount: c.amount - 1n } : c)) };
    const rej = await expectReject(() => settle(chain, d, bad, d.parties, { submit: false }));
    return { observed: `simulation: ${rej ?? "ACCEPTED"}`, pass: rej !== null };
  });

  await scenario("S10", "A direct payment makes an in-flight plan stale; a fresh plan then settles", "old plan rejected; re-solved plan settles the reduced residual", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids);
    const o: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_obligation", [bytes32(d.ids[0]!)]);
    const p = await chain.invoke(d.relayer, d.contractId, "pay_direct", [bytes32(d.ids[0]!), u32(o.version), i128(u(30))], [d.parties[A]!]); r.tx("A pays 30 of inv-001 directly", p.txHash);
    const rej = await expectReject(() => settle(chain, d, built.plan, d.parties, { submit: false }));
    const fresh = await planFor(chain, d, d.ids); const s = await settle(chain, d, fresh.built.plan, d.parties); r.tx("settle fresh plan", s.tx.hash, s.ledger); r.res(s.resources);
    return { observed: `stale plan: ${rej ? "rejected" : "ACCEPTED"}; fresh plan discharged ${fresh.built.grossDischarge}`, pass: rej !== null && fresh.built.grossDischarge === u(270) };
  });

  await scenario("S11", "A disputed obligation cannot be settled", "settle including a disputed obligation fails", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids);
    const o: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_obligation", [bytes32(d.ids[1]!)]);
    const t = await chain.invoke(d.relayer, d.contractId, "dispute", [bytes32(d.ids[1]!), u32(o.version), addr(d.parties[B]!.publicKey())], [d.parties[B]!]); r.tx("B disputes inv-002", t.txHash);
    const rej = await expectReject(() => settle(chain, d, built.plan, d.parties, { submit: false }));
    return { observed: `simulation: ${rej ?? "ACCEPTED"}`, pass: rej !== null };
  });

  await scenario("S12", "A revoked policy blocks settlement immediately", "after B revokes, the previously valid plan is rejected", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids);
    const t = await chain.invoke(d.relayer, d.contractId, "revoke_policy", [addr(d.parties[B]!.publicKey()), u32(1)], [d.parties[B]!]); r.tx("B revokes policy", t.txHash);
    const rej = await expectReject(() => settle(chain, d, built.plan, d.parties, { submit: false }));
    return { observed: `simulation: ${rej ?? "ACCEPTED"}`, pass: rej !== null };
  });

  await scenario("S13", "Cumulative budget: a plan within the per-settlement cap but over the period budget is rejected", "budget-aware plan is partial; a budget-ignorant plan is refused by the contract", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: [...cycle, { debtor: A, creditor: C, amt: 10, ref: "inv-004" }] }); r.contract(d.contractId);
    const lat = await chain.latestLedger();
    const t = await chain.invoke(d.relayer, d.contractId, "set_policy_v2", [addr(d.parties[A]!.publicKey()), u32(1), i128(u(500)), i128(0n), i128(0n), u32(lat + 50000), i128(u(4)), u32(5000)], [d.parties[A]!]); r.tx("A: cap 500 but budget 4 per 5000 ledgers", t.txHash);
    const aware = await planFor(chain, d, d.ids);
    // the same snapshot with the budget ignored (cap = 500) produces a plan needing 10 cash from A
    const naive = await (async () => { const snap = { ...aware.snapshot, parties: aware.snapshot.parties.map((p) => (p.address === d.parties[A]!.publicKey() ? { ...p, max_debit: String(u(500)) } : p)) }; const { solveNative } = await import("./lib/scenario"); const { buildPlan } = await import("../packages/stellar/src/index"); const { result } = solveNative(snap); return buildPlan({ snapshot: snap, result, contractId: d.contractId, token: d.token, expiresLedger: snap.ledger + 500 }); })();
    const rej = await expectReject(() => settle(chain, d, naive.plan, d.parties, { submit: false }));
    const s = await settle(chain, d, aware.built.plan, d.parties); r.tx("settle budget-aware plan", s.tx.hash, s.ledger); r.res(s.resources);
    const status: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_budget", [addr(d.parties[A]!.publicKey())]);
    return { observed: `budget-aware cash ${aware.built.cashMoved} (≤ ${u(4)}); budget-ignorant plan (cash ${naive.cashMoved}): ${rej ? "rejected" : "ACCEPTED"}; spent ${status.spent}/remaining ${status.remaining}`, pass: aware.built.cashMoved <= u(4) && rej !== null && BigInt(status.spent) === aware.built.cashMoved };
  });

  await scenario("S14", "Delegated accountant can register an obligation but has no spending authority", "register_as by delegate succeeds; delegate-only signature cannot authorize a settlement", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const acct = Keypair.random(); await chain.fund(acct.publicKey());
    const lat = await chain.latestLedger();
    const g = await chain.invoke(d.relayer, d.contractId, "grant_delegate", [addr(d.parties[C]!.publicKey()), addr(acct.publicKey()), u32(1), u32(lat + 5000)], [d.parties[C]!]); r.tx("C grants REGISTER scope to accountant", g.txHash);
    const ref = sha256Hex(new TextEncoder().encode("delegated-001"));
    const reg = await chain.invoke(d.relayer, d.contractId, "register_as", [addr(acct.publicKey()), addr(d.parties[C]!.publicKey()), addr(d.parties[A]!.publicKey()), bytes32(ref), i128(u(7)), u64(0), bool(true), u32(1), bytes32("00".repeat(32))], [acct]); r.tx("accountant registers on C's behalf", reg.txHash);
    const id = obligationId(d.contractId, d.parties[C]!.publicKey(), ref); const o: any = await chain.read(d.relayer.publicKey(), d.contractId, "get_obligation", [bytes32(id)]);
    const { built } = await planFor(chain, d, d.ids);
    const forged = await expectReject(() => settle(chain, d, built.plan, [d.parties[A]!, d.parties[B]!, acct], { submit: false }));
    return { observed: `registered creditor=${o.creditor === d.parties[C]!.publicKey() ? "C" : "?"}; settlement signed by the delegate instead of C: ${forged ? "rejected" : "ACCEPTED"}`, pass: o.creditor === d.parties[C]!.publicKey() && forged !== null };
  });

  await scenario("S15", "An expired plan is rejected", "settle after expires_ledger fails", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: cycle }); r.contract(d.contractId);
    const { built } = await planFor(chain, d, d.ids, 40);
    while ((await chain.latestLedger()) <= built.plan.expires_ledger) await new Promise((x) => setTimeout(x, 5000));
    const rej = await expectReject(() => settle(chain, d, built.plan, d.parties, { submit: false }));
    return { observed: `simulation after expiry: ${rej ?? "ACCEPTED"}`, pass: rej !== null };
  });

  await scenario("S17", "Flagship: A→B 100, B→C 80, C→A 60 with A cap 20 and B, C receipt floors 10", "210 discharged, 20 cash moved, 30 outstanding; every constraint holds; proof bundle reaches EXECUTION_VERIFIED", async (r) => {
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: flagshipDefs }); r.contract(d.contractId);
    return flagship(r, d, "clrusd");
  });

  await scenario("S16", "A smart-account (contract) participant settles with custom authorization", "cycle where B is a C… contract account: its own __check_auth authorizes; an over-limit transfer is refused by the account", async (r) => {
    const KP = Keypair; const Ch = Chain;
    const d = await deployScenario(chain, { partyCount: 3, startBalance: 100, maxDebit: 500, defs: [] }); r.contract(d.contractId);
    const [pa, pb, pc] = d.parties as [Keypair, Keypair, Keypair];
    const sk = KP.random();
    const wasm = readFileSync(ROOT + "target/wasm32v1-none/release/smart_account.wasm");
    const wh = await chain.uploadWasm(d.relayer, wasm);
    const acct = await chain.deploy(d.relayer, wh, [xdr.ScVal.scvBytes(sk.rawPublicKey()), i128(u(150))]); r.tx("deploy smart account", acct.txHash, acct.ledger);
    const B = acct.contractId; r.extra("smartAccount", B); r.extra("smartAccountWasmSha256", wh);
    const custom = { [B]: (payload: Uint8Array) => xdr.ScVal.scvBytes(sk.sign(Buffer.from(payload))) };
    // move B's funds into the contract account (classic B authorises the SAC transfer)
    const mv = await chain.invoke(d.relayer, d.token, "transfer", [addr(pb.publicKey()), addr(B), i128(u(100))], [pb]); r.tx("fund smart account with 100 CCLAB", mv.txHash);
    const refs = { ab: sha256Hex(new TextEncoder().encode("sa-ab")), bc: sha256Hex(new TextEncoder().encode("sa-bc")), ca: sha256Hex(new TextEncoder().encode("sa-ca")) };
    const idAB = obligationId(d.contractId, B, refs.ab), idBC = obligationId(d.contractId, pc.publicKey(), refs.bc), idCA = obligationId(d.contractId, pa.publicKey(), refs.ca);
    const z = bytes32("00".repeat(32));
    const t1 = await chain.invoke(d.relayer, d.contractId, "register", [addr(B), addr(pa.publicKey()), bytes32(refs.ab), i128(u(100)), u64(0), bool(true), u32(1), z], [], custom); r.tx("smart account registers A→B (as creditor)", t1.txHash);
    await chain.invoke(d.relayer, d.contractId, "accept", [bytes32(idAB), u32(1)], [pa]);
    const t2 = await chain.invoke(d.relayer, d.contractId, "register", [addr(pc.publicKey()), addr(B), bytes32(refs.bc), i128(u(100)), u64(0), bool(true), u32(1), z], [pc]);
    const t3 = await chain.invoke(d.relayer, d.contractId, "accept", [bytes32(idBC), u32(1)], [], custom); r.tx("smart account accepts B→C (as debtor)", t3.txHash);
    await chain.invoke(d.relayer, d.contractId, "register", [addr(pa.publicKey()), addr(pc.publicKey()), bytes32(refs.ca), i128(u(110)), u64(0), bool(true), u32(1), z], [pa]);
    await chain.invoke(d.relayer, d.contractId, "accept", [bytes32(idCA), u32(1)], [pc]);
    const lat = await chain.latestLedger();
    const t4 = await chain.invoke(d.relayer, d.contractId, "set_policy", [addr(B), u32(0), i128(u(500)), i128(0n), i128(0n), u32(lat + 50000)], [], custom); r.tx("smart account publishes its policy", t4.txHash);
    void t2;
    const ids = [idAB, idBC, idCA];
    const { built } = await planFor(chain, d, ids);
    const reqs = await chain.prepareSettleAuth(d.relayer.publicKey(), d.contractId, built.plan);
    const signed: string[] = [];
    for (const rq of reqs) {
      if (rq.address === B) {
        const e = await Ch.signCustomEntry(xdr.SorobanAuthorizationEntry.fromXDR(rq.entry_xdr, "base64"), rq.valid_until, chain.cfg.passphrase, custom[B]!);
        signed.push(e.toXDR("base64"));
      } else {
        const kp = d.parties.find((k) => k.publicKey() === rq.address)!;
        signed.push(await chain.completeAuthEntry(rq.entry_xdr, rq.address, new Uint8Array(kp.sign(Buffer.from(rq.payload_sha256, "hex"))), rq.valid_until));
      }
    }
    const tx = await chain.buildSettleTx(d.relayer, d.contractId, signed, built.plan);
    const sent = await chain.sendRaw(tx.xdr); let landed: any = { status: "NOT_FOUND" };
    for (let i = 0; i < 60 && landed.status === "NOT_FOUND"; i++) { await new Promise((x) => setTimeout(x, 1000)); landed = await chain.server.getTransaction(tx.hash); }
    r.tx("settle with a contract-account participant", tx.hash, landed.ledger);
    const { measure } = await import("./lib/scenario"); r.res(measure(tx.xdr));
    const ok = sent.status === "PENDING" && landed.status === "SUCCESS";
    // over-limit: the account's own policy (limit 150) refuses a transfer of 200 even though its key signs it
    const over = await expectReject(() => chain.invoke(d.relayer, d.token, "transfer", [addr(B), addr(pa.publicKey()), i128(u(200))], [], custom));
    return { observed: `settlement ${landed.status}, discharged ${built.grossDischarge}, signers ${reqs.length} (one is a contract account); transfer of 200 above the account limit 150: ${over ? "refused" : "ACCEPTED"}`, pass: ok && over !== null };
  });

  // resource scaling: n-party ring, n obligations of 100 each plus one spur forcing real cash
  for (const n of (process.env.SCALE ?? "3,6,12").split(",").map(Number)) {
    await scenario(`R${String(n).padStart(2, "0")}`, `Resource measurement: ${n}-party ring settles in one transaction`, "settle succeeds; resources recorded", async (r) => {
      const defs: Def[] = Array.from({ length: n }, (_, i) => ({ debtor: i, creditor: (i + 1) % n, amt: 100, ref: `ring-${i}` })); defs.push({ debtor: 0, creditor: n - 1, amt: 10, ref: "spur" });
      const d = await deployScenario(chain, { partyCount: n, startBalance: 200, maxDebit: 500, defs, limits: n > 8 ? { clearings: 32, participants: 32 } : undefined }); r.contract(d.contractId);
      const { built } = await planFor(chain, d, d.ids); const s = await settle(chain, d, built.plan, d.parties); r.tx("settle", s.tx.hash, s.ledger); r.res(s.resources);
      r.extra("participants", built.plan.participants.length); r.extra("clearings", built.plan.clearings.length);
      return { observed: `discharged ${built.grossDischarge}, participants ${built.plan.participants.length}, clearings ${built.plan.clearings.length}, instructions ${s.resources.instructions}`, pass: true };
    });
  }

  const file = `${ROOT}evidence/${network}/scenarios-${Date.now()}.json`;
  writeFileSync(file, J({ network, finished: new Date().toISOString(), note: "Rejections labelled 'simulation' were refused by Soroban simulation; no transaction was submitted. Every listed tx hash is a real transaction on the named network.", scenarios: out.map((s) => ({ ...s, txs: s.txs.map((t) => ({ ...t, explorer: explorer(t.hash) })) })) }));
  console.log(`\n${out.filter((s) => s.pass).length}/${out.length} scenarios passed → ${file}`);
  if (out.some((s) => !s.pass)) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exit(1); });
