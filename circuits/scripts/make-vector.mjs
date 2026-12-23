#!/usr/bin/env node
// Writes fixtures/rounds.json: two proved rounds at fixed test addresses, so the
// Rust contracts check the same encodings and a real proof.
// TEST ONLY: salts are derived from labels. A live round must never use them.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as snarkjs from 'snarkjs';
import { StrKey } from '@stellar/stellar-sdk';
import * as core from '@clearing-confidential/privacy-core/private-round';

const at = (p) => new URL(`../${p}`, import.meta.url).pathname;
const fixture = JSON.parse(readFileSync(at('../packages/privacy-core/fixtures/round-240.json'), 'utf8'));
const seed = (label) => createHash('sha256').update(`TEST ONLY ${label}`).digest();
const salt = (label) => core.hashToField(seed(label));
const contract = (label) => StrKey.encodeContract(seed(label));
const passphrase = 'Test SDF Network ; September 2015';
const base = { passphrase, gate: contract('gate'), verifier: contract('verifier'), inventory: contract('inventory'), token: contract('token'), expiresLedger: 1000, parties: ['A', 'B', 'C'].map(contract) };
const accounts = ['A', 'B', 'C'].map((p) => StrKey.encodeEd25519PublicKey(seed(p)));
const policies = fixture.policies.map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, BigInt(v)])));
const hex = (v) => core.toHex(core.fieldToBytes(v));

const rounds = {};
for (const [name, owed] of [['demo', fixture.owed], ['same_payments', fixture.samePublicPayments.owed]]) {
  const roundId = new Uint8Array(seed(`round ${name}`));
  const domain = core.domainTag({ ...base, roundId });
  const records = [0, 1, 2].map((slot) => core.recordId({ ...base, roundId, slot, version: 1, debtor: base.parties[slot], creditor: base.parties[(slot + 1) % 3] }));
  const s = core.buildStatement({ domain, records, debts: owed.map((a, i) => ({ amount: BigInt(a), salt: salt(`${name} debt ${i}`) })), policies: policies.map((policy, i) => ({ policy, salt: salt(`${name} policy ${i}`) })), residualSalts: [0, 1, 2].map((i) => salt(`${name} residual ${i}`)) });
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(s.input, at('artifacts/private_round.wasm'), at('artifacts/proving_key.zkey'));
  if (publicSignals.join() !== s.publicInputs.join()) throw new Error('public inputs differ');
  const bytes = core.encodeProof(proof);
  rounds[name] = { round_id: core.toHex(roundId), proof: core.toHex(core.concat(bytes.a, bytes.b, bytes.c)), public_inputs: s.publicInputs.map(hex) };
}
// The same identifiers with ordinary G... accounts as parties.
const roundId = new Uint8Array(seed('round accounts'));
const withAccounts = { round_id: core.toHex(roundId), parties: accounts, domain: hex(core.domainTag({ ...base, parties: accounts, roundId })),
  record_ids: [0, 1, 2].map((slot) => hex(core.recordId({ ...base, roundId, slot, version: 1, debtor: accounts[slot], creditor: accounts[(slot + 1) % 3] }))) };
writeFileSync(at('fixtures/rounds.json'), `${JSON.stringify({ warning: 'TEST ONLY. Fixed salts: never use in a live round.', ...base, expires_ledger: base.expiresLedger, expiresLedger: undefined, rounds, with_accounts: withAccounts }, null, 2)}\n`);
process.exit(0);
