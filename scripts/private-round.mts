// Runs one private round on Testnet without a browser, using the page's own code.
//   pnpm round             settle the 240 round once
//   pnpm round --attacks   also send every attack to the ledger and check nothing moves
//   --record               write evidence/private-round/*.json
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Account, Address, Contract, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import * as snarkjs from "snarkjs";
import * as core from "@clearing-confidential/privacy-core/private-round";
import { Chain, TESTNET, keypairSigner, simulationError, type Prepared } from "../apps/web/features/private-round/lib/chain.ts";
import { PrivateRound, explain, mintTestToken, tokenBalance, creditorOf, type Deployment, type RoundView } from "../apps/web/features/private-round/lib/round.ts";
import { DEMO } from "../apps/web/features/private-round/lib/fixture.ts";

const root = new URL("..", import.meta.url).pathname;
const has = (f: string) => process.argv.includes(f);
const d: Deployment = JSON.parse(readFileSync(`${root}apps/web/features/private-round/deployment.json`, "utf8"));
const artifact = (n: string) => `${root}circuits/artifacts/${n}`;
const vk = JSON.parse(readFileSync(artifact("verification_key.json"), "utf8"));
const chain = new Chain(); const UNIT = 10_000_000n;
const started = Date.now(); const say = (m: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s  ${m}`);
const prove = async (input: any) => { const r = await snarkjs.groth16.fullProve(input, artifact("private_round.wasm"), artifact("proving_key.zkey")); if (!(await snarkjs.groth16.verify(vk, r.publicSignals, r.proof))) throw new Error("proof does not verify locally"); return r; };
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(`CHECK FAILED: ${what}`); };

async function cast() { const k = Array.from({ length: 4 }, () => Keypair.random()); await Promise.all(k.map((x) => chain.fund(x.publicKey()))); return { relay: k[0]!, people: k.slice(1) }; }
/** create -> debts -> accept -> limits, with each party acting from its own key. */
async function setUp(who: Awaited<ReturnType<typeof cast>>, ledgers: number) {
  const { relay, people } = who; const round = new PrivateRound(chain, d, PrivateRound.newId());
  const coordinator = core.createEncryptionKey(); const keys = people.map(() => core.createEncryptionKey());
  await round.open(relay, coordinator.public, d.testToken, people.map((p) => p.publicKey()), (await chain.ledger()) + ledgers);
  await Promise.all(people.map((p, i) => round.join(p, keypairSigner(p), keys[i]!.public)));
  let v = await round.read();
  await Promise.all(people.map((p, slot) => round.proposeDebt(p, keypairSigner(p), v, slot, DEMO.owed[slot]!)));
  v = await round.read();
  await Promise.all([0, 1, 2].map(async (slot) => { const c = creditorOf(slot); const o = await round.readDebt(v, slot, keys[c]!, "creditor"); check(o.amount === DEMO.owed[slot], "creditor reads the debt"); await round.acceptDebt(people[c]!, keypairSigner(people[c]!), slot, v.debts[slot]!.commitment); }));
  await Promise.all(people.map((p, i) => round.setPolicy(p, keypairSigner(p), v, i, DEMO.policies[i]!)));
  return { round, coordinator, keys, v: await round.read(), relay, people };
}
type World = Awaited<ReturnType<typeof setUp>>;
const balances = (w: World) => Promise.all(w.people.map((p) => tokenBalance(chain, d.testToken, p.publicKey())));

// ---- sending an attack to the ledger ----
/** Re-signs every party's entry for changed arguments, as if all three had been tricked into signing. */
async function signFor(w: World, base: Prepared, args: xdr.ScVal[], passphrase = chain.passphrase, contract = d.gate) {
  const signer = new Chain(passphrase);
  return Promise.all(base.entries.map((e) => {
    const old = xdr.SorobanAuthorizationEntry.fromXDR(e, "base64"); const inv = old.rootInvocation;
    const fn = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: "settle_private", args }));
    const entry = new xdr.SorobanAuthorizationEntry({ credentials: old.credentials, rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: inv.subInvocations }) });
    return signer.signEntry(entry.toXDR("base64"), base.validUntil, keypairSigner(w.people.find((p) => p.publicKey() === Chain.entryAddress(e))!));
  }));
}
const buildSettle = async (relay: Keypair, args: xdr.ScVal[], entries: string[], contract = d.gate) => {
  const a = await chain.server.getAccount(relay.publicKey()); const call = new Contract(contract).call("settle_private", ...args);
  return (data?: xdr.SorobanTransactionData, fee = 1_000_000n) => { const b = new TransactionBuilder(new Account(a.accountId(), a.sequenceNumber()), { fee: String(fee), networkPassphrase: chain.passphrase }).addOperation(Operation.invokeHostFunction({ func: (call.body as any).invokeHostFunctionOp.hostFunction, auth: entries.map((e) => xdr.SorobanAuthorizationEntry.fromXDR(e, "base64")) })).setTimeout(120); if (data) b.setSorobanData(data); return b.build(); };
};
/** Skips the safety simulation and pays the fee, so the ledger itself refuses. */
async function forceOnLedger(relay: Keypair, args: xdr.ScVal[], entries: string[], data: xdr.SorobanTransactionData) {
  const tx = (await buildSettle(relay, args, entries))(data, 2_000_000n); tx.sign(relay);
  const sent = await chain.server.sendTransaction(tx); check(sent.status === "PENDING", `ledger took the attack (${sent.status})`);
  for (let i = 0; i < 40; i++) { const r = await chain.server.getTransaction(sent.hash); if (r.status === "FAILED") return { hash: sent.hash, ledger: r.ledger }; check(r.status !== "SUCCESS", `ATTACK SUCCEEDED in ${sent.hash}`); await new Promise((f) => setTimeout(f, 1000)); }
  throw new Error("attack was not confirmed");
}
async function reasonFor(relay: Keypair, args: xdr.ScVal[], entries: string[], contract = d.gate) {
  const sim = await chain.server.simulateTransaction((await buildSettle(relay, args, entries, contract))());
  if (!rpc.Api.isSimulationError(sim)) return { ok: true as const, data: (sim as any).transactionData.build() as xdr.SorobanTransactionData };
  return { ok: false as const, code: explain(simulationError(sim), contract === d.gate ? d : { ...d, gate: contract }).code };
}

async function main() {
  const evidence: any = { ran_at: new Date().toISOString(), deployment: d, demo_numbers_are_public: true };
  const attacks: Record<string, any> = {};
  say("funding throwaway Testnet accounts"); const who = await cast();
  const w = await setUp(who, 17_280); say(`round ${w.round.roundId} is ready`);
  const made = await w.round.prove(w.v, w.coordinator, prove); say("proof made and checked locally");
  check(made.statement.plan.totalCleared === 210n && made.statement.plan.totalOwed === 240n, "210 of 240 cleared");
  const args = w.round.settleArgs(made.proof, made.statement.publicInputs);
  const mustFail = async (name: string, a: xdr.ScVal[], entries: string[], data: xdr.SorobanTransactionData | null, expected: string, world = w, contract = d.gate) => {
    const before = await balances(world); const why = await reasonFor(world.relay, a, entries, contract);
    check(!why.ok && why.code === expected, `${name}: expected ${expected}, got ${why.ok ? "SUCCESS" : why.code}`);
    const onLedger = data ? await forceOnLedger(world.relay, a, entries, data) : undefined;
    check(core.toHex(new TextEncoder().encode(String(await balances(world)))) === core.toHex(new TextEncoder().encode(String(before))), `${name}: balances unchanged`);
    attacks[name] = { result: "refused", reason: expected, balances_unchanged: true, failed_transaction: onLedger?.hash ?? null }; say(`attack ${name}: refused (${expected})${onLedger ? ` ${onLedger.hash}` : ""}`);
  };

  if (has("--attacks")) {
    // A holds nothing yet, so the honest settlement itself must revert.
    let low = ""; try { await w.round.propose(w.relay, w.v, made); } catch (e) { low = explain(e, d).code; }
    check(low === "LOW_FUNDS", `low balance: got ${low || "SUCCESS"}`); attacks.low_balance = { result: "refused", reason: low, balances_unchanged: String(await balances(w)) === "0,0,0", failed_transaction: null }; say("attack low_balance: refused (LOW_FUNDS)");
  }
  await mintTestToken(chain, d, w.relay, w.people[0]!.publicKey(), 20n);
  const proposal = await w.round.propose(w.relay, w.v, made);
  const reviews = await Promise.all(w.people.map((_, i) => w.round.review(w.v, proposal, i, w.keys[i]!, { [i]: DEMO.owed[i]!, [(i + 2) % 3]: DEMO.owed[(i + 2) % 3]! }, DEMO.policies[i])));
  say(`each party checked the proposal; A pays ${reviews[0]!.payments.map((p) => p.amount / UNIT).join(" and ")}`);
  const signed: Record<string, string> = {}; for (const p of w.people) signed[p.publicKey()] = await w.round.approve(proposal, keypairSigner(p));
  const entries = proposal.prepared.entries.map((e) => signed[Chain.entryAddress(e)!]!);

  if (has("--attacks")) {
    const honest = await reasonFor(w.relay, args, entries); if (!honest.ok) throw new Error(`honest settlement refused: ${honest.code}`);
    const pub = made.statement.publicInputs; const withInputs = (change: Record<number, bigint>, proof = made.proof) => w.round.settleArgs(proof, pub.map((x, i) => change[i] ?? x));
    const run = async (name: string, a: xdr.ScVal[], expected: string) => mustFail(name, a, await signFor(w, proposal.prepared, a), honest.data, expected);
    await run("bad_proof", withInputs({}, { ...made.proof, c: made.proof.a }), "INVALID_PROOF");
    await run("changed_payment", withInputs({ 14: pub[14]! - 10n, 15: pub[15]! + 10n }), "INVALID_PROOF");
    await run("changed_commitment", withInputs({ 4: pub[5]! }), "COMMITMENT_MISMATCH");
    await mustFail("missing_signature", args, entries.slice(0, 2), honest.data, "MISSING_SIGNATURE");
    await mustFail("wrong_network", args, await signFor(w, proposal.prepared, args, "Public Global Stellar Network ; September 2015"), honest.data, "MISSING_SIGNATURE");
  }

  const before = await balances(w); const done = await w.round.settle(w.relay, proposal, signed); const after = await balances(w);
  check(String(after.map((x, i) => x - before[i]!)) === String([-20n * UNIT, 10n * UNIT, 10n * UNIT]), "A pays 20, B and C receive 10 each");
  const settled = await w.round.read(); check(settled.settlement!.residualCommitments.join() === made.statement.publicInputs.slice(10, 13).join(), "remaining commitments are stored");
  say(`SETTLED ${TESTNET.explorer}/tx/${done.hash}`);
  const meta = await chain.server.getTransaction(done.hash) as any;
  const metrics = Object.fromEntries((meta.events?.diagnosticEventsXdr ?? meta.diagnosticEventsXdr ?? []).map((e: xdr.DiagnosticEvent) => { try { const b = (e.event.body as any).v0; const t = b.topics.map(scValToNative); return t[0] === "core_metrics" ? [t[1], Number(scValToNative(b.data))] : null; } catch { return null; } }).filter(Boolean));
  Object.assign(evidence, { round_id: w.round.roundId, parties: w.people.map((p) => p.publicKey()), transaction: done.hash, ledger: done.ledger, payments: settled.settlement!.payments.map((p) => ({ ...p, amount: String(p.amount) })), envelope_bytes: done.envelopeBytes, resources: done.resources, core_metrics: metrics });
  const text = readableBytes(meta); for (const secret of [...made.statement.residuals.map((r) => r.salt), ...Object.values(made.statement.input.owed_salt as string[]).map(BigInt)]) check(!text.includes(core.toHex(core.fieldToBytes(secret))), "no salt in the settlement transaction");

  if (has("--attacks")) {
    await mustFail("replay", args, await signFor(w, proposal.prepared, args), null, "ALREADY_SETTLED");
    // Same fully signed settlement, sent again and forced past simulation.
    const sim = await chain.server.simulateTransaction(new TransactionBuilder(new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"), { fee: "100", networkPassphrase: chain.passphrase }).addOperation(new Contract(d.gate).call("get_settlement", xdr.ScVal.scvBytes(core.fromHex(w.round.roundId)))).setTimeout(60).build()) as any;
    const data = sim.transactionData.setResources(80_000_000, 100_000, 10_000).setResourceFee(2_000_000).build();
    attacks.replay.failed_transaction = (await forceOnLedger(w.relay, args, entries, data)).hash; say(`attack replay: refused on the ledger ${attacks.replay.failed_transaction}`);

    // A second gate with the same code, built for the same round contract and verifier.
    const gate2 = await chain.deploy(w.relay, await chain.server.getContractWasmByContractId(d.gate), [d.verifier, d.inventory].map((a) => Address.fromString(a).toScVal()));
    await mustFail("wrong_contract", args, await signFor(w, proposal.prepared, args, chain.passphrase, gate2.contractId), null, "WRONG_DOMAIN", w, gate2.contractId);
    attacks.wrong_contract.other_gate = gate2.contractId;

    // A second round: first reuse the settled round's records, then let it expire.
    const w2 = await setUp(await cast(), 26); say(`second round ${w2.round.roundId} expires at ledger ${w2.v.expiresLedger}`);
    const made2 = await w2.round.prove(w2.v, w2.coordinator, prove); await mintTestToken(chain, d, w2.relay, w2.people[0]!.publicKey(), 20n);
    const p2 = await w2.round.propose(w2.relay, w2.v, made2); const args2 = w2.round.settleArgs(made2.proof, made2.statement.publicInputs); p2.prepared.validUntil += 400;
    const reused = made2.statement.publicInputs.map((x, i) => (i >= 1 && i <= 12 ? made.statement.publicInputs[i]! : x)); const reuseArgs = w2.round.settleArgs(made.proof, reused);
    await mustFail("reused_record", reuseArgs, await signFor(w2, p2.prepared, reuseArgs), null, "RECORD_MISMATCH", w2);
    const entries2 = await signFor(w2, p2.prepared, args2); const live = await reasonFor(w2.relay, args2, entries2); if (!live.ok) throw new Error(`second round should be able to settle: ${live.code}`);
    while ((await chain.ledger()) <= w2.v.expiresLedger) await new Promise((f) => setTimeout(f, 2000));
    await mustFail("expired_round", args2, entries2, live.data, "ROUND_EXPIRED", w2);
    evidence.attacks = attacks;
  }
  if (has("--record")) { const dir = `${root}evidence/private-round`; mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/${has("--attacks") ? "attacks" : "settlement"}.json`, `${JSON.stringify(evidence, null, 2)}\n`); }
  console.log(JSON.stringify(evidence, null, 2));
}
function readableBytes(tx: any) { return core.toHex(tx.envelopeXdr.toXDR()) + core.toHex(tx.resultMetaXdr.toXDR()); }
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error && e.message.startsWith("CHECK") ? e.message : e); process.exit(1); });
