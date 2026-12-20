/** Original Clearing mark: an obligation ring that closes on itself, with a bronze node where the loop is cleared. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Clearing" fill="none">
      <rect width="32" height="32" rx="9" fill="#283c78" />
      <path d="M22.2 10.6A8.6 8.6 0 1 0 24.6 16" stroke="#f7f5f0" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="23.9" cy="12.6" r="2.7" fill="#b88a50" />
    </svg>
  );
}
export function Wordmark() { return <span className="brand"><Mark /><span>Clearing</span></span>; }
