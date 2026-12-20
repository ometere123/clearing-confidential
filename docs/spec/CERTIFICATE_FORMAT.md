# Normative: snapshot encoding, network compilation and certificate format (v1)

This document is the single source of truth for three independent implementations: the Rust solver (`crates/optimizer`), the TypeScript verifier (`packages/verifier`) and the brute-force oracle (`crates/reference`). The verifier and the oracle are written from this text, not from the solver source.

## 1. Primitive encodings
- `str(s)` = `u32be(len(utf8(s))) || utf8(s)`.
- `dec(n)` = `str(canonical base-10 integer)`; non-negative integers have no sign, no leading zeros (`"0"` for zero). Signed integers (potentials) are `str("-" + digits)` when negative, `str(digits)` otherwise.
- `u8/u32be/u64be` fixed-width big-endian.
- `H(bytes)` = SHA-256, rendered as 64 lowercase hex characters.

## 2. Canonical party order
Parties are ordered by key `(kind, payload)`: Stellar strkey `G…` → kind 0 with the 32 raw key bytes; `C…` → kind 1 with 32 raw bytes; anything else (test labels) → kind 2 with UTF-8 bytes. Compare kind first, then payload bytewise (shorter prefix first). Edges are ordered by edge id compared bytewise on UTF-8. This ordering equals Soroban `Address` ordering for G and C addresses.

## 3. Snapshot (the *eligible snapshot*)
```
Snapshot {
  network: string, contract_id: string, token_id: string,
  ledger: u64, objective_version: u32,
  parties: [{address, balance, reserve, max_debit, min_receipt, policy_version}],   // dec amounts
  edges:   [{id, debtor, creditor, amount, version, weight, partial_allowed}]
}
```
Validation (reject, never repair): every edge amount > 0; debtor ≠ creditor; edge ids unique; party addresses unique; every debtor/creditor appears in `parties`; `weight` is an integer in `[0, 1_000_000]`; all amounts are in `[0, 2^120)`; `Σ amount < 2^100`.

`snapshot_bytes = str("CLEARING-SNAPSHOT-V1") || str(network) || str(contract_id) || str(token_id) || u64be(ledger) || u32be(objective_version) || u32be(#parties) || ⟨per party in canonical order: str(address) dec(balance) dec(reserve) dec(max_debit) dec(min_receipt) u64be(policy_version)⟩ || u32be(#edges) || ⟨per edge in id order: str(id) str(debtor) str(creditor) dec(amount) u64be(version) u64be(weight) u8(partial_allowed)⟩`.
`snapshot_hash = H(snapshot_bytes)`.

## 4. Objective (version 1)
`A = Σ_e amount_e`. `K2 = A + 1`, `K1 = (A + 1)^2`. Minimise `cost = Σ_e −(K1·w_e + K2)·x_e + Σ_i P_i` (arcs below). This is the lexicographic maximisation of `W = Σ w_e x_e`, then `D = Σ x_e`, then minimisation of `t = Σ_i max(p_i,0)`. Exactness: `t ≤ D ≤ A`, so `K2·A + A < K1` and `A < K2`.

## 5. Network compilation (for a branch)
A *branch* is a map from each **indivisible** edge (`partial_allowed = false`) to `take ∈ {0,1}`. Divisible edges are always free. For a branch, every edge has bounds `[lo_e, hi_e]`: divisible → `[0, a_e]`; indivisible take=1 → `[a_e, a_e]`; take=0 → `[0, 0]`.

Nodes: node `0` = root `r`; nodes `1..n` = parties in canonical order.
For party `i` with `balance B, reserve R, max_debit C, min_receipt m`:
- `U_i = min(C, B − R, −m if m > 0 else +∞)` (signed integers);
- `L_i = −Σ_{e: creditor_e = i} hi_e`.
- if `L_i > U_i` the branch is infeasible with an `EMPTY_INTERVAL(i)` witness.
- otherwise the payment arc `r→i` has bounds `[max(0, L_i), max(0, U_i)]`, cost `1`; the receipt arc `i→r` has bounds `[max(0, −U_i), max(0, −L_i)]`, cost `0`.

