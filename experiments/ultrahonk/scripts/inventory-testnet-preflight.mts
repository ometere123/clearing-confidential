/** Read-only negative check: a different deployed Testnet round must not match this fixed circuit. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installProxyAwareFetch } from '../../../packages/cli/src/proxy-fetch';
import { Chain, TESTNET } from '../../../packages/stellar/src/client';
import { ConfidentialRoundClient } from '../../../packages/stellar/src/confidential-round';
import { expectedInputsFromInventoryResearchSnapshot, INVENTORY_RESEARCH_CONTEXT } from './inventory-state.mts';

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../../deployments/testnet-confidential-round-v2.json', import.meta.url)), 'utf8'));
if (manifest.product !== 'clearing-confidential' || manifest.network !== 'stellar-testnet'
  || manifest.contract_id !== INVENTORY_RESEARCH_CONTEXT.contractId) throw new Error('Unexpected Testnet manifest');
const roundId = manifest.round_history.at(-1).round_id as string;
if (roundId === INVENTORY_RESEARCH_CONTEXT.roundId) throw new Error('Negative test requires a different round');
installProxyAwareFetch();
const chain = new Chain(TESTNET);
const client = new ConfidentialRoundClient(chain, manifest.contract_id);
const inventory = await client.getSealedInventory(manifest.relayer_public_key, roundId);
const currentLedger = await chain.latestLedger();
let rejected = false;
try {
  expectedInputsFromInventoryResearchSnapshot({ network: TESTNET.passphrase, contractId: manifest.contract_id, currentLedger, inventory, transferHigh: 0, transferLow: 0 });
} catch (error) {
  if (!(error instanceof Error) || error.message !== 'Snapshot does not match the fixed, unexpired research context') throw error;
  rejected = true;
}
if (!rejected) throw new Error('A different Testnet round unexpectedly matched the fixed research circuit');
console.log(JSON.stringify({ status: 'different_round_rejected', network: 'stellar-testnet', contract_id: manifest.contract_id, round_id: roundId,
  ledger: currentLedger, submitted_transaction: false, scope: 'read-only RPC preflight; no proof, participant authorization or settlement' }));
