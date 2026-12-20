"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Routes between the inherited Clearing workspace and its experimental confidential extension. */
export function ModeSwitch() {
  const path = usePathname() ?? "/";
  const confidential = path.startsWith("/app/confidential") || path.startsWith("/lab/confidential");
  return (
    <div className="mode-switch" role="group" aria-label="Clearing mode">
      <Link href="/app" aria-current={!confidential ? "page" : undefined}>Standard</Link>
      <Link href="/app/confidential" aria-current={confidential ? "page" : undefined}>Confidential</Link>
    </div>
  );
}
