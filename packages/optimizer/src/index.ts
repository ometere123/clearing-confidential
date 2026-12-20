// Browser- and Node-safe loader for the exact Rust optimizer compiled to WebAssembly (C ABI, no imports, one instance per call).
import { parseSnapshot, type Snapshot } from "@clearing-confidential/schema";

interface Exports extends WebAssembly.Exports { memory: WebAssembly.Memory; clearing_alloc(n: number): number; clearing_free(p: number, c: number): void; clearing_solve(p: number, n: number): number; clearing_result_len(): number }

/** Raised when the optimizer rejects the snapshot (for example totals above 2^100 or malformed amounts). */
export class SolverInputError extends Error { constructor(m: string, readonly code = "INVALID_SNAPSHOT") { super(m); this.name = "SolverInputError"; } }

export type SolveFn = (snapshot: Snapshot) => any;

/** Compile the optimizer from raw WASM bytes (fetch it in a browser, or use `@clearing-confidential/optimizer/node`). */
export function loadSolver(wasm: Uint8Array): SolveFn {
  const mod = new WebAssembly.Module(wasm as unknown as BufferSource);
  return (snapshot) => {
    parseSnapshot(snapshot);
    const x = new WebAssembly.Instance(mod, {}).exports as Exports;
    const input = new TextEncoder().encode(JSON.stringify(snapshot));
    const ip = x.clearing_alloc(input.length);
    new Uint8Array(x.memory.buffer, ip, input.length).set(input);
    const op = x.clearing_solve(ip, input.length), ol = x.clearing_result_len();
    const out = JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, op, ol).slice()));
    x.clearing_free(op, ol); x.clearing_free(ip, input.length);
    if (out.error) throw new SolverInputError(out.error.message, out.error.code);
    return out;
  };
}
