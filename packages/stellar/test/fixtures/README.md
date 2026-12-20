# Upstream Standard Clearing reference vectors

`upstream-clearing-settlement-bundle.json` and `upstream-clearing-transaction-evidence.json` are public Testnet sample records inherited from the read-only `ometere123/clearing` source baseline `a32bd52984b5949a0da6693bab698ec1acde8084`.

They are retained only to exercise offline parsing and mocked RPC verification of the bundle format. Tests do not submit transactions, contact the referenced contracts, or treat these records as Clearing Confidential deployment or settlement evidence. The default CCC verifier trust-anchor list is empty. These vectors do not include secret keys.