Arc order (the order of `flows` in a certificate): obligation arcs in edge-id order (`debtor→creditor`, bounds `[lo_e, hi_e]`, cost `−(K1·w_e + K2)`), then for each party in canonical order its payment arc then its receipt arc. Conservation is required at every node `0..n` (inflow = outflow, a circulation). Then `p_i = P_i − Q_i` and `Σ p_i = 0`.

## 6. Branch certificate
```
BranchCertificate {
  kind: "CIRCULATION_OPTIMAL", version: 1, snapshot_hash,
  objective: {version: 1, K1, K2, A},
  branch: [{edge_id, take}],               // indivisible edges only, in edge-id order
  flows: [integer string],                 // one per arc in arc order
  potentials: [signed integer string],     // one per node 0..n
  claimed: {W, D, t, cost}                 // integer strings
}
```
A verifier MUST reconstruct the arcs from the snapshot and branch and must not read any arc data from the certificate. It accepts iff all hold:
1. `snapshot_hash` equals the recomputed hash; `branch` lists exactly the indivisible edges, in order; objective constants equal §4.
2. for each arc `l ≤ f ≤ h`;
3. conservation at every node;
4. for each arc `u→v` with cost `c`, flow `f`, bounds `[l,h]` and potentials `π`: if `f < h` then `c + π(u) − π(v) ≥ 0`; if `f > l` then `−c + π(v) − π(u) ≥ 0`;
5. no party has both its payment and receipt flow positive;
6. recomputed `W, D, t, cost` equal `claimed`.
Conditions 2–4 prove that no negative-cost residual cycle exists, hence `f` is a minimum-cost circulation for the bounds of this branch; the claim `OPTIMAL` is exactly that and nothing wider.

## 7. Infeasibility witness
```
InfeasibilityWitness =
   {kind:"EMPTY_INTERVAL", party: address}                       // L_i > U_i
 | {kind:"HOFFMAN_CUT", nodes: [node index, 1..n or 0]}          // set S
```
`HOFFMAN_CUT` is valid iff `Σ_{arcs entering S} lo > Σ_{arcs leaving S} hi` over the compiled arcs (Hoffman's circulation theorem: if this holds no circulation exists). Both kinds are recomputed by the verifier from the snapshot and branch.

## 8. Result certificate
```
ResultCertificate {
  kind: "CLEARING_RESULT", version: 1, snapshot_hash, objective,
  status: "OPTIMAL" | "INFEASIBLE",
  branches: [{ assignment: [0|1...], status: "FEASIBLE"|"INFEASIBLE",
               certificate?: BranchCertificate, witness?: InfeasibilityWitness }],  // all 2^k, assignment index = binary number, first indivisible edge most significant
  best: index | null
}
```
With `k` indivisible edges the list MUST contain exactly `2^k` branches (`k ≤ 8`). `status = OPTIMAL` iff some branch is feasible; `best` is the feasible branch with minimal `cost`, lowest index on equal cost. A verifier checks every branch, recomputes `best`, and checks that net positions and transfers in the result match the best branch.

## 9. Net positions and transfer plan
From the best branch flows: `p_i = Σ outgoing x − Σ incoming x` over obligation arcs. Payers (`p>0`) and receivers (`p<0`) are sorted by canonical order; a two-pointer match emits `(from, to, min(remaining payer, remaining receiver))` until all are exhausted. At most `n − 1` transfers. `transfers_hash = H(str("CLEARING-TRANSFERS-V1") || u32be(count) || ⟨per transfer: str(from) str(to) dec(amount)⟩)`.

## 10. Certificate hash
`cert_hash = H(str("CLEARING-CERT-V1") || snapshot_hash(raw 32 bytes) || u32be(#branches) || ⟨per branch: u32be(assignment index) u8(feasible) ⟨if feasible: dec(cost), u32be(#flows), dec(each flow), u32be(#potentials), signed-dec(each potential)⟩⟩ || u32be(best or 0xFFFFFFFF))`.

## 11. Status labels
`OPTIMAL` (certificate checks), `INFEASIBLE` (witnesses check for every branch), `FEASIBLE_ONLY` (a feasible plan without optimality evidence, e.g. more than 8 indivisible edges or resource limit hit after a feasible solution was found), `UNKNOWN` (limits hit before feasibility was determined), `UNVERIFIED` (a verifier has not been run). Only `OPTIMAL`/`INFEASIBLE` with a passing independent verifier may be shown as verified.
