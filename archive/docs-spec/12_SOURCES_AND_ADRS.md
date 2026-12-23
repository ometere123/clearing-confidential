# Sources, decisions and open questions

Planning date 13 Dec 2026. Public sources were reviewed in prior competitive sweep and technical documentation rechecked for this package. Competitor claims are authors' documentation, not independent audits or reproduced test runs. Official DoraHacks pages previously inaccessible in web retrieval; corroborating listings below, confirm exact rules with organizer before scoring work.

## Competition and ecosystem
- https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail
- https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules
- https://lumenloop.com/events/stellar-hacks-full-orbit — window and Testnet/Mainnet eligibility
- https://devgrantsdaily.com/items/2026-12-11-stellar-hacks-full-orbit/ — rule summary
- https://www.hackathonradar.com/database/hackathon/stellar-hacks-full-orbit-2026 — prize/rubric summary
- https://stellar.org/foundation/strategy — ecosystem alignment
- https://developers.stellar.org/ — current supported tooling and guides
- https://developers.stellar.org/docs/build/guides/freighter/sign-soroban-xdrs
- https://developers.stellar.org/docs/build/guides/storage/use-persistent
- https://developers.stellar.org/docs/tools/cli/cookbook/restore-contract-storage
- https://developers.stellar.org/docs/build/guides/testing/differential-tests
- https://developers.stellar.org/docs/tools/lab/quickstart-with-lab
- https://developers.stellar.org/docs/build/guides/dapps/soroban-contract-init-template
- https://faucet.circle.com/ — test token faucet, verify official issuer/current support
- https://lab.stellar.org/ — inspect/prepare Stellar transactions

## Architecture decision records (proposed, verify as implemented)
ADR-01 Stellar Testnet only: genuine network without real funds; no mainnet. ADR-02 single asset: exact accounting, no FX execution or oracle risk; cross-asset later. ADR-03 direct noncustodial settlement: no mandatory common collateral; cannot promise execution if balances change. ADR-04 exact network-flow optimizer with independent reduced-cost certificate: strong auditable result without ZK; scope and model limits explicit. ADR-05 bounded all-or-nothing extension: exact enumerated small branches, otherwise feasible-only or partition; no NP-hard optimization disguised as flow. ADR-06 all-party exact authorization: no trusted solver/relayer, UX complexity accepted. ADR-07 persistent ledger state and event archive: TTL restore and replay integrity mandatory. ADR-08 web-first independent implementation with an original layout and a distinct color palette. ADR-09 (amended) Cloudflare D1 coordination via Hono Workers, ledger authoritative: hosted persistence for collaboration, no funds/keys; Postgres/Supabase removed. ADR-13 Durable Objects only for proposal single-flight (SQLite-backed per platform rule, scratch only). ADR-14 R2 for private documents, SHA-256 commitment. ADR-15 money as TEXT decimals, no SQL arithmetic. ADR-16 Cron Triggers with D1 leases for indexing. ADR-10 fee-free testnet protocol + separate sponsor fee: simplify correctness; business fee later. ADR-11 no artificial technology integrations: favor meaningful Soroban and smart-account usage. ADR-12 benchmark includes sequential reuse and negative outcomes: no exaggerated capital claims.

## Unresolved items
Cloudflare account authorization and plan tier (Workers Paid needed for 1000 queries/invocation and higher CPU), STRICT-table and WASM-size behaviour on actual D1/Workers, stellar-sdk under nodejs_compat, Workers Rate Limiting availability, Exact official eligibility and permitted early work, current SDK/CLI compatibility, wallet multi-auth support and smart-account kit version, Circle faucet and issuer availability, network resource caps and reset schedule, actual data privacy/legal enforceability, real customer validation, competitor full field and final submission revisions, actual optimization performance and live deployment. These are validation gates, not assumptions to treat as solved. No implementation was created in this package; all test vectors and figures are mathematical examples, no testnet evidence or winning guarantee.
