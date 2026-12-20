/** Canonical money handling. i128 does not fit SQLite INTEGER/REAL, so money is canonical base-10 TEXT.
 *  All arithmetic happens in BigInt, never in SQL. */
export const I128_MAX = (1n << 127n) - 1n;

const CANON = /^(0|[1-9][0-9]{0,38})$/;

export function isCanonicalMoney(s: unknown): s is string {
  return typeof s === "string" && CANON.test(s) && BigInt(s) <= I128_MAX;
}
export function assertMoney(s: unknown, what = "amount"): string {
  if (!isCanonicalMoney(s)) throw new MoneyError(`${what} is not a canonical non-negative i128 decimal`);
  return s;
}
export function toBig(s: string): bigint {
  return BigInt(assertMoney(s));
}
export function fromBig(n: bigint): string {
  if (n < 0n || n > I128_MAX) throw new MoneyError("amount out of i128 range");
  return n.toString(10);
}
export class MoneyError extends Error {}
