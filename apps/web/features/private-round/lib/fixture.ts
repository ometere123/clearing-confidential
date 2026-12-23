import fixture from "@clearing-confidential/privacy-core/fixtures/round-240.json" with { type: "json" };
import type { Policy } from "@clearing-confidential/privacy-core/private-round";
/** The public demo numbers. The same file drives the optimizer, circuit, contract and page tests. */
export const DEMO = {
  owed: fixture.owed.map(BigInt),
  policies: fixture.policies.map((p): Policy => ({ balance: BigInt(p.balance), reserve: BigInt(p.reserve), spendCap: BigInt(p.spendCap), minReceipt: BigInt(p.minReceipt) })),
  expected: { residual: fixture.expected.residual.map(BigInt), totalOwed: BigInt(fixture.expected.totalOwed), totalCleared: BigInt(fixture.expected.totalCleared), totalOpen: BigInt(fixture.expected.totalOpen) },
};
