# Bounded inventory-to-transfer relation (research only)

This experiment links the existing V2 inventory byte encodings and salted JSON commitment format to Clearing's bounded weighted objective. It is a fixed-shape research circuit, not a confidential settlement protocol or an architecture selection.

The generated circuit fixes a synthetic Testnet network, inventory contract, round, expiry, asset label, three account addresses, two obligation IDs, ciphertext digests, versions, graph and weights in its source. Both obligations are accepted, indivisible, and have amounts from 100 to 199; each participant's balance and debit cap is in the same range; reserves and net receipt floors are zero. It opens all three policy commitments and both obligation commitments using the existing canonical JSON and domain-separated SHA-256 encoding. It reconstructs the V2 policy, complete inventory and accepted inventory roots using the exact Soroban/XDR byte layouts, then constrains the selected feasible branch to maximize weighted discharge, maximize total discharge, and minimize cash movement. The two public amounts correspond to the fixed graph's recipient transfers. The checks cover all four indivisible branches within this domain.

A verifier must independently obtain authentic current on-chain roots and bind the circuit's fixed network, contract, round, expiry, asset and participant data to its authorization and settlement state. The circuit does none of this and does not prove the stored ciphertext encrypts the separately committed opening. The fixture round and ciphertext digests are synthetic and not deployed. There is no replay protection, participant signature validation, Soroban UltraHonk verifier, atomic transfer, receipt or settlement integration. The public fixed graph and transfer amounts can reveal per-obligation values by inference. The local prover receives the entire synthetic witness. These facts prevent using the experiment for confidential or real financial data.

`fixed-sha256.nr` uses the pinned Noir standard-library SHA-256 compression function with fixed-length FIPS 180-4 padding. The byte and padding adapter is new, unaudited experiment code; `inventory-hash-vectors.mts` compares lengths 1, 55, 56, 63, 64, 65, 128 and 512 against Node's SHA-256. Independent circuit and implementation review is required. The financial candidate function is from this repository's existing UltraHonk experiment; no external academic implementation is copied.

## Reproduce

The experiment uses the existing pinned `experiments/ultrahonk` npm dependencies (`@noir-lang/noir_wasm` / `noir_js` 1.0.0, bb.js 5.3.0). From the repository root:

```sh
pnpm exec tsx experiments/ultrahonk/scripts/inventory-hash-vectors.mts
CC_INVENTORY_TEST_SEED=0 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-new pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts --prove
CC_INVENTORY_FIXTURE_NAME=fixtures-new pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

Install the experiment's pinned npm dependencies as described in `../README.md` if missing. `--write-source` regenerates the checked-in source selected by `CC_INVENTORY_RELATION` (the default is `indivisible-star-v1`); ordinary runs require that source to match and do not overwrite it. `--prove` refuses to overwrite an existing fixture. The optional seed controls synthetic financial test values only; salt bytes always come from the OS random generator. Salts and witness values stay in memory and are not emitted as artifacts. `CC_INVENTORY_WORK_DIR` and `CC_ULTRAHONK_CRS_DIR` can redirect working files and the public CRS cache root. Each Barretenberg profile uses its own subdirectory (`bb-default-v1` or `bb-srs-1048576-v1`), avoiding same-named file collisions when source families switch SRS size. Existing entries are hash-checked before library initialization and the complete set is checked again after any download. These profiles have different same-named compressed BN254 G1 files; mismatched, missing-after-initialization, directory or symlink cache entries fail closed with hash-only diagnostics. The pins come from the repository's previously successful, publicly verified fixtures. CRS downloads use public Aztec endpoints and the proof uses the EVM/Keccak full-ZK mode; it is not a Stellar-compatible verifier. CRS ceremony provenance and independent review remain open. Files saved for a proof are its public inputs, proof, verification key and run metadata.

`pnpm exec tsx experiments/ultrahonk/scripts/regenerate-inventory-sources.mts` checks all 18 synthetic circuit source families; add `--write` after an intentional generator change to refresh those `.nr` files, then review the diff and regenerate affected proof/key artifacts. The context-specific Testnet circuit is excluded because it embeds a particular public round context. CI also runs `inventory-source-repro-test.mts` across eight count, policy-seed, accepted-mask, record-ID-seed and ciphertext-seed combinations. It checks that witness-only changes produce the same source hash. Both modes skip Noir compilation, witness creation and proof generation. Generated-source comparisons normalize CRLF/CR to LF; an actual mismatch reports both source hashes and relation context without printing potentially context-specific source bytes. Ordinary witness runs still compile the source and execute the mathematical/mutation checks.

The initial `fixtures-v1` proof was generated from an uncommitted runner; its circuit source hash is pinned in its result file. A second `fixtures-v2` proof was generated from clean commit `3b1b325946e76845195d0558a8a1dc8cf1e09744` with synthetic test seed 3. Each proof verified in a new process using only public artifacts, and changing a public input was rejected. Both have 180,809 ACIR gates (262,144 dyadic) and 9,536 proof bytes. The second run reported 24.378 s proving, 6.278 s verification and 823,808,000 bytes peak process RSS; exact tool, CRS and host metadata are in its result file. These are individual workstation measurements, not scalability bounds or on-chain costs. Source-level witness checks were repeated with synthetic seeds 0–15, comparing the objective, discharge and deterministic transfer plan against the inherited optimizer and independent certificate verifier. They also reject changed roots, an omitted record, altered ciphertext digest, transfer, openings, amount, policy and selection. Witness-generation rejection is not a substitute for an adversarial proof or an audit.

The local verifier pins the research circuit and verification-key hashes separately from fixture metadata. `CC_INVENTORY_EXPECTED_PUBLIC_INPUTS` may name a JSON array of 98 canonical public fields to compare byte-for-byte against the proof's public inputs. This optional comparison does **not** authenticate that expectation: a caller must independently obtain and validate current inventory roots, context and outputs. The pins identify experimental artifacts; they are not evidence of a security review, trustworthy setup, or that a live contract enforces the circuit. Tests reject a substituted key even with corresponding forged fixture metadata, and separately mutate every expected public field.

The research-only `inventory-state.mts` preflight reconstructs policy and inventory roots from a caller-supplied sealed snapshot, checks the fixed circuit metadata and expiry, and encodes its roots and explicit transfer values in the proof's exact public-input order. The synthetic prover uses that preflight and compares its result with generated proof fields. It does not authenticate the snapshot or ledger, verify participant approval, prevent a subsequent state change, verify ciphertext plaintext, or submit a transaction. The circuit's hardcoded synthetic round and ciphertext digests are not a live Testnet round. Do not use the preflight to authorize settlement.

## Partial-obligation star relation

`CC_INVENTORY_RELATION=partial-star-v1` selects a separate checked-in circuit (`generated-partial-star.nr`) and work directory. It keeps the same exact V2 policy, inventory and accepted-root byte commitments, but models exactly two divisible obligations from one debtor to two creditors. The first obligation has weight 2 and the second weight 1. The debtor has zero reserve and the recipients have zero receipt floors. For this fixed topology and these positive weights, the exact weighted optimum is `high = min(high amount, min(debtor balance, debtor spend cap))`, then `low = min(low amount, remaining capacity)`. This follows from the weight-2 edge strictly dominating the weight-1 edge per unit; there are no other capacities, paths, floors or discrete decisions in this relation. Amounts, balances and caps remain bounded to 100..199. Each result was cross-checked against the inherited exact optimizer and its independent certificate verifier.

Seeded witness runs 0 through 15 rejected changed roots, openings, transfers and nonoptimal partial outputs. A separate exhaustive oracle checked 2,100 small-domain capacity/amount cases across 60,125 feasible assignments and found the greedy optimum unique for every case. A local ZK proof was generated from seed 7 and verified by the prover process; a fresh-process public-only verifier also checks the committed proof fixture and rejects a changed public input. The fixture records 98 public fields, a 9,536-byte proof, a 1,888-byte verification key, 33.576 s proof generation, 9.258 s verification, and 869,167,104 bytes peak RSS on the recorded five-logical-CPU AMD EPYC environment. These are single-run local measurements. The source and verification-key hashes are separately pinned in `inventory-verifier-policy.mts` so fixture metadata cannot self-authorize another circuit or key.

This is a narrow extension, not general clearing. Both public recipient transfers disclose the exact per-obligation partial discharges for this star graph. The fixed participant identities, round, asset and ciphertext digests are compiled into the circuit. The synthetic prover knows all obligation and policy openings; ciphertext-to-opening consistency, real on-chain root freshness, participant signatures, current-state authorization, replay protection, Soroban verification and atomic settlement are absent. The public fixture is evidence that this relation can be proved and checked locally, not evidence of operator privacy or Stellar settlement. It remains experimental and cannot authorize assets.

## Policy-bound partial-obligation relation V2

`CC_INVENTORY_RELATION=partial-star-policy-v2` selects `generated-partial-star-policy-v2.nr`. It retains the fixed three-participant/two-record star and binds each participant's full policy commitment, including debtor reserve and recipient net-receipt floor. Amount, balance and debit-cap values are `[100,199]`; reserve and receipt-floor values are `[0,9]`. For the fixed weights 2/1, the circuit first satisfies both receipt floors, allocates remaining capacity to the higher-weight obligation, then allocates any remainder to the lower-weight obligation. The inherited optimizer and independent verifier agreed for synthetic seeds 0, 7 and 15. The separate exhaustive oracle covered 59,136 feasible combinations, 26,880 infeasible combinations and 887,216 feasible assignments.

The public fixture `fixtures-partial-star-policy-v2` contains a 9,536-byte full-ZK UltraHonk proof, 98 public fields and a 1,888-byte verification key. Local proving took 29.337 s, public verification took 6.748 s and sampled peak process RSS was 734,556,160 bytes. A fresh process accepted the proof without loading its witness and rejected an altered public input. Source/key pins are tested. The witness remained with the local synthetic prover. The fixed transfer values reveal each per-obligation discharge, and this circuit has no dynamic inventory, live-state authentication, participant signature relation, ciphertext-opening equality, Soroban verifier or settlement. It is not an operator-private or general Clearing proof.

To reproduce the witness/canonical checks with the committed circuit:

```sh
CC_INVENTORY_RELATION=partial-star-policy-v2 CC_INVENTORY_TEST_SEED=0 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
pnpm exec tsx experiments/ultrahonk/scripts/inventory-partial-policy-oracle.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-star-policy-v2 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Three-edge cycle net-output relation V1

