// Thin Soroban client around @stellar/stellar-sdk: simulate -> collect auth entries -> sign per party -> re-simulate -> submit.
// Used by the localnet/Testnet integration scripts and by the API's reconciler. Never holds user keys in production paths:
// the `signers` map is only populated by scripts using throwaway Testnet/localnet keypairs.
import {
  Account, Address, Contract, Keypair, Operation, TransactionBuilder, authorizeEntry, nativeToScVal, rpc, scValToNative, xdr, Asset, BASE_FEE, hash,
} from "@stellar/stellar-sdk";
import type { Plan } from "./plan";
import { transferPlan } from "@clearing-confidential/schema";

export interface NetCfg { rpcUrl: string; passphrase: string; friendbot?: string }
export const TESTNET: NetCfg = { rpcUrl: "https://soroban-testnet.stellar.org", passphrase: "Test SDF Network ; September 2015", friendbot: "https://friendbot.stellar.org" };
export const LOCALNET: NetCfg = { rpcUrl: "http://localhost:8000/rpc", passphrase: "Standalone Network ; February 2017", friendbot: "http://localhost:8000/friendbot" };

export const sym = (s: string) => xdr.ScVal.scvSymbol(s);
export const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
export const u32 = (v: number) => nativeToScVal(v, { type: "u32" });
export const u64 = (v: bigint | number) => nativeToScVal(BigInt(v), { type: "u64" });
export const bool = (v: boolean) => xdr.ScVal.scvBool(v);
export const addr = (a: string) => new Address(a).toScVal();
export const bytes32 = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
export const vec = (xs: xdr.ScVal[]) => xdr.ScVal.scvVec(xs);
/** #[contracttype] struct -> ScMap with symbol keys sorted by name (the Soroban encoding). */
export function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const entries = Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k]! }));
  return xdr.ScVal.scvMap(entries);
}

export function planToScVal(p: Plan): xdr.ScVal {
  return struct({
    version: u32(p.version), batch_id: bytes32(p.batch_id), token: addr(p.token), expires_ledger: u32(p.expires_ledger),
    snapshot_hash: bytes32(p.snapshot_hash), objective_version: u32(p.objective_version), cert_hash: bytes32(p.cert_hash),
    clearings: vec(p.clearings.map((c) => struct({ id: bytes32(c.id), expected_version: u32(c.expected_version), amount: i128(c.amount) }))),
    participants: vec(p.participants.map((x) => struct({ address: addr(x.address), expected_policy_version: u32(x.expected_policy_version) }))),
    expected_net: vec(p.expected_net.map(i128)),
    expected_transfers_hash: bytes32(p.expected_transfers_hash),
  });
}

