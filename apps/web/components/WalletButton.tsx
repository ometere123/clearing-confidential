"use client";
import { useSession } from "./Session";
import { shortAddr } from "@/lib/format";

export function WalletButton() {
  const s = useSession();
  if (s.address) return <button className="btn" onClick={() => void s.signOut()} title="Sign out (your wallet stays connected to the extension)">{shortAddr(s.address)} · Sign out</button>;
  if (s.apiUp === false) return <button className="btn" disabled title="The Clearing API is not reachable right now">Wallet sign-in unavailable</button>;
  return <button className="btn btn-primary" disabled={s.busy || s.apiUp === null} onClick={() => void s.signIn()}>{s.busy ? "Waiting for wallet…" : "Connect wallet"}</button>;
}
