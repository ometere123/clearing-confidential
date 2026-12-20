"use client";
export class ApiFailure extends Error { constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(message); } }
let csrf = typeof window !== "undefined" ? sessionStorage.getItem("clearing_csrf") ?? "" : "";
export const setCsrf = (t: string) => { csrf = t; if (t) sessionStorage.setItem("clearing_csrf", t); else sessionStorage.removeItem("clearing_csrf"); };

async function refreshCsrf(): Promise<boolean> {
  try { const r = await fetch("/v1/session/csrf", { method: "POST", credentials: "same-origin" }); if (!r.ok) return false; setCsrf((await r.json()).csrf_token); return true; } catch { return false; }
}
export async function api<T = any>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, opts: { idempotencyKey?: string; _retried?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (method !== "GET") { headers["x-csrf-token"] = csrf; headers["idempotency-key"] = opts.idempotencyKey ?? `web-${crypto.randomUUID()}`; }
  let r: Response;
  try { r = await fetch(path, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new ApiFailure(0, "NETWORK", "Cannot reach the Clearing API. Check your connection."); }
  const j: any = await r.json().catch(() => ({}));
  // A tab that kept the session cookie but lost its CSRF token recovers once, keeping the same idempotency key.
  if (r.status === 403 && method !== "GET" && !opts._retried && /CSRF/.test(j?.error?.message ?? "") && (await refreshCsrf())) return api<T>(method, path, body, { idempotencyKey: headers["idempotency-key"], _retried: true });
  if (!r.ok) throw new ApiFailure(r.status, j?.error?.code ?? "UNKNOWN", j?.error?.message ?? r.statusText, j?.error?.details);
  return j as T;
}
