---
title: Python HTTP integration guide
group: Guides
order: 22
summary: Call the Clearing API from Python with requests: solve, verify and sign in with a Testnet key.
---
There is no Python SDK. The API is plain JSON over HTTPS; use `requests`.

## Solve and verify

```python
import json, requests
API = "http://localhost:8787"
snapshot = json.load(open("flagship-snapshot.json"))
r = requests.post(f"{API}/v1/solve", json={"snapshot": snapshot}, timeout=30)
r.raise_for_status()
body = r.json()
print(body["verdict"]["verified"], body["result"]["D"])
```

Runnable at a fixed revision: [examples/verify_certificate.py](https://github.com/ometere123/clearing-confidential/blob/work/examples/verify_certificate.py) (also checks that a tampered result is rejected).

## Sessions

Sign in with a throwaway Testnet key using `stellar_sdk` (`pip install stellar-sdk`): request `/v1/session/challenge`, sign `"Stellar Signed Message:\n" + message` (SHA-256 then Ed25519), post `address`, `nonce` and `signature_b64` to `/v1/session/verify`. Use a `requests.Session` so the httpOnly cookie is kept, and send the returned `csrf_token` as `x-csrf-token` on every non-GET call along with a fresh `Idempotency-Key` per logical operation. The protocol is demonstrated in [wallet-login.mjs]( https://github.com/ometere123/clearing-confidential/blob/work/examples/wallet-login.mjs).

Settlement approvals require signing Soroban authorization entries; use the hosted app with Varial or the Node SDK. The Python example above covers read, solve and verify only.
