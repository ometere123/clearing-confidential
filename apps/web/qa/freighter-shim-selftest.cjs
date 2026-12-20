// Local-only self-check for the disposable browser signer. This never submits
// a transaction or writes a generated test key to disk or stdout.
const assert = require("node:assert/strict");
const { Account, Asset, Keypair, Operation, TransactionBuilder } = require("@stellar/stellar-sdk");
const { install, PASS } = require("./freighter-shim.cjs");

async function main() {
  const keypair = Keypair.random();
  const controls = { rejectNextTransaction: true };
  let sign;
  const page = {
    exposeFunction: async (_name, fn) => { sign = fn; },
    addInitScript: async () => {},
  };
  await install(page, keypair, controls);
  const transactionXdr = new TransactionBuilder(new Account(keypair.publicKey(), "1"), {
    fee: "100",
    networkPassphrase: PASS,
  })
    .addOperation(Operation.payment({ destination: keypair.publicKey(), asset: Asset.native(), amount: "1" }))
    .setTimeout(30)
    .build()
    .toXDR();

  const declineOnce = await sign("SUBMIT_TRANSACTION", { transactionXdr, networkPassphrase: PASS });
  assert.equal(declineOnce.error, "Test signer declined this request");

  const signed = await sign("SUBMIT_TRANSACTION", { transactionXdr, networkPassphrase: PASS });
  assert.equal(signed.signerAddress, keypair.publicKey());
  assert.equal(TransactionBuilder.fromXDR(signed.signedTransaction, PASS).signatures.length, 1);

  controls.rejectAtTransactionRequest = 3;
  const declineAtRequest = await sign("SUBMIT_TRANSACTION", { transactionXdr, networkPassphrase: PASS });
  assert.equal(declineAtRequest.error, "Test signer declined this request");
  assert.deepEqual(
    { requests: controls.transactionRequests, accepted: controls.signedTransactions, declined: controls.rejectedTransactions },
    { requests: 3, accepted: 1, declined: 2 },
  );
  process.stdout.write("Freighter shim self-check passed: targeted declines and signed Testnet XDR.\n");
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
