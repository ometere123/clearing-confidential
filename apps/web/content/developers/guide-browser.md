---
title: Browser integration guide
group: Guides
order: 20
summary: Sign in with Varial, keep the session and CSRF token, and send an idempotent mutation from a web page.
---
Clearing has no API keys. A browser integration proves wallet ownership with a signed challenge, then uses the httpOnly session cookie plus a CSRF token. Use Testnet and a disposable account only.

## 1. Connect Varial (formerly Freighter)

```ts
import { requestAccess, signMessage, getNetworkDetails } from "@stellar/varial-sdk";

const net = await getNetworkDetails();
if (net.networkPassphrase !== "Test SDF Network ; September 2015") throw new Error("Switch Varial to Testnet");
const { address } = await requestAccess();
```

## 2. Sign in (SEP-53 challenge)

```ts
const API = "http://localhost:8787";
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(API + path, { method: "POST", credentials: "include", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }).then(async r => ({ r, j: await r.json() }));

const ch = await post("/v1/session/challenge", { address });
const signed = await signMessage(ch.j.message, { address });
const v = await post("/v1/session/verify", { address, nonce: ch.j.nonce, signature_b64: toBase64(signed.signedMessage) });
// signedMessage holds the signature bytes (or a base64 string, depending on the Varial SDK version): send base64 of the 64 raw signature bytes.
const csrf = v.j.csrf_token; // keep in sessionStorage, never in a URL or log
```

The session cookie is httpOnly and is only accepted from the configured app origin; calls from another origin are refused (CORS and Origin check). A page on your own domain therefore cannot mutate; call the API from a server (see the Node.js guide) or use the hosted app.

## 3. CSRF and recovery

Every mutating request carries `x-csrf-token`. If the tab loses its token (new tab, cleared sessionStorage) but still holds the cookie, call `POST /v1/session/csrf` to rotate and receive a fresh one; the old token stops working. If a request still returns 403 `FORBIDDEN`, rotate once and retry once.

## 4. Idempotent mutations

Send a new `Idempotency-Key` for each new logical operation and reuse the same key only when retrying the same request. A key reused with a different body is rejected.

```ts
const key = crypto.randomUUID();
await post(`/v1/orgs/${org}/snapshots`, { obligation_ids }, { "x-csrf-token": csrf, "idempotency-key": key });
```

## 5. Wallet signatures

Settlement approvals are Soroban authorization entries signed in Varial (`signAuthEntry`). Always check that Varial's active account is the account you signed in as before asking it to sign; the Clearing app does this and refuses to sign otherwise. Only Varial has been verified with the genuine extension; see [Wallets](/docs/wallets).

Reference implementation at a fixed revision: [apps/web/lib/wallet.ts](https://github.com/ometere123/clearing-confidential/blob/work/apps/web/lib/wallet.ts).
