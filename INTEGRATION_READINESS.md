# Future integration readiness

The product must remain independently buildable and deployable. No merge or integration into the original `ometere123/clearing` is authorized by this PRD phase.

## Boundaries

Keep optimizer, canonical schema, accepted-set/commitment registry, proof generation, independent proof verification, confidential computation, authorization, settlement adapter, receipt verification, API and user interface separable. A future optional mode should fail closed and never silently downgrade to public/standard settlement.

## Read-only reference study

Reference pin: `main` `8ff1677d646ed8ea9c50d972dad96e762082a228`; `work` `9531c61e8f010356fba4b68ffc8b4f766e7f6847`. Root license: MIT. Relevant interfaces/model inspected include integer obligation amounts/remaining liabilities, party policies (debit caps, reserve, receipt floors, cumulative budget), snapshot objective version, weighted discharge, result statuses, certificate hash and plan binding. Reference docs explicitly distinguish off-chain optimality verification from on-chain constraint enforcement.

No source was copied. Any future reuse needs file-level provenance, MIT notice, third-party notices, independent review and proof that semantics match the confidential statement. No existing snapshot or certificate hash alone establishes privacy, accepted-set completeness or on-chain optimality verification.

## Adapter contract (future)

Versioned input adapter maps only agreed canonical fields and rejects unsupported types/constraints. Outputs include source schema version, accepted obligation IDs/versions or committed-root references, objective version, exact amount units, status (`OPTIMAL`, `FEASIBLE_ONLY`, `INFEASIBLE`, `UNKNOWN`), verifier result and clear unsupported reason. Adapter cannot assert optimality from a feasibility-only output. Compatibility fixtures and independent parity tests must be created after supported mathematical scope is fixed.
