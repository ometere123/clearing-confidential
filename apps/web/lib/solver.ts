"use client";
// The same Rust optimizer the Worker and CLI run, compiled to WASM and executed in the browser, plus the independent TS verifier.
import { parseSnapshot, type Snapshot } from "@clearing-confidential/schema";
import { verifyResult, type Verdict } from "@clearing-confidential/verifier";

export interface Solved { result: any; verdict: Verdict; ms: number }
export class SolveCancelled extends Error { constructor() { super("Solve cancelled"); this.name = "SolveCancelled"; } }

let worker: Worker | null = null; let seq = 0;
const get = () => (worker ??= new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" }));

/** Solve + independently verify in a Web Worker. Aborting the signal terminates the worker (a running solve really stops); the next call starts a fresh one. */
export function solveAndVerify(snapshot: Snapshot, opts: { signal?: AbortSignal } = {}): Promise<Solved> {
  try { parseSnapshot(snapshot); } catch (e) { return Promise.reject(e); }
  if (opts.signal?.aborted) return Promise.reject(new SolveCancelled());
  const w = get(); const id = ++seq;
  return new Promise<Solved>((resolve, reject) => {
    const done = () => { w.removeEventListener("message", onMsg); w.removeEventListener("error", onErr); opts.signal?.removeEventListener("abort", onAbort); };
    const onMsg = (ev: MessageEvent) => { if (ev.data.id !== id) return; done(); ev.data.ok ? resolve({ result: ev.data.result, verdict: ev.data.verdict, ms: ev.data.ms }) : reject(new Error(ev.data.message)); };
    const onErr = (ev: ErrorEvent) => { done(); if (worker === w) { w.terminate(); worker = null; } reject(new Error(ev.message || "solver worker failed")); };
    const onAbort = () => { done(); w.terminate(); if (worker === w) worker = null; reject(new SolveCancelled()); };
    w.addEventListener("message", onMsg); w.addEventListener("error", onErr); opts.signal?.addEventListener("abort", onAbort);
    w.postMessage({ id, snapshot });
  });
}
