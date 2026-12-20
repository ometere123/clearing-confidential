import type { ProposalCoordinator } from "./coordinator";

export interface Env {
  DB: D1Database;
  PROPOSAL_COORDINATOR: DurableObjectNamespace<ProposalCoordinator>;
  DOCS?: R2Bucket;
  STELLAR_NETWORK: string;
  STELLAR_NETWORK_PASSPHRASE: string;
  STELLAR_RPC_URL: string;
  CLEARING_CONTRACT_ID: string;
  SETTLEMENT_TOKEN_ID: string;
  /** Display identity of the independently configured Testnet settlement asset. */
  SETTLEMENT_ASSET_CODE?: string;
  SETTLEMENT_ASSET_ISSUER?: string;
  ASSET_CLASS?: string;
  APP_ORIGIN: string;
  /** Non-sensitive release identifier (git commit sha) passed at deploy time: `wrangler deploy --var RELEASE_SHA:<sha>`. */
  RELEASE_SHA?: string;
  /** sha256 of the optimizer WASM bundled in this deployment, declared at deploy time from the committed .sha256 file: `--var SOLVER_WASM_SHA256:<hex>`. */
  SOLVER_WASM_SHA256?: string;
  /** sha256 of the independently deployed contract WASM, embedded in proof bundles as the contract identity. */
  CONTRACT_WASM_SHA256?: string;
  DEMO_LIVE_ENABLED: string;
  /** Delay between post-submit reconcile polls in /execute (ms). */
  EXECUTE_POLL_MS?: string;
  /** base64 32-byte AES-GCM key for stored auth entries (secret). */
  AUTH_ENC_KEY?: string;
  /** Testnet-only throwaway fee payer / tx source (secret). Never a user's key; holds no obligations. */
  RELAYER_SECRET?: string;
}
export type Vars = { session?: { address: string; csrfHash: string }; orgId?: string; role?: "owner" | "accountant" | "reviewer"; chain: import("./chain").ChainClient; now: () => number };
export type AppEnv = { Bindings: Env; Variables: Vars };
