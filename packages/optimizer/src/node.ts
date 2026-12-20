// Node entry: loads the WASM binary shipped inside this package.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { loadSolver, type SolveFn } from "./index";
export * from "./index";

/** Absolute path of the bundled optimizer binary. */
export const wasmPath = (): string => fileURLToPath(new URL("../clearing_optimizer.wasm", import.meta.url));
/** SHA-256 (hex) of the bundled binary, so callers can pin it. */
export const wasmSha256 = (): string => createHash("sha256").update(readFileSync(wasmPath())).digest("hex");
/** The solver backed by the bundled binary. */
export const bundledSolver = (): SolveFn => loadSolver(readFileSync(wasmPath()));
