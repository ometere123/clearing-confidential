# Research prototype UI

Serve the repository root using a static HTTP server and open `/apps/web/`. For example, from the repository root:

```sh
python3 -m http.server 3000 --bind 127.0.0.1
```

The commitment demo uses browser Web Crypto and the same SHA-256 preimage encoding as `packages/privacy-core`: UTF-8 domain, NUL, UTF-8 context, NUL, 32 random salt bytes, NUL, canonical JSON. The page has no API, analytics or third-party assets. It does not send entered values to an application endpoint. Use synthetic data only; the hosting server, browser extensions and device remain outside the protection boundary.

The page links to a separately deployed Testnet Groth16 experiment and its valid and failed transaction records. That circuit proves only that a hidden synthetic 64-bit amount opens a Poseidon commitment and is under a public cap. It is not the local SHA-256 commitment demo. The circuit, setup and statement boundaries are explained in `CRYPTOGRAPHIC_ARCHITECTURE.md` and `KNOWN_LIMITATIONS.md`.

No clearing computation, obligation registration, participant authorization, wallet connection or settlement is implemented. The UI labels each demonstration's scope and shows the public Testnet evidence and its setup limitation.
