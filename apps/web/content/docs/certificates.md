---
title: Optimality certificates
group: Optimization
order: 22
summary: What the certificate contains and how it is checked.
---
Every solve returns a certificate: the flow, node potentials (dual values), and a per-branch record for indivisible edges. The verifier checks:

1. **Feasibility**: bounds, conservation, caps, min-receipts.
2. **Dual feasibility**: reduced costs have the correct sign on every residual arc.
3. **Complementary slackness**: the primal cost equals the dual value.
4. **Branch exhaustiveness**: every indivisible-edge branch is covered or bounded.

If these hold, the result is optimal for the stated lexicographic objective *on that snapshot*. The TypeScript verifier shares no code with the Rust solver. Verification is available at `POST /v1/verify`, in the browser verifier ([Certificate verifier](/developers/verify)), via the CLI (`verify-certificate`), and in Python (`examples/verify_certificate.py`).

> **Note:** The certificate proves optimality of the plan against the snapshot. It does not prove the snapshot reflects the chain, and the contract does not check optimality on-chain.