`CC_INVENTORY_RELATION=partial-cycle-v1` selects `generated-partial-cycle-v1.nr`. It reconstructs the policy root and exact three-record inventory/accepted roots for a fixed directed cycle, opens all three policy and obligation commitments, and checks weighted discharge, total discharge and cash movement by testing all 125 candidate discharge triples. It supports amounts in `[1,4]`, balances and caps in `[10,19]`, reserves and receipt floors in `[0,9]`, and fixed edge weights 2/1/3. For equal objective scores, this experiment applies an edge-order lexicographic tie rule; parity with Clearing's optimizer for tied optima has not been established, so tied instances are outside the canonical claim. It only proves public settlement outputs where participant 0 is the sole net payer to participants 1 and 2. For the fixture, canonical discharges are 4/3/2, while the public net transfers are 1/1. The per-obligation discharge values are private circuit witnesses and are absent from the 98-field public statement.

The local full-ZK UltraHonk/EVM transcript fixture is 9,536 proof bytes with a 1,888-byte verification key. One proving run measured 35.019 s to prove, 9.583 s to verify, and 943,345,664 bytes process peak RSS. A fresh public-only process verified the proof and rejected a modified public field. Witness preflight rejects altered policy/inventory/accepted roots, an omitted record, a changed ciphertext digest, altered openings or policies, a changed transfer, and a nonoptimal discharge. The source/key pair is pinned and checked by tests. The proof result records that it was generated from a dirty worktree; the circuit source hash does match the committed generated circuit.

This is a larger but still fixed-shape experiment. Context, participant addresses, record IDs, ciphertext digests and record count are compiled into the circuit. It does not authenticate current chain state or participant authorization, prove that ciphertexts encrypt the committed openings, distribute the witness, resist an operator, verify on Soroban, or settle assets. Public net transfers can still reveal or permit inference about private obligations. This is not a final architecture or a settlement authorization.

Reproduce its local witness checks and public fixture verification with:

