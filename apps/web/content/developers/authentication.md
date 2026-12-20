---
title: Authentication and authorization
group: Authentication
order: 10
summary: Wallet-signed challenge, cookie sessions, CSRF and roles. There are no API keys.
---
## Flow

1. `POST /v1/session/challenge` with your Stellar address → `{ nonce, message }`.
2. Sign `message` with the account key using the SEP-53 message-signing convention.
3. `POST /v1/session/verify` with `{ address, nonce, signature }` (signature is **base64**) → sets the httpOnly `clearing_session` cookie and returns a `csrf_token`.
4. For every `POST`/`DELETE`, send the cookie plus header `x-csrf-token: <csrf_token>`.

```javascript
import { Keypair, hash } from "@stellar/stellar-sdk";
const kp = Keypair.fromSecret(process.env.TESTNET_SECRET);
const { nonce, message } = await (await fetch(`${API}/v1/session/challenge`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ address: kp.publicKey() }) })).json();
const payload = hash(Buffer.concat([Buffer.from("Stellar Signed Message:\n"), Buffer.from(message)]));
const signature = Buffer.from(kp.sign(payload)).toString("base64");
```

The complete, tested script is `wallet-login.mjs` in [Downloads](/developers/downloads).

## Roles

`reviewer < accountant < treasury_approver < owner`. A role is required per endpoint (shown on each endpoint page). Missing role → `403 FORBIDDEN`; non-members get `404 NOT_FOUND` so existence is not disclosed.

## Security notes

- The session token is stored server-side only as a SHA-256 hash.
- Cookie: httpOnly, SameSite=Lax, Secure over HTTPS.
- Cross-origin mutations are rejected. CORS allows credentials only for configured origins.
- Roles gate application operations. They never grant on-chain authority; Soroban authorization is separate.
