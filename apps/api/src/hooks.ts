// Dependency-injection seam: tests (and only tests) override the chain client; production always uses the real RPC.
import type { ChainClient } from "./chain";
import type { Env } from "./env";
import { stellarChain } from "./chain-stellar";
let override: ChainClient | undefined;
export const setChainOverride = (c: ChainClient | undefined) => { override = c; };
export const getChain = (env: Env): ChainClient => override ?? stellarChain(env);