```sh
CC_INVENTORY_RELATION=partial-cycle-v1 CC_INVENTORY_TEST_SEED=0 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Three-edge cycle unique-optimum relation V2

`CC_INVENTORY_RELATION=partial-cycle-unique-v2` selects the separately versioned `generated-partial-cycle-unique-v2.nr`. It preserves V1 and its historical fixture. The V2 circuit compares the same fixed 125 discharge candidates and proves the weighted-discharge, total-discharge, then cash-minimization ordering. It additionally rejects any feasible candidate with the same complete objective tuple and a different discharge vector. This removes V1's unvalidated lexicographic tie-break from the accepted relation: V2 is defined only for instances with a unique optimum under the three canonical objectives. Tied instances are unsupported and must fail proving; this is not a claim that V2 supports Clearing's canonical tie behavior.

The fixed canonical fixture still has discharges `[4,3,2]`, objective `(17,9,2)`, and only participant 0's two net transfer amounts `[1,1]` in the public statement. Its public fixture is `fixtures-partial-cycle-unique-v2`; a second proof-generation fixture used by the video evidence is `fixtures-partial-cycle-unique-v2-video-2026-12-21`. Both UltraHonk/EVM full-ZK proofs are 9,536 bytes with 98 public fields and a 1,888-byte verification key. Across two local runs, proof generation took 34.887–39.406 s, in-process verification took 8.618–10.217 s, and peak RSS was 913,051,648–1,005,428,736 bytes. A fresh public-only process verified each proof and rejected a changed public field. Circuit and key hashes are pinned independently of fixture metadata. This is a two-run local measurement, not a scalability or Soroban cost result.

This V2 still has fixed participants, context, record IDs, ciphertext digests and inventory cardinality. It does not prove participant signatures, live chain freshness, equality between ciphertext plaintext and commitment openings, or operator-private/distributed witness handling. The proof is not verified in Soroban and cannot authorize settlement. The local synthetic prover saw all openings and policies. In particular, this bounded relation is evidence for one unique-optimum fixture, not an accepted-inventory proof for dynamic Clearing rounds.

The same checked-in circuit was also evaluated against 16 deterministic synthetic amount/policy openings (seeds 0–15). The witness-check harness matched Clearing's canonical optimizer, independent certificate verifier and net-transfer projection for all 16, while confirming 16 distinct opening fingerprints against the identical circuit source hash. Seed 7 additionally generated a separate 9,536-byte proof; a fresh public-only process verified it and rejected an altered public input. That run took 36.496 s to prove, 9.107 s to verify and sampled 933,826,560 bytes peak RSS. Its synthetic opening fingerprint is `f579e0354ba1889e48895f5b434a1e861930861fe25c7d9ad3824c4305c4bf3d`; the public projection is `(W,D,cash)=(17,9,2)` and transfers `[1,1]`. These checks vary numeric openings and policy values only: IDs, addresses, context, asset, graph shape and cardinality are still fixed. The private opening itself is not written to the repository.

Reproduce the 16 seeded checks and verify the seed-7 public-only proof with:

```sh
python3 experiments/ultrahonk/scripts/test_cycle_seed_coverage.py
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-unique-v2-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

Reproduce the source-level differential and adversarial witness checks, followed by fresh-process public proof verification, with:

```sh
CC_INVENTORY_RELATION=partial-cycle-unique-v2 CC_INVENTORY_TEST_SEED=0 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-unique-v2 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Four-edge cycle unique-optimum relation V1

`CC_INVENTORY_RELATION=partial-cycle-four-unique-v1` is a separate fixed-shape relation with three participants and four accepted divisible obligations. It reconstructs all four obligation commitments and the accepted/inventory roots, searches all `5^4=625` discharge vectors, applies weights `[2,1,3,2]`, and rejects distinct candidates tied on weighted discharge, total discharge and cash movement. Its pinned fixture agrees with the inherited optimizer and independent certificate verifier: discharges `[4,3,2,1]`, `(W,D,cash)=(19,10,3)`, public transfers `[2,1]`. No per-obligation discharge appears in the 98-field public statement.

The same circuit source also has a second proof fixture with a distinct policy opening generated by seed 7. It changes balances, caps, reserves and receipt floors within the circuit's stated bounds while retaining the same public output. This is a second valid witness for the fixed four-record relation; it does not vary participant addresses, record IDs, asset, round context, topology or cardinality.

The full-ZK UltraHonk proof is 9,920 bytes with a 1,888-byte verification key. Local generation took 43.082 s, public verification 12.863 s, key generation 11.695 s and sampled peak RSS 1,025,257,472 bytes. A fresh process verified the public fixture without a witness and rejected a modified public field. The circuit source hash is `4cafd85efcacd2c34c45d9e385014595048d742e1af898a19c07fdd2eaf98070`; verification-key hash is `c1deda4a7e695b28e08eb08f50759ee2e3a5faede92bf6395613f2aa6a5ac768`.

This expands only the fixed accepted-record count from three to four. Participants, round, asset, IDs, ciphertext digests, topology and amount/policy bounds remain compiled or fixed. It is one local synthetic proof; tied outcomes are rejected. There is no operator-private prover, participant signature proof, ciphertext/opening equality, dynamic current-state linkage, Soroban verification, settlement or recovery.

Reproduce the bounded witness checks and fresh-process public verification with:

```sh
CC_INVENTORY_RELATION=partial-cycle-four-unique-v1 CC_INVENTORY_TEST_SEED=0 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-four-unique-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
CC_INVENTORY_RELATION=partial-cycle-four-unique-v1 CC_INVENTORY_VARY_FOUR_CYCLE_POLICIES=1 CC_INVENTORY_TEST_SEED=7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_RELATION=partial-cycle-four-unique-v1 CC_INVENTORY_VARY_FOUR_CYCLE_POLICIES=1 CC_INVENTORY_TEST_SEED=7 CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-four-unique-v1-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts --prove
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-four-unique-v1-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Exact-count bounded cycle relation

`CC_INVENTORY_RELATION=partial-cycle-dynamic-count-v1` extends the four-slot circuit to accept an exact accepted-record count of 2, 3, or 4 in one source and verification key. The private count selects the corresponding canonical inventory and accepted-root encodings, including the count in each root header; the selected roots are public proof inputs. Inactive slots are constrained to zero amount and discharge. The witness harness checks each of the three count branches against the inherited optimizer and certificate verifier. Local public-only UltraHonk fixtures prove count 2 and count 4 with distinct private amount openings under the same source/key.

This is bounded count support, not arbitrary inventory support. Participant addresses, round/context, asset label, IDs, record topology, ciphertext digests and policy record set remain fixed by the checked-in source. Each active amount is a private opening constrained to `[1,4]`; inactive slots are zero. The default fixture uses `[4,3,2,1]`, while the count-4 seed-7 proof varies the amount openings and produces `(W,D,cash)=(18,10,5)` with public transfers `[3,2]`. It does not authenticate who registered or accepted an obligation, prove ciphertext/plaintext equality, authenticate current chain state, hide the witness from the prover, or supply a Soroban verifier. It also rejects distinct candidates tied on the full canonical objective tuple. No settlement is enabled.

Reproduce the exact-count checks and verify the pinned public fixture with:

