// Freighter-PROTOCOL test signer (NOT the real Freighter extension). Speaks the window.postMessage protocol
// @stellar/freighter-api uses, signing with a disposable Testnet Keypair held in Node (never in the page).
const { Keypair, Transaction, hash, xdr } = require("@stellar/stellar-sdk");
const PASS = "Test SDF Network ; September 2015";
async function install(page, kp, controls = {}) {
  const pub = kp.publicKey();
  await page.exposeFunction("__clrSign", (type, p) => {
    if (type === "SUBMIT_TRANSACTION") {
      controls.transactionRequests = (controls.transactionRequests || 0) + 1;
      const targetedDecline = controls.rejectNextTransaction || controls.rejectAtTransactionRequest === controls.transactionRequests;
      if (targetedDecline) { controls.rejectNextTransaction = false; controls.rejectAtTransactionRequest = undefined; controls.rejectedTransactions = (controls.rejectedTransactions || 0) + 1; return { error: "Test signer declined this request" }; }
      const tx = new Transaction(p.transactionXdr, p.networkPassphrase || PASS); tx.sign(kp); controls.signedTransactions = (controls.signedTransactions || 0) + 1; return { signedTransaction: tx.toXDR(), signerAddress: pub };
    }
    if (type === "SUBMIT_BLOB") { const sig = kp.sign(hash(Buffer.from("Stellar Signed Message:\n" + p.blob))); return { signedBlob: Buffer.from(sig).toString("base64"), signerAddress: pub }; }
    if (type === "SUBMIT_AUTH_ENTRY") { const sig = kp.sign(hash(Buffer.from(p.entryXdr, "base64"))); return { signedAuthEntry: Buffer.from(sig).toString("base64"), signerAddress: pub }; }
    return {};
  });
  await page.addInitScript(({ pub, PASS }) => {
    window.addEventListener("message", async (ev) => {
      const d = ev.data; if (ev.source !== window || !d || d.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      let r = {};
      switch (d.type) {
        case "REQUEST_CONNECTION_STATUS": r = { isConnected: true }; break;
        case "REQUEST_ALLOWED_STATUS": case "SET_ALLOWED_STATUS": r = { isAllowed: true }; break;
        case "REQUEST_ACCESS": case "REQUEST_PUBLIC_KEY": r = { publicKey: pub }; break;
        case "REQUEST_NETWORK_DETAILS": r = { networkDetails: { network: "TESTNET", networkName: "Test Net", networkUrl: "https://horizon-testnet.stellar.org", networkPassphrase: PASS, sorobanRpcUrl: "https://soroban-testnet.stellar.org" } }; break;
        default: r = await window.__clrSign(d.type, d);
      }
      window.postMessage({ source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: d.messageId, ...r }, window.location.origin);
    });
  }, { pub, PASS });
}
module.exports = { install, PASS };
