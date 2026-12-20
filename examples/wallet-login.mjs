// Sign in to the Clearing API with a Stellar TESTNET key (SEP-53 style message signature) and print your session.
// Usage: TESTNET_SECRET=S... node wallet-login.mjs      (needs: npm i @stellar/stellar-sdk). Use a throwaway Testnet key only.
import { Keypair, hash } from "@stellar/stellar-sdk";
const API = process.env.CLEARING_CONFIDENTIAL_API_ORIGIN ?? "http://localhost:8787";
const kp = process.env.TESTNET_SECRET ? Keypair.fromSecret(process.env.TESTNET_SECRET) : (console.error("No TESTNET_SECRET set: generating a throwaway key."), Keypair.random());
const call = async (method, path, body, headers = {}) => { const r = await fetch(API + path, { method, headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) }); return { r, j: await r.json() }; };
const ch = await call("POST", "/v1/session/challenge", { address: kp.publicKey() });
const signature = Buffer.from(kp.sign(Buffer.from(hash(Buffer.from("Stellar Signed Message:\n" + ch.j.message))))).toString("base64");
const v = await call("POST", "/v1/session/verify", { address: kp.publicKey(), nonce: ch.j.nonce, signature_b64: signature });
if (!v.r.ok) throw new Error(JSON.stringify(v.j));
const cookie = v.r.headers.get("set-cookie").split(";")[0];
console.log("signed in as", v.j.address, "| organizations:", v.j.orgs.length, "| csrf token received:", !!v.j.csrf_token);
const me = await call("GET", "/v1/session", undefined, { cookie });
console.log("GET /v1/session ->", me.j);