```sh
for count in 2 3 4; do
  CC_INVENTORY_RELATION=partial-cycle-dynamic-count-v1 CC_INVENTORY_DYNAMIC_COUNT="$count" pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
done
CC_INVENTORY_RELATION=partial-cycle-dynamic-count-v1 CC_INVENTORY_DYNAMIC_COUNT=4 CC_INVENTORY_VARY_DYNAMIC_AMOUNTS=1 CC_INVENTORY_TEST_SEED=7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-dynamic-count-v1-count2 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-dynamic-count-v1-count4-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Private obligation-ID relation

`CC_INVENTORY_RELATION=partial-cycle-private-ids-v1` extends the bounded dynamic-count relation with four private 32-byte obligation IDs. Each ID is inserted into the canonical obligation-opening commitment and the corresponding V2 inventory/accepted-root record. A pairwise circuit constraint rejects duplicate active IDs. The witness harness exercises counts 2, 3 and 4 with a deterministic ID seed, changes a private ID, and constructs a self-consistent duplicate-ID commitment/root encoding to verify that the circuit rejects the duplicate rather than only a stale root.

The pinned count-4 seed-7 fixture contains a 9,920-byte UltraHonk proof with 98 public fields and a 1,888-byte VK. Fresh public-only verification passed without loading a witness and rejected a changed public input. The local run measured 66.135 s proving, 17.595 s verification, 17.373 s key generation and 1,364,492,288 B peak RSS; ACIR size is 456,617 gates (524,288 dyadic). Source hash `42796a62790a2e3f622a1b7ad3ecf04c8570b6db40fa54faf89af89ab5517ec6`, VK hash `db57aade375aa9f6c390501f67613efe0da532c9dbfb30f76599836067e8eddc`, proof hash `d13ad347c1d94b82342e24a82fc5f9a2743b97beb930ff4f59689c16a2e9a1fa`. Its public clearing output is `(W,D,cash)=(19,10,3)` and two public net transfers `[2,1]`; per-invoice discharges and IDs are not public proof inputs.

This relation still fixes the three participant addresses, directed-cycle topology, round, asset label, ciphertext digests, policy set and bounded amount/policy ranges in the circuit source. It does not prove participant-origin authorization, ciphertext/opening equality, live ledger freshness or general inventory completeness; the local prover saw the complete synthetic witness. It rejects tied objective outputs rather than proving Clearing's general tie behavior. It has no Soroban verifier or settlement. This is experimental accepted-root linkage for a bounded synthetic graph, not operator-private clearing.

Reproduce the seeded count branches and verify the public fixture with:

```sh
for count in 2 3 4; do
  CC_INVENTORY_RELATION=partial-cycle-private-ids-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_COUNT="$count" pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
done
CC_INVENTORY_RELATION=partial-cycle-private-ids-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_COUNT=4 CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-private-ids-v1-count4-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts --write-source --prove
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-private-ids-v1-count4-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Private record digest relation

`CC_INVENTORY_RELATION=partial-cycle-private-records-v1` extends the private-ID circuit with four private ciphertext-digest inputs. Every active digest is included in the exact inventory and accepted-root record encoding. The witness harness confirms that changing a digest while keeping roots stale fails, and that a changed digest with the corresponding recomputed inventory and accepted roots passes. It also repeats the private-ID uniqueness attack. Counts 2, 3 and 4 match the inherited optimizer and independent certificate verifier under the same circuit source.

The count-4 seed-7 full-ZK UltraHonk fixture has 9,920 proof bytes, 98 public fields and a 1,888-byte VK. A fresh process verified it from public artifacts only and rejected a modified public input. The measured single run took 66.445 s to prove, 16.186 s to verify and 18.806 s to derive the VK, with 1,305,100,288 B peak RSS and 457,152 ACIR gates (524,288 dyadic). The output matches `(W,D,cash)=(19,10,3)` and transfers `[2,1]`. Source hash `518d90cec58554a4387d98cc81f35717e9feb1ff21a4d7691506badf2a7b82f6`, VK hash `aaace65d479437deccd6dc2c3f439c768a469ad94d7a8617c806a174a42ef5fd`, proof hash `f4228d4fae768987bec03164efacd3a6d3b310b7491b6289ecc27d3ec44e146f`. A private aggregate fingerprint is `205b15c54322bfdf1f864aae2f31ce5862595b959be637fac5784a7dae853e81`; individual digests are not stored in the public fixture.

The ciphertext digest is a private witness field bound to the root, but the relation does not prove that any ciphertext decrypts to the committed obligation opening. It still fixes participant addresses, topology, round, asset label and policy set; the local prover sees the witness; tied objective outputs are unsupported; no authenticated current chain state, participant-origin proof, Soroban verification, settlement or recovery exists. This improves private record-field flexibility, not operator privacy.

Reproduce the 2/3/4 witness checks and verify the public fixture with:

```sh
for count in 2 3 4; do
  CC_INVENTORY_RELATION=partial-cycle-private-records-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 CC_INVENTORY_DYNAMIC_COUNT="$count" pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
done
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-private-records-v1-count4-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Opening-attestation-root linkage relation V1

`CC_INVENTORY_RELATION=partial-cycle-opening-root-v1` extends the bounded four-record cycle relation with the contract's `CC-OPENING-ATTESTATION-ROOT-V1` byte encoding. The circuit privately opens four obligation commitments, reconstructs the policy, full inventory, accepted inventory and creditor-attestation aggregate roots, proves the unique optimum over all 625 bounded discharge vectors, and binds the two public net-transfer amounts. The statement has 130 public fields: four 32-byte roots and two `u16` transfers. Record IDs, obligation amounts, policies, salts, individual discharges, ciphertext digests and assertion digests remain private witness fields. The transfer addresses and amounts remain public and may reveal information about invoices.

This relation is restricted to exactly three fixed participant addresses, one fixed cycle topology and asset, four accepted divisible obligations, amounts `[1,4]`, balances and spend caps `[10,19]`, reserves and receipt floors `[0,9]`, and weights `[2,1,3,2]`. It rejects any feasible objective tie rather than proving the inherited solver's tie behavior. The fixture roots were assembled locally using the V3 contract address as a domain separator; the synthetic round and roots were not read from or authorized by Testnet. The experiment is therefore a root-linked cryptographic relation, not proof of a live clearing round.

The root includes creditor assertion digests as private inputs. The circuit proves that these exact digests, and the same IDs, versions, creditor addresses, commitments and ciphertext hashes, form the public aggregate root. It does not verify participant signatures or recompute the assertion digests. In a future live integration, this relies on the V3 contract's authorization and root-sealing checks; a Soroban verifier would still need to compare the proof's public roots with fresh contract state and enforce all round approvals. This design keeps expensive signature hashing out of the circuit while making that trust boundary explicit.

The first attempt recomputed four assertion digests inside Noir. That increased the CRS requirement from 524,288 to 1,048,576 points and failed against the available 524,288-point file. The successful relation supplies the contract-validated digests as private witness inputs and hashes their aggregate with the record fields. This is a deliberate constraint-size tradeoff, not evidence that signature validation is unnecessary.

The full-ZK UltraHonk fixture `fixtures-partial-cycle-opening-root-v1-count4-seed7` has a 9,920-byte proof, 130 public fields and a 1,888-byte verification key. One local run measured 49.437 s proof generation, 11.562 s public verification, 13.170 s verification-key derivation and 1,051,803,648 B peak RSS; the circuit reported 358,013 gates (524,288 dyadic). A fresh process verified the public proof without loading a witness and rejected an altered public input. Source hash `73d492a61d824b29cb5449bd5e7c5d99b2248f48da75a12a835aef8d22f85131`, VK hash `ac08df7a8bea8536566aab19ed570eccd3c4309cfde47c6a49c8418627dcbb5c`, proof hash `9abc1b253d51b69fe86826b770286fa5c46ddfedb8235045550b6a3001ba108f`. These are one-host synthetic measurements. No Soroban verifier, live-state freshness check, operator-private proving or settlement is implemented.

Reproduce the witness checks, proof generation and fresh public-only verification with:

```sh
CC_INVENTORY_RELATION=partial-cycle-opening-root-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts --write-source
CC_INVENTORY_RELATION=partial-cycle-opening-root-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-v1-count4-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts --prove
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-v1-count4-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Two-record opening-root relation V1

