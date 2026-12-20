"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setCsrf } from "@/lib/api";
import { connectWallet, signChallenge, WalletError } from "@/lib/wallet";

interface OrgRow { id: string; name: string; kind: string; role: string }
interface S { address: string | null; orgs: OrgRow[]; activeOrg: OrgRow | null; selectOrg(id: string): void; busy: boolean; error: string | null; apiUp: boolean | null; config: any; signIn(): Promise<void>; signOut(): Promise<void>; refresh(): Promise<void> }
const Ctx = createContext<S>(null as unknown as S);
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiUp, setApiUp] = useState<boolean | null>(null);
  const [config, setConfig] = useState<any>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  useEffect(() => { try { setActiveId(localStorage.getItem("clearing.activeOrg")); } catch {} }, []);
  const selectOrg = useCallback((id: string) => { setActiveId(id); try { localStorage.setItem("clearing.activeOrg", id); } catch {} }, []);
  const activeOrg = useMemo(() => orgs.find((o) => o.id === activeId) ?? orgs[0] ?? null, [orgs, activeId]);

  const refresh = useCallback(async () => {
    try {
      const [cfg, s] = await Promise.all([api("GET", "/v1/config"), api("GET", "/v1/session")]);
      setConfig(cfg); setApiUp(true);
      setAddress(s.authenticated ? s.address : null); setOrgs(s.authenticated ? s.orgs : []);
    } catch { setApiUp(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const signIn = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      const cfg = config ?? (await api("GET", "/v1/config"));
      const addr = await connectWallet(cfg.passphrase);
      const ch = await api("POST", "/v1/session/challenge", { address: addr });
      const sig = await signChallenge(ch.message, addr);
      const v = await api("POST", "/v1/session/verify", { address: addr, nonce: ch.nonce, signature_b64: sig });
      setCsrf(v.csrf_token); setAddress(addr); setOrgs(v.orgs);
    } catch (e) { setError(e instanceof WalletError || e instanceof Error ? e.message : "Sign-in failed"); }
    finally { setBusy(false); }
  }, [config]);
  const signOut = useCallback(async () => { try { await api("POST", "/v1/session/logout", {}); } catch {} setCsrf(""); setAddress(null); setOrgs([]); }, []);
  const v = useMemo(() => ({ address, orgs, activeOrg, selectOrg, busy, error, apiUp, config, signIn, signOut, refresh }), [address, orgs, activeOrg, selectOrg, busy, error, apiUp, config, signIn, signOut, refresh]);
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}
