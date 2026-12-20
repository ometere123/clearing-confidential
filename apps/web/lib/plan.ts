import type { Plan } from "@clearing-confidential/soroban";
/** The API serialises amounts as decimal strings; the plan types use bigint. */
export const planFromApi = (sp: any): Plan => ({ ...sp, clearings: sp.clearings.map((c: any) => ({ ...c, amount: BigInt(c.amount) })), expected_net: sp.expected_net.map((n: string) => BigInt(n)) });
