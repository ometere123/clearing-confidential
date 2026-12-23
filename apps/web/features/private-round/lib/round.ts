// The private round itself: what each role does, and what each role checks.
// Used unchanged by the page and by scripts/private-round.mts.
import { Address, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import * as core from "@clearing-confidential/privacy-core/private-round";
import type { EncryptionKey, Opening, Policy, PolicyOpening, Transfer } from "@clearing-confidential/privacy-core/private-round";
import { Chain, ChainError, fromBase64, toBase64, type EntrySigner, type Prepared, type Submitted } from "./chain.ts";

export const PARTY_NAMES = ["A", "B", "C"] as const;
export const debtorOf = (slot: number) => slot;
export const creditorOf = (slot: number) => (slot + 1) % 3;
export const DEFAULT_ROUND_LEDGERS = 17_280; // about a day
const SETTLE = "settle_private";

export interface Deployment { inventory: string; gate: string; verifier: string; testToken: string; testTokenSymbol: string; provingKeySha256: string; witnessWasmSha256: string }
export type DebtState = "empty" | "proposed" | "accepted" | "rejected";
export interface DebtView { state: DebtState; version: number; recordId: bigint; commitment: bigint; toCreditor?: Uint8Array; toCoordinator?: Uint8Array }
export interface PartyView { address: string; encryptionKey?: Uint8Array; policy?: bigint; toCoordinator?: Uint8Array }
export interface Payment { from: string; to: string; amount: bigint }
export interface SettlementView { ledger: number; token: string; payments: Payment[]; residualCommitments: bigint[] }
/** Everything here is public: it is read from the chain with no key. */
export interface RoundView { roundId: string; coordinator: string; coordinatorKey: Uint8Array; token: string; decimals: number; expiresLedger: number; ledger: number; domain: bigint; parties: PartyView[]; debts: DebtView[]; settlement?: SettlementView }
/** What the coordinator hands to each party for approval. Public apart from `sealed`, which only its party can open. */
export interface Proposal { roundId: string; prepared: Prepared; publicInputs: string[]; sealed: string[] }
export interface Review { payments: Payment[]; own: { slot: number; role: "debtor" | "creditor"; owed: bigint; remaining: Opening }[] }

export class RoundError extends Error { readonly code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

const INVENTORY_ERRORS: Record<number, [string, string]> = {
  1: ["ROUND_EXISTS", "A round with this id already exists. Start a new round."], 2: ["ROUND_MISSING", "This round is not on Testnet. Check the link."],
  3: ["BAD_PARTICIPANTS", "A round needs three different addresses."], 4: ["BAD_EXPIRY", "The round must expire within the next seven days."],
  5: ["ROUND_EXPIRED", "This round has expired. Nothing moved. Start a new round."], 6: ["NOT_PARTICIPANT", "This address is not one of the three parties."],
  7: ["ALREADY_JOINED", "This party has already joined."], 8: ["NOT_ALL_JOINED", "All three parties must join before debts are entered."],
  9: ["BAD_SLOT", "There are only three debts in a round."], 10: ["DEBT_NOT_OPEN", "This debt is already waiting for an answer or accepted."],
  11: ["DEBT_MISSING", "There is no debt waiting for an answer here."], 12: ["COMMITMENT_MISMATCH", "The debt changed since you looked at it. Read it again before accepting."],
  13: ["BAD_COMMITMENT", "The commitment is not valid."], 14: ["BAD_ENVELOPE", "The encrypted message has the wrong size."],
};
const GATE_ERRORS: Record<number, [string, string]> = {
  1: ["ROUND_UNAVAILABLE", "The settlement contract cannot read this round."], 2: ["ALREADY_SETTLED", "This round has already settled. It can never settle twice."],
  3: ["ROUND_EXPIRED", "This round has expired. Nothing moved. Start a new round."], 4: ["NOT_READY", "Every debt must be accepted and every party must set limits first."],
  5: ["BAD_PUBLIC_INPUTS", "The proof does not have the expected public values."], 6: ["WRONG_DOMAIN", "This proof was made for another network, contract, token or round. Nothing moved."],
  7: ["RECORD_MISMATCH", "This proof is about different debt records. Nothing moved."], 8: ["COMMITMENT_MISMATCH", "A debt or a limit changed after the proof was made. Make a new proof."],
  9: ["INVALID_PROOF", "The proof is not valid. Nothing moved."], 10: ["BAD_NETS", "The proven positions do not balance. Nothing moved."], 11: ["BAD_TOKEN", "This token cannot be used."],
};
/** One plain sentence for anything that can go wrong. */
export function explain(error: unknown, d?: Deployment): RoundError {
  if (error instanceof RoundError) return error;
  if (error instanceof core.InfeasibleError) return new RoundError("INFEASIBLE", error.message);
  if (error instanceof ChainError) {
    const known = d && (error.contractId === d.gate ? GATE_ERRORS : error.contractId === d.inventory ? INVENTORY_ERRORS : undefined)?.[error.contractCode ?? -1];
    if (known) return new RoundError(...known);
    if (d && error.contractId === d.testToken && error.contractCode === 1) return new RoundError("LOW_FUNDS", "The paying party does not hold enough tokens. Nothing moved. Add funds and approve again.");
    if (/balance is not sufficient|trustline|resulting balance is not within/i.test(error.message)) return new RoundError("LOW_FUNDS", "The paying party does not hold enough tokens, or a party cannot hold this token. Nothing moved.");
    if (error.kind === "signature") return new RoundError("MISSING_SIGNATURE", "A required signature is missing or not valid. Nothing moved.");
    if (/Error\(Auth/.test(error.message)) return new RoundError("MISSING_SIGNATURE", "A required signature is missing, expired or for something else. Nothing moved.");
    if (error.kind === "network") return new RoundError("NETWORK", error.message);
    return new RoundError("REJECTED", `Testnet rejected this step and nothing moved. ${error.message.split("\n")[0]!.slice(0, 160)}`);
  }
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return new RoundError("NETWORK", "Testnet could not be reached. Check your connection and try again.");
  return new RoundError("FAILED", error instanceof Error ? error.message : String(error));
}

const addr = (a: string) => Address.fromString(a).toScVal();
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
const scalar = (v: bigint) => bytes(core.fieldToBytes(v));
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const proofVal = (p: { a: Uint8Array; b: Uint8Array; c: Uint8Array }) => nativeToScVal(p, { type: { a: ["symbol", null], b: ["symbol", null], c: ["symbol", null] } } as any);
const field = (b: Uint8Array) => core.bytesToBigint(new Uint8Array(b));
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_, v) => (typeof v === "bigint" ? `${v}n` : v)) === JSON.stringify(b, (_, v) => (typeof v === "bigint" ? `${v}n` : v));

export type Prove = (input: Record<string, string | string[]>) => Promise<{ proof: any; publicSignals: string[] }>;

export class PrivateRound {
  readonly chain: Chain; readonly d: Deployment; readonly roundId: string;
  constructor(chain: Chain, d: Deployment, roundId: string) { this.chain = chain; this.d = d; this.roundId = roundId; }
  private get id() { return core.fromHex(this.roundId); }
  static newId() { return core.toHex(crypto.getRandomValues(new Uint8Array(32))); }

  // ---- create ----
  open(source: Keypair, coordinatorKey: Uint8Array, token: string, parties: string[], expiresLedger: number) {
    return this.chain.invoke(source, this.d.inventory, "open_round", [addr(source.publicKey()), bytes(coordinatorKey), bytes(this.id), addr(token), xdr.ScVal.scvVec(parties.map(addr)), u32(expiresLedger)]);
  }
  join(source: Keypair, signer: EntrySigner, encryptionKey: Uint8Array) {
    return this.chain.invoke(source, this.d.inventory, "join_round", [bytes(this.id), addr(signer.address), bytes(encryptionKey)], [signer]);
  }

  // ---- read ----
  async read(): Promise<RoundView> {
    const id = [bytes(this.id)];
    const [round, envelopes, settlement, domain, ledger] = await Promise.all([
      this.chain.read(this.d.inventory, "get_round", id), this.chain.read(this.d.inventory, "get_envelopes", id), this.chain.read(this.d.gate, "get_settlement", id), this.chain.read(this.d.gate, "domain_tag", id), this.chain.ledger(),
    ]);
    const decimals = Number(await this.chain.read(round.token, "decimals"));
    const parties: string[] = round.parties.map((p: any) => p.address);
    // Never trust the RPC server for the value every commitment is bound to.
    const expected = core.domainTag({ passphrase: this.chain.passphrase, gate: this.d.gate, verifier: this.d.verifier, inventory: this.d.inventory, token: round.token, roundId: this.id, expiresLedger: round.expires_ledger, parties });
    if (expected !== field(domain)) throw new RoundError("WRONG_DOMAIN", "The settlement contract describes this round differently from this page. Do not continue.");
    return {
      roundId: this.roundId, coordinator: round.coordinator, coordinatorKey: new Uint8Array(round.coordinator_key), token: round.token, decimals, expiresLedger: round.expires_ledger, ledger, domain: expected,
      parties: round.parties.map((p: any, i: number) => ({ address: p.address, encryptionKey: p.encryption_key ? new Uint8Array(p.encryption_key) : undefined, policy: p.policy ? field(p.policy) : undefined, toCoordinator: envelopes.policies[i] ? new Uint8Array(envelopes.policies[i]) : undefined })),
      debts: round.debts.map((x: any, i: number) => ({ state: (["empty", "proposed", "accepted", "rejected"] as const)[x.state as 0 | 1 | 2 | 3], version: x.version, recordId: field(x.record_id), commitment: field(x.commitment), toCreditor: envelopes.debts[i] ? new Uint8Array(envelopes.debts[i].to_creditor) : undefined, toCoordinator: envelopes.debts[i] ? new Uint8Array(envelopes.debts[i].to_coordinator) : undefined })),
      settlement: settlement ? { ledger: settlement.ledger, token: settlement.token, payments: settlement.payments, residualCommitments: settlement.residual_commitments.map(field) } : undefined,
    };
  }
  private context(purpose: string, index: number, sender: string, recipient: string) { return { roundId: this.id, purpose, index, sender, recipient }; }
  private record(v: RoundView, slot: number, version: number) {
    return core.recordId({ passphrase: this.chain.passphrase, inventory: this.d.inventory, roundId: this.id, slot, version, debtor: v.parties[debtorOf(slot)]!.address, creditor: v.parties[creditorOf(slot)]!.address });
  }

  // ---- debts ----
  /** Returns the opening so the debtor can keep it. */
  async proposeDebt(source: Keypair, signer: EntrySigner, v: RoundView, slot: number, amount: bigint): Promise<Opening> {
    const debtor = v.parties[debtorOf(slot)]!; const creditor = v.parties[creditorOf(slot)]!;
    if (!creditor.encryptionKey) throw new RoundError("NOT_ALL_JOINED", "All three parties must join before debts are entered.");
    const opening = { amount, salt: core.randomField() }; const version = v.debts[slot]!.version + 1;
    const commitment = core.debtCommitment({ domain: v.domain, record: this.record(v, slot, version), slot, ...opening });
    const values = [amount, opening.salt];
    const toCreditor = await core.sealValues(values, creditor.encryptionKey, this.context(`debt/${version}`, slot, debtor.address, creditor.address));
    const toCoordinator = await core.sealValues(values, v.coordinatorKey, this.context(`debt/${version}`, slot, debtor.address, v.coordinator));
    await this.chain.invoke(source, this.d.inventory, "propose_debt", [bytes(this.id), u32(slot), scalar(commitment), bytes(toCreditor), bytes(toCoordinator)], [signer]);
    return opening;
  }
  /** Decrypts a debt and checks it against the public commitment. */
  async readDebt(v: RoundView, slot: number, key: EncryptionKey, reader: "creditor" | "coordinator"): Promise<Opening> {
    const debt = v.debts[slot]!; const recipient = reader === "creditor" ? v.parties[creditorOf(slot)]!.address : v.coordinator;
    const envelope = reader === "creditor" ? debt.toCreditor : debt.toCoordinator;
    if (!envelope) throw new RoundError("DEBT_MISSING", "This debt has not been entered yet.");
    const [amount, salt] = await core.openValues(envelope, key, this.context(`debt/${debt.version}`, slot, v.parties[debtorOf(slot)]!.address, recipient));
    const opening = { amount: amount!, salt: salt! };
    if (debt.recordId !== this.record(v, slot, debt.version)) throw new RoundError("RECORD_MISMATCH", "This debt record does not belong to this round. Do not accept it.");
    if (opening.amount < 1n || opening.amount > core.MAX_AMOUNT || core.debtCommitment({ domain: v.domain, record: debt.recordId, slot, ...opening }) !== debt.commitment) throw new RoundError("COMMITMENT_MISMATCH", "The encrypted amount does not match the debt on the chain. Reject it.");
    return opening;
  }
  acceptDebt(source: Keypair, signer: EntrySigner, slot: number, commitment: bigint) { return this.chain.invoke(source, this.d.inventory, "accept_debt", [bytes(this.id), u32(slot), scalar(commitment)], [signer]); }
  rejectDebt(source: Keypair, signer: EntrySigner, slot: number) { return this.chain.invoke(source, this.d.inventory, "reject_debt", [bytes(this.id), u32(slot)], [signer]); }

  // ---- limits ----
  async setPolicy(source: Keypair, signer: EntrySigner, v: RoundView, party: number, policy: Policy): Promise<PolicyOpening> {
    const opening = { policy: core.checkPolicy(policy), salt: core.randomField() };
    const sealed = await core.sealValues(core.policyValues(opening), v.coordinatorKey, this.context("policy", party, signer.address, v.coordinator));
    await this.chain.invoke(source, this.d.inventory, "set_policy", [bytes(this.id), addr(signer.address), scalar(core.policyCommitment({ domain: v.domain, party, ...opening })), bytes(sealed)], [signer]);
    return opening;
  }

  // ---- coordinator: prove, then ask for approval ----
  /** The coordinator learns every amount here. */
  async openAll(v: RoundView, key: EncryptionKey) {
    if (v.debts.some((x) => x.state !== "accepted") || v.parties.some((p) => !p.policy)) throw new RoundError("NOT_READY", "Every debt must be accepted and every party must set limits first.");
    const debts = await Promise.all([0, 1, 2].map((slot) => this.readDebt(v, slot, key, "coordinator")));
    const policies = await Promise.all(v.parties.map(async (p, party) => {
      const opening = core.policyFromValues(await core.openValues(p.toCoordinator!, key, this.context("policy", party, p.address, v.coordinator)));
      if (core.policyCommitment({ domain: v.domain, party, ...opening }) !== p.policy) throw new RoundError("COMMITMENT_MISMATCH", `Party ${PARTY_NAMES[party]}'s encrypted limits do not match the chain. Ask for them again.`);
      return opening;
    }));
    return { debts, policies };
  }
  async prove(v: RoundView, key: EncryptionKey, prove: Prove) {
    const { debts, policies } = await this.openAll(v, key);
    const statement = core.buildStatement({ domain: v.domain, records: v.debts.map((x) => x.recordId), debts, policies });
    const { proof, publicSignals } = await prove(statement.input);
    if (!same(publicSignals, statement.publicInputs.map(String))) throw new RoundError("INVALID_PROOF", "The proof does not describe this round.");
    return { statement, proof: core.encodeProof(proof) };
  }
  settleArgs(proof: { a: Uint8Array; b: Uint8Array; c: Uint8Array }, publicInputs: bigint[]) { return [bytes(this.id), proofVal(proof), xdr.ScVal.scvVec(publicInputs.map(scalar))]; }
  async propose(source: Keypair, v: RoundView, made: Awaited<ReturnType<PrivateRound["prove"]>>): Promise<Proposal> {
    const prepared = await this.chain.prepare(source.publicKey(), this.d.gate, SETTLE, this.settleArgs(made.proof, made.statement.publicInputs));
    prepared.validUntil = Math.min(prepared.validUntil, v.expiresLedger);
    const { residuals } = made.statement;
    // Each party receives the remaining amount and salt of its own two debts before it signs.
    const sealed = await Promise.all(v.parties.map(async (p, i) => {
      const slots = [i, (i + 2) % 3];
      return toBase64(await core.sealValues(slots.flatMap((s) => [residuals[s]!.amount, residuals[s]!.salt]), p.encryptionKey!, this.context("residual", i, v.coordinator, p.address)));
    }));
    return { roundId: this.roundId, prepared, publicInputs: made.statement.publicInputs.map(String), sealed };
  }

  /** Deliberately wrong arguments, for showing that the contract refuses them. */
  tampered(p: Proposal, kind: "payment" | "proof" | "replay"): xdr.ScVal[] {
    const args = p.prepared.args.map((a) => xdr.ScVal.fromXDR(a, "base64"));
    const inputs = p.publicInputs.map(BigInt);
    if (kind === "payment") { inputs[14]! -= 1n; inputs[15]! += 1n; args[2] = xdr.ScVal.scvVec(inputs.map(scalar)); }
    if (kind === "proof") { const real = scValToNative(args[1]!) as { a: Uint8Array; b: Uint8Array; c: Uint8Array }; args[1] = proofVal({ ...real, c: real.a }); }
    return args;
  }

  // ---- each party: check, then sign ----
  /** `owed` holds this party's own debt amounts by slot. Throws unless the proposal is exactly what this party should sign. */
  async review(v: RoundView, p: Proposal, party: number, key: EncryptionKey, owed: Record<number, bigint>, policy?: Policy): Promise<Review> {
    const wrong = (why: string) => new RoundError("BAD_PROPOSAL", `Do not approve: ${why}`);
    const inputs = p.publicInputs.map(BigInt); const me = v.parties[party]!.address;
    if (p.roundId !== this.roundId || inputs.length !== core.PUBLIC_INPUT_COUNT) throw wrong("this proposal is for another round.");
    const expected = [v.domain, ...v.debts.map((x) => x.recordId), ...v.debts.map((x) => x.commitment), ...v.parties.map((x) => x.policy)];
    if (!same(inputs.slice(0, 10), expected)) throw wrong("it does not match the debts and limits on the chain.");
    const values = await core.openValues(fromBase64(p.sealed[party]!), key, this.context("residual", party, v.coordinator, me));
    const own = [party, (party + 2) % 3].map((slot, i) => {
      const remaining = { amount: values[i * 2]!, salt: values[i * 2 + 1]! }; const total = owed[slot];
      if (total === undefined) throw wrong("this browser does not know your debt amounts.");
      if (remaining.amount > total || core.residualCommitment({ domain: v.domain, record: v.debts[slot]!.recordId, slot, ...remaining }) !== inputs[10 + slot]) throw wrong("the remaining amount you were sent does not match the proof.");
      return { slot, role: (slot === party ? "debtor" : "creditor") as "debtor" | "creditor", owed: total, remaining };
    });
    const nets = inputs.slice(13).map((x) => x - core.NET_OFFSET);
    if (nets[party] !== own[0]!.owed - own[0]!.remaining.amount - (own[1]!.owed - own[1]!.remaining.amount)) throw wrong("your payment does not match your cleared debts.");
    if (policy && (policy.minReceipt > 0n ? -nets[party]! < policy.minReceipt : nets[party]! > core.debitCapacity(policy))) throw wrong("it breaks your limits.");
    const payments = core.deriveTransfers(nets).map((t: Transfer) => ({ from: v.parties[t.from]!.address, to: v.parties[t.to]!.address, amount: t.amount * 10n ** BigInt(v.decimals) }));
    this.checkEntry(p, me, v, inputs, payments.filter((x) => x.from === me));
    return { payments, own };
  }
  /** The signature must cover settle_private with these exact inputs and this party's exact transfers, and nothing else. */
  private checkEntry(p: Proposal, me: string, v: RoundView, inputs: bigint[], transfers: Payment[]) {
    const wrong = (why: string) => new RoundError("BAD_PROPOSAL", `Do not approve: ${why}`);
    const entryXdr = p.prepared.entries.find((e) => Chain.entryAddress(e) === me);
    if (!entryXdr) throw wrong("there is nothing for you to sign.");
    if (p.prepared.validUntil < v.ledger) throw new RoundError("APPROVAL_EXPIRED", "This approval request has expired. Ask the coordinator for a new one.");
    if (p.prepared.validUntil > v.expiresLedger) throw wrong("the signature would outlive the round.");
    const root = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64").rootInvocation;
    const call = (node: xdr.SorobanAuthorizedInvocation) => {
      const fn = (node.function as any).contractFn as xdr.InvokeContractArgs | undefined;
      if (!fn) throw wrong("it asks for something other than a contract call.");
      return { contract: Address.fromScAddress(fn.contractAddress).toString(), name: fn.functionName.toString(), args: fn.args.map((a) => a.toXDR("base64")) };
    };
    const top = call(root);
    const inputsXdr = xdr.ScVal.scvVec(inputs.map(scalar)).toXDR("base64");
    if (top.contract !== this.d.gate || top.name !== SETTLE || top.args.length !== 3 || top.args[0] !== bytes(this.id).toXDR("base64") || top.args[2] !== inputsXdr || !same(top.args, p.prepared.args)) throw wrong("the signature request is not this settlement.");
    const wanted = transfers.map((t) => ({ contract: v.token, name: "transfer", args: [addr(t.from), addr(t.to), nativeToScVal(t.amount, { type: "i128" })].map((a) => a.toXDR("base64")) }));
    const asked = root.subInvocations.map((s) => { if (s.subInvocations.length) throw wrong("it hides a nested call."); return call(s); });
    if (!same(asked, wanted)) throw wrong("the transfers in the signature request are not the proven ones.");
  }
  approve(p: Proposal, signer: EntrySigner) {
    const entry = p.prepared.entries.find((e) => Chain.entryAddress(e) === signer.address);
    if (!entry) throw new RoundError("NOT_PARTICIPANT", "This address has nothing to sign.");
    return this.chain.signEntry(entry, p.prepared.validUntil, signer);
  }
  /** `signed` maps each party's address to its signed entry. */
  settle(source: Keypair, p: Proposal, signed: Record<string, string>): Promise<Submitted> {
    const entries = p.prepared.entries.map((e) => {
      const who = Chain.entryAddress(e); if (who === null) return e;
      if (!signed[who]) throw new RoundError("MISSING_SIGNATURE", "A required signature is missing. Nothing moved.");
      return signed[who]!;
    });
    return this.chain.submit(source, p.prepared, entries);
  }
}
export const mintTestToken = (chain: Chain, d: Deployment, source: Keypair, to: string, units: bigint) => chain.invoke(source, d.testToken, "mint", [addr(to), nativeToScVal(units * 10_000_000n, { type: "i128" })]);
export async function tokenBalance(chain: Chain, token: string, who: string): Promise<bigint> { return BigInt(await chain.read(token, "balance", [addr(who)])); }
/** The private record a party keeps. Losing it means losing the private record of what is still owed. */
export function residualFile(v: RoundView, party: number, own: Review["own"], d: Deployment) {
  return { format: "clearing-private-round-remaining/v1", warning: "Keep this file. Without the salt nobody can prove the remaining amount, and it cannot be recovered from the chain.", network: "Stellar Testnet", round_id: v.roundId, settlement_contract: d.gate, domain: String(v.domain), party: PARTY_NAMES[party], address: v.parties[party]!.address,
    remaining: own.map((o) => ({ slot: o.slot, debtor: v.parties[debtorOf(o.slot)]!.address, creditor: v.parties[creditorOf(o.slot)]!.address, record_id: String(v.debts[o.slot]!.recordId), amount: String(o.remaining.amount), salt: String(o.remaining.salt), commitment: String(core.residualCommitment({ domain: v.domain, record: v.debts[o.slot]!.recordId, slot: o.slot, ...o.remaining })) })) };
}