`partial-cycle-opening-root-count2-v1` is a separate bounded relation for exactly two accepted obligations, using the first two participant edges of the same three-party path. It reconstructs the V3 policy, inventory, accepted and creditor-assertion roots from two active obligation openings and constrains the other two optimization slots to zero. The public statement remains 130 fields. In its pinned fixture, the inherited optimizer and independent certificate verifier agree with discharges `[4,3]`, objectives `(W,D,cash)=(11,7,4)` and public transfers `[1,3]`. The W/D/cash tuple is fixture metadata and is not part of the proof public inputs. Across deterministic seeds 0, 7 and 15, the witness checks also vary active amounts and balance/cap/reserve/receipt-floor policies within the circuit bounds and match the canonical solver. The relation searches the same bounded four-variable domain, so its fixed two-edge case compares all 625 candidate vectors; inactive slots can only be zero. It rejects tied optima.

Fixture `fixtures-partial-cycle-opening-root-count2-v1-seed7` has a 9,536-byte full-ZK UltraHonk proof and a 1,888-byte verification key. One local run measured 29.910 s proof generation, 7.646 s public verification, 9.308 s key derivation, 966,471,680 B sampled peak RSS and 218,318 ACIR gates (262,144 dyadic). Fresh public-only verification passed and a changed public field was rejected. Source hash `f3072b218ebd8eac80ec9655d31eea3b298fa4de9560e8e4b30b0401b12b83aa`, VK hash `0183a1a10e4453b7f29b8b3b35e187edce326a0bbd7941b72b56353e110c8c43`, proof hash `3ff7c4879047715d35d327f9944221a8f51b4d20e7ead2e9db795d3ebb6b6dc8`. These single-run measurements are not a Soroban cost result.

This circuit is still a local synthetic proof. Its round, participant roster, asset label and roots are not the current Testnet round; a two-record shape match alone is not chain-state binding. The local prover sees the witness. The circuit does not verify creditor signatures, decrypt ciphertexts, prove ciphertext/opening consistency, or implement confidential settlement. For this fixed path, the public transfers `[1,3]` exactly recover the private discharge values: the second obligation discharge is 3 and the first is 1+3=4. It is not settlement-enabled and does not establish operator privacy.

Reproduce the witness checks, then verify the committed public fixture without a witness:

