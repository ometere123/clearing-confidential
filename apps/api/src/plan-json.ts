import type { Plan } from "@clearing-confidential/soroban";
export interface PlanJson {
  version: number; batch_id: string; token: string; expires_ledger: number; snapshot_hash: string; objective_version: number; cert_hash: string;
  clearings: { id: string; expected_version: number; amount: string }[];
  participants: { address: string; expected_policy_version: number }[];
  expected_net: string[]; expected_transfers_hash: string;
}
export const planToJson = (p: Plan): PlanJson => ({ ...p, clearings: p.clearings.map((c) => ({ ...c, amount: c.amount.toString() })), expected_net: p.expected_net.map((n) => n.toString()) });
export const planFromJson = (j: PlanJson): Plan => ({ ...j, clearings: j.clearings.map((c) => ({ ...c, amount: BigInt(c.amount) })), expected_net: j.expected_net.map((n) => BigInt(n)) });
