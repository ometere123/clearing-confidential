import { describe, it, expect } from "vitest";
import { solveSnapshot, SolverInputError } from "../src/solver/index";
import { verifyResult } from "@clearing-confidential/verifier";
import { fixtureToSnapshot, randomSnapshot } from "@clearing-confidential/fixtures";
import fixtures from "../../../packages/fixtures/data/reference_cases.json";

describe("Rust optimizer as WASM inside the Worker runtime", () => {
  it("solves every reference fixture and the independent TS verifier accepts the result", () => {
    const cases = (fixtures as any).cases;
    expect(cases.length).toBe(12);
    for (const c of cases as any[]) {
      const snap = fixtureToSnapshot(c);
      const res = solveSnapshot(JSON.stringify(snap));
      const v = verifyResult(snap, res);
      expect(v.verified, c.name + JSON.stringify(v.errors)).toBe(true);
    }
  });
  it("500 random networks: WASM result verified by TS", () => {
    for (let s = 0; s < 500; s++) {
      const snap = randomSnapshot(s);
      expect(verifyResult(snap, solveSnapshot(JSON.stringify(snap))).verified, `seed ${s}`).toBe(true);
    }
  });
  it("rejects malformed and oversized input without crashing", () => {
    expect(() => solveSnapshot("{")).toThrow(SolverInputError);
    expect(() => solveSnapshot("x".repeat(300_000))).toThrow(/too large/);
  });
});
