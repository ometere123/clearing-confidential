/** Local research preflight. It does not authenticate RPC responses or authorize settlement. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StrKey } from '@stellar/stellar-sdk';
import { computeConfidentialInventoryRoots, computeConfidentialPolicyRoot, type ConfidentialSealedInventory } from '../../../packages/stellar/src/confidential-round';
import { encodeInventoryResearchPublicStatement } from './inventory-verifier-policy.mts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('../../../examples/flagship-snapshot.json', import.meta.url)), 'utf8'));
const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../../deployments/testnet-confidential-round-v2.json', import.meta.url)), 'utf8'));
const parties = fixture.parties.map((p: {address: string}) => p.address).sort((a: string, b: string) => Buffer.compare(StrKey.decodeEd25519PublicKey(a), StrKey.decodeEd25519PublicKey(b)));
export const INVENTORY_RESEARCH_CONTEXT = Object.freeze({
  network: 'Test SDF Network ; September 2015',
  contractId: manifest.contract_id as string,
  roundId: sha('CC fixed synthetic inventory proof fixture v1'),
  expiresLedger: 9000000,
  participantAddresses: Object.freeze([...parties] as string[]),
  recordIds: Object.freeze([sha('CC fixed synthetic proof edge 0'), sha('CC fixed synthetic proof edge 1')]),
  ciphertextHashes: Object.freeze([sha('synthetic ciphertext record 0'), sha('synthetic ciphertext record 1')]),
});
const hex32 = (value: unknown) => {
  if (!(value instanceof Uint8Array) || value.length !== 32) throw new TypeError('Expected 32-byte inventory field');
  return Buffer.from(value).toString('hex');
};
const isSealed = (state: unknown) => state === 'Sealed' || state === 1 || state === '1';
const isAccepted = (state: unknown) => state === 'Accepted' || state === 1 || state === '1';

/** Validate the fixed metadata and roots before constructing the proof's public fields.
 * The caller must independently trust the state and ledger source and obtain approvals.
 * State can change after this function returns. No proof or settlement is performed.
 */
export function expectedInputsFromInventoryResearchSnapshot(input: {
  network: string; contractId: string; currentLedger: number; inventory: ConfidentialSealedInventory;
  transferHigh: number; transferLow: number;
}): string[] {
  const c = INVENTORY_RESEARCH_CONTEXT;
  const { inventory, network, contractId, currentLedger } = input;
  const r = inventory.round;
  if (manifest.product !== 'clearing-confidential' || manifest.network !== 'stellar-testnet'
    || network !== c.network || contractId !== c.contractId || hex32(r.id) !== c.roundId
    || r.expires_ledger !== c.expiresLedger || !Number.isSafeInteger(currentLedger)
    || currentLedger < 1 || currentLedger > r.expires_ledger || !isSealed(r.state)) {
    throw new Error('Snapshot does not match the fixed, unexpired research context');
  }
  if (r.participants.length !== 3 || r.participants.some((p, i) => p.address !== c.participantAddresses[i] || p.version !== 1)
    || r.declared_count !== 2 || r.accepted_count !== 2 || inventory.computed_accepted_count !== 2
    || inventory.records.length !== 2 || inventory.preview.declared_count !== 2
    || inventory.preview.accepted_count !== 2 || inventory.preview.unresolved_count !== 0) {
    throw new Error('Snapshot participant or inventory counts do not match the research circuit');
  }
  for (let i = 0; i < 2; i++) {
    const record = inventory.records[i]!;
    if (hex32(record.id) !== c.recordIds[i] || record.debtor !== c.participantAddresses[0]
      || record.creditor !== c.participantAddresses[i + 1] || record.version !== 2
      || !isAccepted(record.state) || hex32(record.ciphertext_hash) !== c.ciphertextHashes[i]) {
      throw new Error('Snapshot record does not match the fixed research circuit');
    }
  }
  const policyRoot = computeConfidentialPolicyRoot({ contractId, networkPassphrase: network, roundId: c.roundId, participants: r.participants });
  const roots = computeConfidentialInventoryRoots({ contractId, networkPassphrase: network, roundId: c.roundId, policyRoot, expiresLedger: r.expires_ledger, records: inventory.records });
  if (policyRoot !== hex32(r.policy_root) || roots.inventoryRoot !== hex32(r.inventory_root)
    || roots.acceptedRoot !== hex32(r.accepted_root) || roots.inventoryRoot !== hex32(inventory.preview.inventory_root)
    || roots.acceptedRoot !== hex32(inventory.preview.accepted_root)) {
    throw new Error('Snapshot roots do not match its records and preview');
  }
  return encodeInventoryResearchPublicStatement({ policyRoot, ...roots, transferHigh: input.transferHigh, transferLow: input.transferLow });
}
