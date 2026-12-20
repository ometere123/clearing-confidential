export function fmtAmount(v: string | bigint, decimals = 0): string {
  const n = BigInt(v), neg = n < 0n, a = neg ? -n : n;
  const s = a.toString().padStart(decimals + 1, "0");
  const int = decimals ? s.slice(0, -decimals) : s, frac = decimals ? s.slice(-decimals).replace(/0+$/, "") : "";
  return (neg ? "−" : "") + int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
}
export const shortAddr = (a: string) => (a.length > 14 ? `${a.slice(0, 5)}…${a.slice(-5)}` : a);
export const shortHash = (h: string) => (h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);
export const EXPLORER = "https://stellar.expert/explorer/testnet";