```sh
CC_INVENTORY_RELATION=partial-cycle-opening-root-count2-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-count2-v1-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Dynamic-count opening-root relation V1

`partial-cycle-opening-root-dynamic-count-v1` uses one generated circuit and verification key for exact accepted-record counts 2, 3 or 4. The count is a private `u8` witness constrained to that set; the circuit reconstructs the corresponding complete inventory, accepted-set and opening-attestation roots for the active records, and fixes inactive optimizer slots to zero. Private record IDs and ciphertext digests are circuit inputs and are committed into the roots. The bounded optimizer checks every one of the 625 discharge vectors for the three-party cycle, uses weights `[2,1,3,2]`, and rejects feasible candidates tied on all three canonical objectives. Amounts are `[1,4]`, balance/caps `[10,19]`, reserves/receipt floors `[0,9]`. Local witness runs with counts 2/3/4, changed amount/policy inputs, stale roots and nonoptimal results agree with the inherited optimizer and independent certificate verifier or fail closed.

Four full-ZK UltraHonk fixtures share source SHA-256 `d009fc5e21fbb89d37bc3a9b2aa5cd741803ab6a38ce3bcf827d20329e1e146d` and VK SHA-256 `ebb0d21f58301d6d7785a2c03e65f894ea98e5d8868c842100895fb91763616e`. Each proof is 10,304 bytes with 130 public fields and 1,888-byte VK; circuit size is 586,937 gates / 1,048,576 dyadic. Counts 2, 3 and 4 were separately verified in fresh processes without witness files; each verifier rejected an altered public input. A fourth count-4 proof varied private record IDs and ciphertext digests under the same circuit/VK and also verified separately. The count 2/3/4 samples took 74.223/82.993/74.407 s to prove and 18.926/19.739/18.641 s to verify, with 1.56–1.68 GB sampled peak RSS; the varied-record count-4 run took 76.246 s to prove and 18.422 s to verify at 1,630,138,368 B sampled RSS. CRS filenames and hashes are in each `result.json`; the public BN254 CRS was expanded to the required 1,048,576 points. These are not Soroban instruction/fee or operational scaling measurements.

The proof's public input is four 32-byte roots plus two `u16` transfer amounts. The fixture `result.json` also records W/D/cash as benchmark metadata; these values are not public inputs to the proof and must not be copied into a real public receipt without analyzing additional inference. Public transfers can still leak invoice details: for count 2 and this fixed path, `d1 = transfer_to_participant_2` and `d0 = transfer_to_participant_1 + transfer_to_participant_2`, so both individual discharges are exactly reconstructible. In counts 3/4, outputs and the fixed topology still permit inference; confidentiality is not established by the absence of per-record fields.

This remains a synthetic, fixed-context laboratory relation. The local prover sees all openings and policies. It does not prove creditor signatures, ciphertext/plaintext equality, authenticated live Testnet state, or operator-private distributed computation. Its unique-optimum restriction is not general support for Clearing's tie behavior. There is no Soroban verifier, proof-bound authorization, atomic transfer, receipt, dispute, recovery or settlement. Do not use this fixture with real financial data or enable settlement.

Reproduce witness checks for all three count branches and verify the committed public-only proofs with:

```sh
for count in 2 3 4; do CC_INVENTORY_RELATION=partial-cycle-opening-root-dynamic-count-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 CC_INVENTORY_DYNAMIC_COUNT="$count" CC_INVENTORY_VARY_FOUR_CYCLE_POLICIES=1 CC_INVENTORY_VARY_DYNAMIC_AMOUNTS=1 CC_INVENTORY_TEST_SEED=7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts; done
for fixture in fixtures-partial-cycle-opening-root-dynamic-count-v1-count2-seed15 fixtures-partial-cycle-opening-root-dynamic-count-v1-count3-seed7 fixtures-partial-cycle-opening-root-dynamic-count-v1-count4-seed7 fixtures-partial-cycle-opening-root-dynamic-count-v1-count4-seed15-dynamic-records; do CC_INVENTORY_FIXTURE_NAME="$fixture" pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts; done
```

## Dynamic-count indivisible opening-root relation V1

`partial-cycle-opening-root-indivisible-dynamic-count-v1` uses one source/VK for exact accepted counts 2, 3 or 4, but fixes each active obligation's authenticated `partial_allowed` field to `false`. Every enumerated discharge candidate must therefore be either zero or the full accepted amount. It reconstructs the same synthetic policy, complete inventory, accepted and opening-attestation roots, and checks all 625 candidates under the fixed cycle weights `[2,1,3,2]` and the narrow amount/policy bounds above. The weighted, total and cash objectives match the inherited optimizer and independent certificate verifier for all three count branches. As in the divisible relation, a distinct feasible candidate tied across all three objective values causes rejection.

The count-4 public fixture `fixtures-partial-cycle-opening-root-indivisible-dynamic-count-v1-count4-seed7` has source SHA-256 `1ee9551888904b61ecff1c78e0184885f9141059d7b40fd2f680498410591218`, VK SHA-256 `45e5cd650f25466a3f12872f220f916d19b8d6c10caf59e113f2bdfef89c8c2a`, proof SHA-256 `59897f7d8f40ada18d9e1c1170623b3ac6a35e3f227fae90fa54278ab7cf23ab`, 10,304 proof bytes, 130 public fields, and 588,990 gates / 1,048,576 dyadic. A fresh public-only process verified it without loading a witness and rejected an altered public input. One local run measured 73.792 s proving, 18.202 s verification, 20.198 s key derivation, and 1,534,578,688 B sampled peak RSS. CRS hashes and host/tool versions are in the fixture `result.json`.

This is separate from the all-partial relation: mixed partial and indivisible records are not supported by this circuit. It still uses synthetic, fixed network/contract/round/asset/participant context; local proving sees all openings and policies; the circuit does not verify creditor signatures or prove ciphertext/plaintext equality; no roots are authenticated against live Testnet state; there is no Soroban verifier or settlement. Public net transfers can leak invoice facts. This experiment does not establish operator privacy or a production architecture.

Reproduce the three witness/canonical checks and verify the public-only fixture:

```sh
for count in 2 3; do CC_INVENTORY_RELATION=partial-cycle-opening-root-indivisible-dynamic-count-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 CC_INVENTORY_DYNAMIC_COUNT="$count" CC_INVENTORY_VARY_DYNAMIC_AMOUNTS=1 CC_INVENTORY_TEST_SEED=7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts; done
CC_INVENTORY_RELATION=partial-cycle-opening-root-indivisible-dynamic-count-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 CC_INVENTORY_DYNAMIC_COUNT=4 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-indivisible-dynamic-count-v1-count4-seed7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Fixed accepted-subset opening-root relation V1

`partial-cycle-opening-root-accepted-subset-v1` is the first full-ZK opening-root fixture whose declared inventory contains both accepted and rejected records. The four-record inventory root includes all four records. Its accepted root and opening-attestation root include only records 0 and 1, whose openings are authenticated inside the circuit; record commitments 2 and 3 are opaque private inputs. The circuit matches the inherited optimizer and independent certificate verifier for the accepted two-edge path, proves the unique optimum over the bounded four-edge discharge domain, and binds the 130 public inputs (policy, inventory, accepted and opening roots, plus two transfers). It rejects stale roots, altered accepted openings, changed opaque rejected commitments, omitted records, and nonoptimal output.

The full-ZK UltraHonk proof is 9,536 bytes; the verification key is 1,888 bytes; public-only verification in a fresh process passed and rejected a mutated public input. The fixture records one proof-generation run of 32.893 s, verification of 7.733 s, key derivation of 9.159 s, 243,388 gates (262,144 dyadic) and sampled peak RSS of 1,154,428,928 B. Proof hash `f89d6fd9eb9a045efbc198098c82de0ab9c3f79b94f3437190446e82399e3ec9`; source SHA-256 `b708818893d1921564cbbad6960784624438d6577c1fa9866128a957b537a77a`; VK SHA-256 `1d9686f2c6ffc4b605f34b6c2f06879e022c4847268ce7e68c6fc37b2186034d`. These are single-host synthetic measurements, not Soroban costs.

This is not a dynamic accepted-subset relation: the circuit fixes records 0 and 1 as accepted and records 2 and 3 as rejected. The local prover sees the accepted openings and policies. The circuit does not verify creditor signatures, prove ciphertext/plaintext consistency, authenticate live chain state, or provide operator-private proving. The public transfer amounts are `[1,3]` on a fixed path and reveal the underlying two accepted discharges in this fixture. No Soroban verifier, participant settlement authorization or asset settlement is enabled.

Reproduce the witness and adversarial checks, then verify the public fixture without a witness:

