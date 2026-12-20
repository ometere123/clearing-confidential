/**
 * Canonical Clearing semantics for confidential-mode integrations.
 *
 * This adapter accepts the inherited Clearing snapshot and delegates the
 * optimization and certificate check to the existing independent packages.
 * It does not decrypt inputs, hide the witness from the caller, or provide
 * confidential computation. The exhaustive research model in index.mjs is a
 * separately versioned, non-canonical experiment and is not called here.
 */
import { bundledSolver, type SolveFn } from "@clearing-confidential/optimizer/node";
import { parseSnapshot, type Snapshot } from "@clearing-confidential/schema";
import { verifyResult, type Verdict } from "@clearing-confidential/verifier";

export interface CanonicalClearingResult {
  result: ReturnType<SolveFn>;
  verification: Verdict;
}

/** Solve one exact Clearing snapshot and refuse to return an unchecked result. */
export function solveAndVerifyCanonicalSnapshot(snapshot: Snapshot): CanonicalClearingResult {
  // Validate before invoking the WASM module so the same public schema is the
  // boundary used by the independent certificate verifier.
  parseSnapshot(snapshot);
  const result = bundledSolver()(snapshot);
  const verification = verifyResult(snapshot, result);
  if (!verification.verified) {
    throw new Error(`Canonical Clearing certificate failed independent verification: ${verification.errors.join("; ")}`);
  }
  return { result, verification };
}
