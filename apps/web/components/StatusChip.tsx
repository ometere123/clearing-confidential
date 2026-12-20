const MAP: Record<string, [string, string]> = {
  DRAFT: ["mute", "Draft"], SOLVED: ["info", "Planned (simulated)"], VERIFIED: ["info", "Plan verified · not executed"], COLLECTING_APPROVALS: ["warn", "Collecting approvals"], READY: ["warn", "Ready to submit"],
  SUBMITTING: ["warn", "Pending on chain"], CONFIRMED: ["ok", "Confirmed on chain"], REJECTED: ["err", "Rejected"], UNKNOWN: ["warn", "Outcome unknown, resolving"], STALE: ["err", "Stale"], EXPIRED: ["err", "Expired"],
};
export function StatusChip({ s }: { s: string }) { const [c, l] = MAP[s] ?? ["mute", s]; return <span className={`chip ${c}`}><span className="dot" />{l}</span>; }