export type CustomSigners = Record<string, (payload: Uint8Array) => xdr.ScVal>;
export class Chain {
  readonly server: rpc.Server;
  constructor(readonly cfg: NetCfg) { this.server = new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") }); }

  async fund(publicKey: string) {
    if (!this.cfg.friendbot) throw new Error("no friendbot configured");
    for (let attempt = 0; attempt < 5; attempt++) {
      const r = await fetch(`${this.cfg.friendbot}?addr=${publicKey}`);
      try { await this.server.getAccount(publicKey); return; } catch { /* not yet funded: retry */ }
      if (attempt === 4) throw new Error(`friendbot ${r.status}: ${await r.text()}`);
      await new Promise((res) => setTimeout(res, 1500));
    }
  }

  async latestLedger(): Promise<number> { return (await this.server.getLatestLedger()).sequence; }

  private async finish(hashHex: string) {
    for (let i = 0; i < 60; i++) {
      const r = await this.server.getTransaction(hashHex);
      if (r.status === "SUCCESS") return r;
      if (r.status === "FAILED") throw new Error(`tx ${hashHex} FAILED: ${JSON.stringify(r.resultXdr?.toXDR("base64"))}`);
      await new Promise((res) => setTimeout(res, 1000));
    }
    throw new Error(`tx ${hashHex} not confirmed in time`);
  }

  /** Classic (non-Soroban) operations signed by `signers`, paid by `source`. */
  async classic(source: Keypair, ops: xdr.Operation[], signers: Keypair[] = []) {
    const acct = await this.server.getAccount(source.publicKey());
    const b = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: this.cfg.passphrase }).setTimeout(60);
    ops.forEach((o) => b.addOperation(o));
    const tx = b.build();
    for (const s of [source, ...signers]) tx.sign(s);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR") throw new Error(`classic send error: ${sent.errorResult?.toXDR("base64")}`);
    return this.finish(sent.hash);
  }

  /** Invoke a contract. Every required auth entry must be signable by an entry of `signers`. Returns the decoded return value and the tx hash. */
  async invoke(source: Keypair, contractId: string, method: string, args: xdr.ScVal[], signers: Keypair[] = [], custom: CustomSigners = {}) {
    const op = new Contract(contractId).call(method, ...args);
    return this.invokeOp(source, op, signers, custom);
  }

  async invokeOp(source: Keypair, op: xdr.Operation, signers: Keypair[] = [], custom: CustomSigners = {}) {
    const acct = await this.server.getAccount(source.publicKey());
    const seq = acct.sequenceNumber();
    // TransactionBuilder mutates the Account it is given (sequence + 1), so every build gets a fresh copy.
    const build = (o: xdr.Operation) => new TransactionBuilder(new Account(source.publicKey(), seq), { fee: "1000000", networkPassphrase: this.cfg.passphrase }).addOperation(o).setTimeout(120).build();
    const sim1 = await this.server.simulateTransaction(build(op));
    if (rpc.Api.isSimulationError(sim1)) throw new ContractCallError(sim1.error);
    const invoke = (op.body as any).invokeHostFunctionOp as xdr.InvokeHostFunctionOp;
    const latest = await this.latestLedger();
    const signed: xdr.SorobanAuthorizationEntry[] = [];
    for (const entry of sim1.result!.auth) {
      const pending = pendingSigners(entry.credentials);
      if (pending.length === 0) { signed.push(entry); continue; }
      const who = pending[0]!;
      if (custom[who]) { signed.push(await Chain.signCustomEntry(entry, latest + 100, this.cfg.passphrase, custom[who]!)); continue; }
      const kp = signers.find((s) => s.publicKey() === who);
      if (!kp) throw new Error(`no signer available for required auth of ${who}`);
      signed.push(await authorizeEntry(entry, kp, latest + 100, this.cfg.passphrase));
    }
    const op2 = Operation.invokeHostFunction({ func: invoke.hostFunction, auth: signed });
    const sim2 = await this.server.simulateTransaction(build(op2));
    if (rpc.Api.isSimulationError(sim2)) throw new ContractCallError(sim2.error);
    const tx = rpc.assembleTransaction(build(op2), sim2).build();
    tx.sign(source);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR") throw new Error(`send error: ${sent.errorResult?.toXDR("base64")}`);
    const done = await this.finish(sent.hash);
    return { txHash: sent.hash, ledger: done.ledger, returnValue: done.returnValue ? scValToNative(done.returnValue) : undefined };
  }

  // ---- multi-party settle flow used by the API: prepare -> (wallets sign) -> verify -> build -> send ----

  /** Simulate `settle(plan)` and return one unsigned auth request per address that must sign. */
  async prepareSettleAuth(relayerPublic: string, contractId: string, plan: Plan, ttlLedgers = 720): Promise<AuthRequest[]> {
    const acct = await this.server.getAccount(relayerPublic);
    const op = new Contract(contractId).call("settle", planToScVal(plan));
    const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: this.cfg.passphrase }).addOperation(op).setTimeout(120).build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(sim.error);
    const latest = await this.latestLedger();
    const validUntil = latest + ttlLedgers;
    const out: AuthRequest[] = [];
    for (const entry of sim.result!.auth) {
      const [who] = pendingSigners(entry.credentials);
      if (!who) continue;
      let captured: { preimage: string; payload: string } | undefined;
      try {
        await authorizeEntry(entry, async (preimage, payload) => { captured = { preimage: preimage.toXDR("base64"), payload: Buffer.from(payload).toString("hex") }; throw new CapturedPreimage(); }, validUntil, this.cfg.passphrase);
      } catch (e) { if (!(e instanceof CapturedPreimage)) throw e; }
      out.push({ address: who, entry_xdr: entry.toXDR("base64"), valid_until: validUntil, preimage_xdr: captured!.preimage, payload_sha256: captured!.payload });
    }
    return out;
  }

  /** Check that an auth entry authorises EXACTLY `settle(plan)` on `contractId` for `address` and nothing else. */
  static assertEntryMatchesPlan(entryB64: string, address: string, contractId: string, plan: Plan): xdr.SorobanAuthorizationEntry {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryB64, "base64");
    const [who] = pendingSigners(entry.credentials);
    if (who !== address) throw new Error("entry address mismatch");
    const inv = entry.rootInvocation;
    const fn = (inv.function as any).contractFn as xdr.InvokeContractArgs | undefined;
    if (!fn) throw new Error("entry is not a contract invocation");
    if (Address.fromScAddress(fn.contractAddress).toString() !== contractId) throw new Error("entry targets another contract");
    if (fn.functionName.toString() !== "settle") throw new Error("entry authorises another function");
    if (fn.args.length !== 1 || fn.args[0]!.toXDR("base64") !== planToScVal(plan).toXDR("base64")) throw new Error("entry authorises a different plan");
    // The only permitted sub-invocations are this party's own token transfers, exactly as derived from the plan.
    const expected = transferPlan(plan.participants.map((p) => p.address), plan.expected_net)
      .filter((t) => t.from === address).map((t) => `${t.from}>${t.to}:${t.amount}`).sort();
    const actual = inv.subInvocations.map((sub) => {
      if (sub.subInvocations.length !== 0) throw new Error("nested sub-invocation not allowed");
      const f = (sub.function as any).contractFn as xdr.InvokeContractArgs | undefined;
      if (!f || f.functionName.toString() !== "transfer" || Address.fromScAddress(f.contractAddress).toString() !== plan.token || f.args.length !== 3) throw new Error("unexpected sub-invocation");
      const [from, to, amt] = f.args.map((a) => scValToNative(a));
      return `${from}>${to}:${amt}`;
    }).sort();
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error(`entry transfers differ from plan: expected ${expected.join(",")} got ${actual.join(",")}`);
    return entry;
  }

  /** Sign an entry for a CONTRACT account (smart account): the signature value is whatever that account's `__check_auth` expects.
   *  The payload is taken from the SDK's own preimage construction (works for legacy and address-bound credential types). */
  static async signCustomEntry(entry: xdr.SorobanAuthorizationEntry, validUntil: number, passphrase: string, sign: (payload: Uint8Array) => xdr.ScVal): Promise<xdr.SorobanAuthorizationEntry> {
    let payload: Uint8Array | undefined;
    try { await authorizeEntry(entry, async (_pre, pl) => { payload = pl; throw new CapturedPreimage(); }, validUntil, passphrase); } catch (e) { if (!(e instanceof CapturedPreimage)) throw e; }
    const clone = xdr.SorobanAuthorizationEntry.fromXDR(entry.toXDR());
    const addr: any = (clone.credentials as any).value;
    addr.signatureExpirationLedger = validUntil;
    addr.signature = sign(payload!);
    return clone;
  }

  /** Attach a wallet-produced Ed25519 signature; the SDK verifies it against the address before returning. */
  async completeAuthEntry(entryB64: string, address: string, signature: Uint8Array, validUntil: number): Promise<string> {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryB64, "base64");
    const signed = await authorizeEntry(entry, async () => ({ signature, publicKey: address }), validUntil, this.cfg.passphrase, address);
    return signed.toXDR("base64");
  }

  /** Build the final settle transaction with signed entries, sourced from the relayer; returns the signed envelope and its hash (known BEFORE submission). */
  async buildSettleTx(relayer: Keypair, contractId: string, signedEntriesB64: string[]  , plan: Plan, minNextSequence?: string): Promise<{ xdr: string; hash: string; sequence: string }> {
    const acct = await this.server.getAccount(relayer.publicKey());
    // the account sequence is the LAST USED one; the tx will use seq+1. A pending (not yet included) tx does not advance it,
    // so the caller may pass the next sequence it knows to be free and we take the larger.
    let seq = acct.sequenceNumber();
    if (minNextSequence && BigInt(minNextSequence) - 1n > BigInt(seq)) seq = (BigInt(minNextSequence) - 1n).toString();
    const auth = signedEntriesB64.map((e) => xdr.SorobanAuthorizationEntry.fromXDR(e, "base64"));
    const inv = new Contract(contractId).call("settle", planToScVal(plan));
    const op = Operation.invokeHostFunction({ func: (inv.body as any).invokeHostFunctionOp.hostFunction, auth });
    const build = () => new TransactionBuilder(new Account(relayer.publicKey(), seq), { fee: "1000000", networkPassphrase: this.cfg.passphrase }).addOperation(op).setTimeout(120).build();
    const sim = await this.server.simulateTransaction(build());
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(sim.error);
    const tx = rpc.assembleTransaction(build(), sim).build();
    tx.sign(relayer);
    return { xdr: tx.toXDR(), hash: Buffer.from(tx.hash()).toString("hex"), sequence: tx.sequence };
  }

  // ---- generic multi-party contract calls (mutual cancel, dispute resolution): same prepare -> sign -> build -> send flow as `settle` ----

  /** Simulate `method(args)` sourced from the relayer and return one unsigned auth request per address that must sign. */
  async prepareJointAuth(relayerPublic: string, contractId: string, method: string, args: xdr.ScVal[], ttlLedgers = 720): Promise<AuthRequest[]> {
    const acct = await this.server.getAccount(relayerPublic);
    const tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: this.cfg.passphrase }).addOperation(new Contract(contractId).call(method, ...args)).setTimeout(120).build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(sim.error);
    const validUntil = (await this.latestLedger()) + ttlLedgers;
    const out: AuthRequest[] = [];
    for (const entry of sim.result!.auth) {
      const [who] = pendingSigners(entry.credentials);
      if (!who) continue;
      let captured: { preimage: string; payload: string } | undefined;
      try { await authorizeEntry(entry, async (preimage, payload) => { captured = { preimage: preimage.toXDR("base64"), payload: Buffer.from(payload).toString("hex") }; throw new CapturedPreimage(); }, validUntil, this.cfg.passphrase); }
      catch (e) { if (!(e instanceof CapturedPreimage)) throw e; }
      out.push({ address: who, entry_xdr: entry.toXDR("base64"), valid_until: validUntil, preimage_xdr: captured!.preimage, payload_sha256: captured!.payload });
    }
    return out;
  }

  /** The entry must authorise EXACTLY `method(args)` on `contractId` for `address`, with no sub-invocations. */
  static assertJointEntry(entryB64: string, address: string, contractId: string, method: string, args: xdr.ScVal[]): xdr.SorobanAuthorizationEntry {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryB64, "base64");
    const [who] = pendingSigners(entry.credentials);
    if (who !== address) throw new Error("entry address mismatch");
    const inv = entry.rootInvocation; const fn = (inv.function as any).contractFn as xdr.InvokeContractArgs | undefined;
    if (!fn) throw new Error("entry is not a contract invocation");
    if (Address.fromScAddress(fn.contractAddress).toString() !== contractId) throw new Error("entry targets another contract");
    if (fn.functionName.toString() !== method) throw new Error("entry authorises another function");
    if (fn.args.length !== args.length || fn.args.some((a, i) => a.toXDR("base64") !== args[i]!.toXDR("base64"))) throw new Error("entry authorises different arguments");
    if (inv.subInvocations.length !== 0) throw new Error("sub-invocations are not allowed here");
    return entry;
  }

  async buildJointTx(relayer: Keypair, contractId: string, method: string, args: xdr.ScVal[], signedEntriesB64: string[]): Promise<{ xdr: string; hash: string }> {
    const acct = await this.server.getAccount(relayer.publicKey()); const seq = acct.sequenceNumber();
    const auth = signedEntriesB64.map((e) => xdr.SorobanAuthorizationEntry.fromXDR(e, "base64"));
    const inv = new Contract(contractId).call(method, ...args);
    const op = Operation.invokeHostFunction({ func: (inv.body as any).invokeHostFunctionOp.hostFunction, auth });
    const build = () => new TransactionBuilder(new Account(relayer.publicKey(), seq), { fee: "1000000", networkPassphrase: this.cfg.passphrase }).addOperation(op).setTimeout(120).build();
    const sim = await this.server.simulateTransaction(build());
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(sim.error);
    const tx = rpc.assembleTransaction(build(), sim).build(); tx.sign(relayer);
    return { xdr: tx.toXDR(), hash: Buffer.from(tx.hash()).toString("hex") };
  }

  async sendRaw(envelopeXdr: string) {
    const tx = TransactionBuilder.fromXDR(envelopeXdr, this.cfg.passphrase);
    const r = await this.server.sendTransaction(tx);
    return { status: r.status as "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR", hash: r.hash, error: r.errorResult?.toXDR("base64") };
  }

  async txStatus(hashHex: string): Promise<{ status: "SUCCESS" | "FAILED" | "NOT_FOUND"; ledger?: number }> {
    const r = await this.server.getTransaction(hashHex);
    return { status: r.status as any, ledger: (r as any).ledger };
  }

  /** Authoritative transaction evidence straight from Soroban RPC (raw base64 XDR, no SDK re-encoding). null when the RPC does not hold the transaction
   *  (never executed, or older than the RPC retention window): that is "evidence unavailable", NOT a verification. */
  async getTxEvidence(hashHex: string): Promise<import("./execution").TxEvidence | null> {
    const res = await fetch(this.cfg.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash: hashHex } }) });
    if (!res.ok) throw new Error(`rpc getTransaction http ${res.status}`);
    const r: any = ((await res.json()) as any).result;
    if (!r || r.status === "NOT_FOUND") return null;
    return { tx_hash: r.txHash, ledger: Number(r.ledger), status: r.status, envelope_xdr: r.envelopeXdr, result_xdr: r.resultXdr, result_meta_xdr: r.resultMetaXdr, contract_events_xdr: ((r.events?.contractEventsXdr ?? []) as string[][]).flat() };
  }

  /** Read-only call via simulation (no signing, no fee). */
  async read<T = unknown>(source: string, contractId: string, method: string, args: xdr.ScVal[]): Promise<T> {
    // Read-only simulation does not need a funded source; a contract address (smart account) or unknown key falls back to a throwaway one.
    const acct = source.startsWith("G") ? await this.server.getAccount(source).catch(() => new Account(Keypair.random().publicKey(), "0")) : new Account(Keypair.random().publicKey(), "0");
    const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: this.cfg.passphrase })
      .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(30).build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new ContractCallError(sim.error);
    return scValToNative(sim.result!.retval) as T;
  }

  async tokenBalance(token: string, holder: string): Promise<bigint> {
    return BigInt(await this.read<bigint>(holder, token, "balance", [addr(holder)]));
  }

  async uploadWasm(source: Keypair, wasm: Uint8Array): Promise<string> {
    const op = Operation.uploadContractWasm({ wasm: Buffer.from(wasm) });
    const { txHash } = await this.invokeOp(source, op);
    void txHash;
    return Buffer.from(hash(Buffer.from(wasm))).toString("hex");
  }

  async deploy(source: Keypair, wasmHashHex: string, ctorArgs: xdr.ScVal[]): Promise<{ contractId: string; txHash: string; ledger: number }> {
    const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(32)));
    const op = Operation.createCustomContract({ wasmHash: Buffer.from(wasmHashHex, "hex"), address: Address.fromString(source.publicKey()), salt, constructorArgs: ctorArgs });
    const r = await this.invokeOp(source, op, [source]);
    return { contractId: String(r.returnValue), txHash: r.txHash, ledger: r.ledger };
  }

  async deployAssetContract(source: Keypair, asset: Asset): Promise<string> {
    const op = Operation.createStellarAssetContract({ asset });
    const r = await this.invokeOp(source, op);
    return String(r.returnValue);
  }
}

export interface AuthRequest { address: string; entry_xdr: string; valid_until: number; preimage_xdr: string; payload_sha256: string }
class CapturedPreimage extends Error {}

export class ContractCallError extends Error {
  /** Contract error code if the failure was `Error(Contract, #n)`. */
  readonly code?: number;
  constructor(msg: string) {
    super(msg);
    const m = /Error\(Contract, #(\d+)\)/.exec(msg);
    if (m) this.code = Number(m[1]);
  }
}

/** Address that must still sign this credential (empty for source-account credentials). */
function pendingSigners(c: xdr.SorobanCredentials): string[] {
  const t = (c as any).type as string;
  if (t === "sorobanCredentialsSourceAccount") return [];
  if (t === "sorobanCredentialsAddress" || t === "sorobanCredentialsAddressV2") {
    return [Address.fromScAddress((c as any).value.address).toString()];
  }
  throw new Error(`unsupported credential type ${t}`);
}
