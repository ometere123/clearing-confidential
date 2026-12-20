// Solver results are returned in the optimizer's canonical order, which can differ from the order the caller supplied.
// Every consumer must therefore join by obligation id / participant address, never by array position.
export function dischargeById(result: any): Map<string, string> {
  return new Map<string, string>((result?.discharge ?? []).map((d: any) => [String(d.id), String(d.amount)]));
}
export function netByAddress(result: any): Map<string, bigint> {
  return new Map<string, bigint>((result?.net_positions ?? []).map((n: any) => [String(n.address), BigInt(n.net)]));
}