```sh
CC_INVENTORY_RELATION=partial-cycle-opening-root-accepted-subset-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-accepted-subset-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Dynamic-count mixed partial/indivisible opening-root relation V1

`partial-cycle-opening-root-mixed-dynamic-count-v1` adds one private Boolean `partial_allowed` for each accepted record. To preserve the existing canonical JSON commitment format, the circuit computes both fixed commitment preimages (one with `partial_allowed:false`, one with `true`) and selects the matching digest using the private bit. That selected digest feeds the exact accepted inventory and opening-attestation roots. Each candidate discharge must be zero or the full amount for records whose committed flag is false; partial values remain available only when the flag is true. The circuit checks all 625 discharge vectors for each accepted count 2, 3 or 4 and compares the canonical weighted discharge, total discharge and cash objectives.

Count-2, count-3 and count-4 witness checks matched the inherited optimizer and independent certificate verifier. They also rejected changing a partial-allowance bit while leaving the accepted roots unchanged, and rejected a candidate with partial discharge on an indivisible record. The count-4 public proof `fixtures-partial-cycle-opening-root-mixed-dynamic-count-v1-count4` has source SHA-256 `d531d31ce162f86c891b7fa2057245e8a6bf1be9d351f805e68732ec49a14a88`, VK SHA-256 `f1f056763a2e032197cc4e00218b79391b0a77c4706a35fc7c09ce8263a930a0`, proof SHA-256 `a0747c8b672c125ec5600a6362df244e9a616f82a930b5b36ddef466141d3382`, 10,304 proof bytes, 130 public fields and 605,191 gates / 1,048,576 dyadic. A fresh public-only verification passed without witness files and rejected an altered public input. One local run measured 80.862 s proving, 18.533 s verification, 19.978 s key derivation and 1,668,616,192 B sampled peak RSS.

This relation still fixes the three-party directed cycle, weights `[2,1,3,2]`, active amounts `[1,4]`, balances/caps `[10,19]`, reserve/receipt floors `[0,9]`, participant 0 as the only permitted debtor, and unique-optimum behavior. Cases whose canonical net output requires another participant to pay are unsupported and rejected. The context, roots, identities, commitments, flags and ciphertext digests are synthetic. The local prover sees all private values. This does not prove participant signatures, ciphertext/plaintext equality or a live-chain root, and it has no Soroban verifier, settlement or operator-private computation. Public net transfers may reveal individual obligation values: the two-record fixture's transfers `[1,3]` reveal its private discharges `[4,3]` exactly. W/D/cash in `result.json` are fixture metadata, not proof public inputs.

Reproduce the three witness/canonical/adversarial checks and verify the public-only fixture:

```sh
for count in 2 3 4; do CC_INVENTORY_RELATION=partial-cycle-opening-root-mixed-dynamic-count-v1 CC_INVENTORY_DYNAMIC_ID_SEED=7 CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED=7 CC_INVENTORY_DYNAMIC_COUNT="$count" CC_INVENTORY_TEST_SEED=7 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts; done
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-mixed-dynamic-count-v1-count4 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

## Mixed opening-root proof bound to a Testnet V3 context

`partial-cycle-opening-root-mixed-testnet-context-v1` is the first proof fixture whose public roots and fixed participant/round/asset context were copied from a declared Clearing Confidential V3 Testnet round. The separate context file contains only public values. The temporary private salt handoff used to construct matching commitment openings lived outside this repository with owner-only permissions and was deleted after proving; no witness or salt was committed. The read-only state adapter queries two distinct HTTPS Testnet RPC hosts by default and fails if they disagree. Their agreement is only a consistency signal: it does not establish separate administration, ledger inclusion or cryptographic state authenticity.

Fixture `fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-572011a5158c` is a full-ZK UltraHonk proof with 130 public fields. The proof hash is `c3af126e116fec5b38adcc551a4c8311667b1650ede7812f1f17e18b22faef34`, source hash is `a17dfad1f598b344cbd6a9457c2a316fe9768389f01365ed554abadf9b0b5951`, and verification-key hash is `32c998c002e65d9c68f488c4ef7619b350209b296427c1fe5de438da936acc47`. It proves the bounded mixed partial/indivisible three-party cycle relation for the declared round. One local run used 605,193 gates (1,048,576 dyadic), a 10,304-byte proof, 81.058 s proving, 19.423 s verification, and 1,463,887,488 B sampled peak RSS. This is a single-host sample, not a performance bound.

The public-only verifier checks the pinned proof and rejects a changed public root. `inventory-bind-live-testnet.mts` then reads current V3 state through the Stellar Foundation and Ankr public HTTPS Testnet RPC endpoints, recomputes the sealed roots and compares them with the proof statement. At ledger 6370742 both responses matched the same roots and public transfers. A successful comparison establishes only endpoint agreement at that time: provider/operator independence is unverified, the adapter does not provide ledger-inclusion evidence or a cryptographic quorum certificate, and the proof itself does not authenticate chain state. Current round expiry also makes the adapter reject stale state. No proof was submitted to Soroban, and no asset transfer or settlement was attempted.

The circuit still does not verify creditor signatures, prove ciphertext/plaintext equality, or implement operator-private proving. The local prover saw the synthetic financial witness. The public transfers are 2 and 1 stroops and can leak invoice facts. Participant addresses, the round, asset and cycle topology are fixed in this experimental source. This fixture is evidence for a narrow context-bound local proof plus a separate RPC freshness comparison; it is not a complete accepted-inventory-to-canonical-output protocol, a Soroban-verified proof, private settlement, or authorization to transfer assets.

Reproduce proof verification and, while the round remains unexpired and both public RPC endpoints are available, read-only state binding with (override the comma-separated endpoint list via `CC_TESTNET_RPC_URLS` if needed):

```sh
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-572011a5158c pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-572011a5158c pnpm exec tsx experiments/ultrahonk/scripts/inventory-bind-live-testnet.mts
```

## Witness-selected accepted subset V1

`partial-cycle-opening-root-dynamic-subset-v1` replaces the fixed two-accepted/two-rejected pattern with four private Boolean acceptance inputs. Each status is encoded into the full inventory record as the contract's exact big-endian `u32` state value. For each of the 16 status patterns, the circuit computes the corresponding accepted root and opening-attestation root, then selects the roots using the private status bits. Every accepted record's amount and commitment opening is checked; each rejected record contributes an opaque commitment digest to the complete inventory root without an opening. The circuit also checks the bounded canonical result and its two public transfer amounts.

One full-ZK UltraHonk proof covers synthetic mask `0011` (records 0 and 1 accepted, records 2 and 3 rejected). It binds 130 public fields and is 10,304 bytes; the VK is 1,888 bytes. Proof SHA-256 `294cb32170c7587e9e34deb8345f0b0cb1b9691bd61846a41c21acbaf86e8488`, source SHA-256 `f44f2a1122092ab6bfaa8bb73e0c876bcbe51a8552c7eb6779107c72608fd278`, and VK SHA-256 `765a721639f82bc35d2d2296d820555a0a29f06cbaa17e4024d2a2c25443718c`. The single local sample used 962,709 gates (1,048,576 dyadic), 108.840 s proving, 28.077 s verification, 32.717 s key derivation, and 2,238,849,024 B sampled peak RSS. Fresh public-only verification passed without witness data and rejected an altered public input. The result records `source_commit=d4983ea` and `source_dirty=true`; its proof-generation environment was not a clean checkout, and this provenance is preserved.

