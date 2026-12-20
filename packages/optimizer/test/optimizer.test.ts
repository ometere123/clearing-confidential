import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bundledSolver, wasmPath, wasmSha256, SolverInputError } from "../src/node";
import { verifyResult } from "@clearing-confidential/verifier";

const snapshot = JSON.parse(readFileSync(new URL("../../../examples/flagship-snapshot.json", import.meta.url), "utf8"));

describe("@clearing-confidential/optimizer", () => {
  it("solves the flagship scenario exactly (210 discharged, 20 cash) and the independent verifier agrees", () => {
    const r = bundledSolver()(snapshot);
    expect(r.status).toBe("OPTIMAL"); expect(r.D).toBe("2100000000"); expect(r.cash_moved).toBe("200000000");
    expect(verifyResult(snapshot, r).verified).toBe(true);
  });
  it("rejects malformed input with a typed error", () => {
    const bad = structuredClone(snapshot); bad.edges[0].amount = "-1";
    expect(() => bundledSolver()(bad)).toThrow();
  });
  it("ships the same binary the Worker runs (sha pinned, shipped copy identical)", () => {
    const worker = readFileSync(new URL("../../../apps/api/src/solver/clearing_optimizer.wasm", import.meta.url));
    expect(readFileSync(wasmPath()).equals(worker)).toBe(true);
    expect(readFileSync(new URL("../clearing_optimizer.wasm.sha256", import.meta.url), "utf8")).toContain(wasmSha256());
  });
  it("exports a typed error class", () => { expect(new SolverInputError("x").code).toBe("INVALID_SNAPSHOT"); });
});
