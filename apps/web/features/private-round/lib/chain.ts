// Minimal Soroban transport for a private round. Runs in the browser and in Node.
// One signing path for everyone: a fee-paying source account submits, and each
// party signs only the authorization entry that names it.
import { Account, Contract, Keypair, Operation, TransactionBuilder, authorizeEntry, buildAuthorizationEntryPreimage, inspectAuthEntry, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

export const TESTNET = { rpcUrl: "https://soroban-testnet.stellar.org", friendbotUrl: "https://friendbot.stellar.org", passphrase: "Test SDF Network ; September 2015", explorer: "https://stellar.expert/explorer/testnet" } as const;
/** About eight minutes at five seconds a ledger. */
export const APPROVAL_LEDGERS = 100;

export interface EntrySigner {
  address: string;
  /** Signs SHA-256 of the given HashIdPreimage XDR (base64) and returns the 64-byte signature. */
  signPreimage(preimageXdrBase64: string): Promise<Uint8Array>;
}
export const keypairSigner = (kp: Keypair): EntrySigner => ({
  address: kp.publicKey(),
  async signPreimage(preimage) { return kp.sign(new Uint8Array(await crypto.subtle.digest("SHA-256", fromBase64(preimage)))); },
});

export class ChainError extends Error {
  constructor(message: string, readonly kind: "simulation" | "submission" | "network" | "signature", readonly contractCode?: number, readonly contractId?: string) { super(message); }
}
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;
export const toBase64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function simulationError(error: string): ChainError {
  // The first diagnostic event names the contract that raised the error.
  const code = error.match(/Error\(Contract, #(\d+)\)/);
  const at = error.match(/\[Diagnostic Event\][^\n]*?contract:(C[A-Z2-7]{55})[^\n]*Error\(Contract/) ?? error.match(/contract:(C[A-Z2-7]{55})/);
  return new ChainError(error, "simulation", code ? Number(code[1]) : undefined, at?.[1]);
}

export interface Prepared { contractId: string; method: string; args: string[]; entries: string[]; validUntil: number }
export interface Submitted { hash: string; ledger: number; value: any; envelopeBytes: number; resources: { instructions: number; readBytes: number; writeBytes: number; minResourceFee: string } }

export class Chain {
  readonly server: rpc.Server;
  constructor(readonly passphrase: string = TESTNET.passphrase, rpcUrl: string = TESTNET.rpcUrl) { this.server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://localhost") }); }

  async ledger() { return (await this.server.getLatestLedger()).sequence; }

  async fund(address: string) {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await fetch(`${TESTNET.friendbotUrl}/?addr=${address}`);
        if (r.ok) break;
        const body = await r.text();
        if (/already|op_already_exists/i.test(body)) break;
        throw new Error(`friendbot ${r.status}`);
      } catch (e) { if (attempt >= 5) throw new ChainError(`Testnet faucet did not fund ${address}: ${e}`, "network"); await sleep(1000 * 2 ** attempt); }
    }
    for (let i = 0; i < 30; i++) { try { await this.server.getAccount(address); return; } catch { await sleep(1000); } }
    throw new ChainError(`${address} was not visible after funding`, "network");
  }

  private build(account: Account, contractId: string, method: string, args: xdr.ScVal[], auth?: xdr.SorobanAuthorizationEntry[]) {
    let op = new Contract(contractId).call(method, ...args);
    if (auth) op = Operation.invokeHostFunction({ func: (op.body as any).invokeHostFunctionOp.hostFunction, auth });
    return new TransactionBuilder(new Account(account.accountId(), account.sequenceNumber()), { fee: "1000000", networkPassphrase: this.passphrase }).addOperation(op).setTimeout(120).build();
  }

  /** Read-only call; no signature and no fee. */
  async read(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<any> {
    const source = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");
    const sim = await this.server.simulateTransaction(this.build(source, contractId, method, args));
    if (rpc.Api.isSimulationError(sim)) throw simulationError(sim.error);
    return scValToNative(sim.result!.retval);
  }

  /** Simulates the call and returns the authorization entries that still need a party's signature. */
  async prepare(source: string, contractId: string, method: string, args: xdr.ScVal[], ttl = APPROVAL_LEDGERS): Promise<Prepared> {
    const sim = await this.server.simulateTransaction(this.build(await this.server.getAccount(source), contractId, method, args));
    if (rpc.Api.isSimulationError(sim)) throw simulationError(sim.error);
    return { contractId, method, args: args.map((a) => a.toXDR("base64")), entries: sim.result!.auth.map((e) => e.toXDR("base64")), validUntil: sim.latestLedger + ttl };
  }

  static entryAddress(entryXdr: string): string | null {
    return inspectAuthEntry(xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64")).address;
  }

  /** Signs one entry. The SDK checks the signature against the address before returning. */
  async signEntry(entryXdr: string, validUntil: number, signer: EntrySigner): Promise<string> {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64");
    const signature = await signer.signPreimage(buildAuthorizationEntryPreimage(entry, validUntil, this.passphrase).toXDR("base64"));
    try { return (await authorizeEntry(entry, async () => ({ signature, publicKey: signer.address }), validUntil, this.passphrase, signer.address)).toXDR("base64"); }
    catch (e) { throw new ChainError(`Signature rejected: ${e}`, "signature"); }
  }

  /** Submits with the given signed entries. `force` skips the pre-flight so an attack can be shown failing on the ledger itself. */
  async submit(source: Keypair, p: Prepared, signedEntries: string[]): Promise<Submitted> {
    const auth = signedEntries.map((e) => xdr.SorobanAuthorizationEntry.fromXDR(e, "base64"));
    const raw = this.build(await this.server.getAccount(source.publicKey()), p.contractId, p.method, p.args.map((a) => xdr.ScVal.fromXDR(a, "base64")), auth);
    const sim = await this.server.simulateTransaction(raw);
    if (rpc.Api.isSimulationError(sim)) throw simulationError(sim.error);
    const tx = rpc.assembleTransaction(raw, sim).build();
    tx.sign(source);
    const data = sim.transactionData.build().resources;
    const done = await this.send(tx);
    return { hash: done.txHash, ledger: done.ledger, value: done.returnValue ? scValToNative(done.returnValue) : undefined, envelopeBytes: fromBase64(tx.toXDR()).length,
      resources: { instructions: data.instructions, readBytes: data.diskReadBytes, writeBytes: data.writeBytes, minResourceFee: sim.minResourceFee } };
  }

  async send(tx: ReturnType<TransactionBuilder["build"]>) {
    let sent = await this.server.sendTransaction(tx);
    for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 10; i++) { await sleep(2000); sent = await this.server.sendTransaction(tx); }
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new ChainError(`The network refused the transaction: ${sent.errorResult?.toXDR("base64") ?? sent.status}`, "submission");
    for (let i = 0; i < 60; i++) {
      const r = await this.server.getTransaction(sent.hash);
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return r;
      if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw new ChainError(`Transaction ${sent.hash} failed; no state changed.`, "submission");
      await sleep(1000);
    }
    throw new ChainError(`Transaction ${sent.hash} was not confirmed in time. Check it in the explorer before retrying.`, "network");
  }

  /** Prepare, sign with every available signer and submit. */
  async invoke(source: Keypair, contractId: string, method: string, args: xdr.ScVal[], signers: EntrySigner[] = []): Promise<Submitted> {
    const p = await this.prepare(source.publicKey(), contractId, method, args);
    const signed: string[] = [];
    for (const entry of p.entries) {
      const who = Chain.entryAddress(entry);
      if (who === null) { signed.push(entry); continue; }
      const signer = signers.find((s) => s.address === who);
      if (!signer) throw new ChainError(`No signature available for ${who}`, "signature");
      signed.push(await this.signEntry(entry, p.validUntil, signer));
    }
    return this.submit(source, p, signed);
  }

  async deploy(source: Keypair, wasm: Uint8Array, args: xdr.ScVal[] = []): Promise<{ contractId: string; wasmHash: string; uploadTx: string; createTx: string }> {
    const run = async (op: xdr.Operation) => {
      const raw = new TransactionBuilder(await this.server.getAccount(source.publicKey()), { fee: "10000000", networkPassphrase: this.passphrase }).addOperation(op).setTimeout(120).build();
      const sim = await this.server.simulateTransaction(raw);
      if (rpc.Api.isSimulationError(sim)) throw simulationError(sim.error);
      const tx = rpc.assembleTransaction(raw, sim).build(); tx.sign(source);
      return this.send(tx);
    };
    const up = await run(Operation.uploadContractWasm({ wasm }));
    const wasmHash = up.returnValue!.toXDR().slice(-32);
    const { Address } = await import("@stellar/stellar-sdk");
    const cr = await run(Operation.createCustomContract({ address: Address.fromString(source.publicKey()), wasmHash, constructorArgs: args, salt: crypto.getRandomValues(new Uint8Array(32)) }));
    return { contractId: scValToNative(cr.returnValue!), wasmHash: [...wasmHash].map((b) => b.toString(16).padStart(2, "0")).join(""), uploadTx: up.txHash, createTx: cr.txHash };
  }
}