A second full-ZK proof covers synthetic mask `1111` (all four records accepted), generated from clean source commit `eda63867c10452382f8e91626674ce3768c2282b` under the same source and VK. It is also 10,304 bytes / 130 public fields; proof SHA-256 `6998429ebfdf33a9baaf8beff47e7435006eeeeb45ade6989c964c421257cffb`. One sample measured 110.660 s proving, 27.036 s verification, 29.590 s key derivation and 2,212,601,856 B sampled peak RSS (the exact machine value is `2212601856` B). Fresh public-only verification passed and rejected a changed public input. The public transfers are `[2,1]`, with `(W,D,cash)=(19,10,3)`; these outputs are intentionally public and may leak invoice information.

After correcting mutation-test indexing, witness/root/canonical checks passed for accepted masks 1, 3, 7, 8, 9, 11 and 15. They cover different accepted record positions, including a fully accepted four-record inventory. Empty inventory, receipt-floor-infeasible cases, other payer topologies and tied objectives are not supported by this relation; rejection in those cases is not evidence of general Clearing support. The fixed circuit only permits participant 0 to be the sole payer, has exactly three fixed participants and four fixed cycle records, amounts 1..4, balance/spend caps 10..19 and reserve/receipt floors 0..9. Some accepted subsets are rejected by that constrained output model.

This relation proves consistency of its private witness with the supplied roots, not completeness against live chain state. Creditor signatures remain enforced by the separate round contract boundary, not by this circuit. Ciphertext digests are committed, but ciphertext-to-plaintext equality and encryption correctness are not proved. The local prover sees all accepted openings and policies, so this is not operator-private computation. Only aggregate net transfers are public in the proof statement, but those transfers can still reveal individual obligation facts. There is no Soroban verification, proof-bound authorization, atomic settlement, receipt or recovery path.

Reproduce the pinned mask-3 proof verification and supported status witness checks:

```sh
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-dynamic-subset-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-dynamic-subset-v1-all-accepted pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
for mask in 1 3 7 8 9 11 15; do CC_INVENTORY_RELATION=partial-cycle-opening-root-dynamic-subset-v1 CC_INVENTORY_ACCEPTED_MASK="$mask" pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts; done
```

## Root-packed dynamic accepted-subset relation V1

`partial-cycle-opening-root-dynamic-subset-rootpack-v1` is generated from the dynamic-subset source through a deterministic transformation. Each public 32-byte policy, inventory, accepted-set and opening-attestation root is split into two big-endian 16-byte values and constrained as public `u128`s. This keeps every root byte bound in-circuit without field reduction. Two public `u16` net transfer values complete the statement, reducing its arity from 130 public fields to 10. The privacy-core helper uses the same big-endian, zero-extended scalar convention, though this Noir experiment currently has its own typed input conversion.

The mask-3 fixture uses seed 11. Source SHA-256 is `f03a07a75d9c7ee95db7ba092483ddb6e5dc227c0132b38a6fbb0144ac53c1eb`, VK SHA-256 `d3f20ba455dc8e576953b0a3f077c4167812071cb3f4b740787ea5547d37416c`, and proof SHA-256 `ce7251ac3be552eab99060788a612e26ecbd0e79c04efb9b227e6211f936fa41`. The proof is 10,304 bytes; the circuit is 964,105 ACIR gates / 1,048,576 dyadic; one single-thread WASM sample used 109.790 s proving, 28.593 s public verification, 29.065 s VK derivation and 2,219,950,080 B sampled peak RSS. CRS and exact tool/environment provenance are preserved in the fixture `result.json`. A separate fresh process verified the pinned public fixture without loading a witness and rejected a modified public limb.

Reproduce source bytes and witness/canonical/mutation checks, then independently verify the public proof:

```sh
CC_INVENTORY_RELATION=partial-cycle-opening-root-dynamic-subset-rootpack-v1 CC_INVENTORY_TEST_SEED=11 CC_INVENTORY_ACCEPTED_MASK=3 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

This is an experimental UltraHonk EVM-target proof and is not a Soroban verifier result. It does not authenticate live chain state, creditor signatures, plaintext/ciphertext equality or operator-private computation, and no settlement is enabled. Public transfers `[1,3]` reveal the two discharges in this narrow topology. It remains restricted to three synthetic participants, four cycle records, amounts 1..4, policies 10..19, one payer topology and unique canonical optima. An injective public-root encoding lowers input arity; it does not make public outputs private.

## Bounded canonical tie-break proof experiment

`partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1` adds a bounded base-5 score to the root-packed relation and patches each private `record_id` into its accepted obligation-commitment preimage. It checks the equal-objective tie from the inherited bundled optimizer's adversarial fixture: between two accepted parallel obligations with equal amount and weight, the lexicographically greater ID receives the unit discharge. This records behavior for that graph/policy fixture, not a global canonical tie-break specification. The JS reference solver's own tie behavior is not used as the canonical oracle.

The fixed mask-9 witness accepts only records 0 and 3, with parallel one-unit obligations and a one-unit payer cap. The optimizer, independent certificate verifier and circuit agree on `(W,D,cash)=(2,1,1)` and public transfers `[1,0]`. Four additional deterministic ID assignments (seeds 1, 2, 7 and 15) preserved the source SHA and passed canonical witness checks. The root-packed statement has 10 fields. Source SHA-256 `480dce130add265964abc12985f1f55197cf600ac98ff6c95c76c382e8002158`, verification-key SHA-256 `2ddc2a182686cecfa2c51f878939a04478896aed6b77f9ad13df42c3a8f72d23`, and proof SHA-256 `30b2f32c29a40a497414429ad955e0fe1bb586977421dc42376821c98c15091b`. The 10,304-byte proof uses 971,991 ACIR gates / 1,048,576 dyadic. One single-thread WASM run measured 107.840 s proving, 25.630 s fresh-process public verification, 31.315 s VK derivation and sampled peak RSS 2,520,596,480 B. Fresh public-only verification passed and rejected a changed public input.

Reproduce the source/witness/canonical/mutation checks and verify the public fixture in a separate process:

```sh
CC_INVENTORY_RELATION=partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1 CC_INVENTORY_TEST_SEED=11 CC_INVENTORY_ACCEPTED_MASK=9 pnpm exec tsx experiments/ultrahonk/scripts/inventory-link.mts
CC_INVENTORY_FIXTURE_NAME=fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1 pnpm exec tsx experiments/ultrahonk/scripts/inventory-verify.mts
```

The preceding `pre-id-binding` archive is retained as a failed experiment: varied IDs exposed that its relation inserted record IDs into roots but did not insert them into commitment openings. The current tie relation patches the IDs and passed the four varied-ID checks. It still covers only one graph and policy shape; it does not prove current chain-state freshness, creditor signatures, ciphertext/plaintext consistency, operator-private proving or settlement. The local prover sees the complete witness. It is an UltraHonk EVM-target proof, not a Soroban result. Public net transfers remain observable, and settlement remains disabled.
