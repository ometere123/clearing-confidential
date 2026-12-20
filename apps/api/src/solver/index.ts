// Rust optimizer compiled to wasm32 (C ABI). One instance per call: no shared mutable state between requests.
import solverModule from "./clearing_optimizer.wasm";

interface Exports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  clearing_alloc(len: number): number;
  clearing_free(ptr: number, cap: number): void;
  clearing_solve(ptr: number, len: number): number;
  clearing_result_len(): number;
}

export const MAX_SNAPSHOT_BYTES = 256 * 1024;

export function solveSnapshot(snapshotJson: string): any {
  const input = new TextEncoder().encode(snapshotJson);
  if (input.length > MAX_SNAPSHOT_BYTES) throw new SolverInputError("snapshot too large");
  const inst = new WebAssembly.Instance(solverModule as WebAssembly.Module, {});
  const x = inst.exports as Exports;
  const inPtr = x.clearing_alloc(input.length);
  new Uint8Array(x.memory.buffer, inPtr, input.length).set(input);
  const outPtr = x.clearing_solve(inPtr, input.length);
  const outLen = x.clearing_result_len();
  const out = new TextDecoder().decode(new Uint8Array(x.memory.buffer, outPtr, outLen).slice());
  x.clearing_free(outPtr, outLen);
  x.clearing_free(inPtr, input.length);
  const parsed = JSON.parse(out);
  if (parsed.error) throw new SolverInputError(parsed.error.message, parsed.error.code);
  return parsed;
}
export class SolverInputError extends Error { constructor(m: string, readonly code = "INVALID_SNAPSHOT") { super(m); } }
