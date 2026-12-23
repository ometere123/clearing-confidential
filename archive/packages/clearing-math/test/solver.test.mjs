import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solveClearingRound, verifyClearingRoundCertificate } from '../src/index.mjs';

const round = {
  schemaVersion: 1,
  roundId: 'synthetic-round-001',
  network: 'Test SDF Network ; September 2015',
  assetId: 'TEST:GBTESTISSUER',
  periodDischargeBudget: '110',
  participants: [
    { id: 'A', balance: '100', protectedReserve: '20', spendCap: '80', periodBudgetRemaining: '80', minimumReceipt: '0', allowZeroReceipt: true },
    { id: 'B', balance: '0', protectedReserve: '0', spendCap: '100', periodBudgetRemaining: '100', minimumReceipt: '50', allowZeroReceipt: false },
    { id: 'C', balance: '70', protectedReserve: '10', spendCap: '80', periodBudgetRemaining: '80', minimumReceipt: '0', allowZeroReceipt: true },
  ],
  obligations: [
    { id: 'O-1', debtor: 'A', creditor: 'B', remaining: '60', step: '10', priority: '3', accepted: true, authorized: true, live: true, network: 'Test SDF Network ; September 2015', assetId: 'TEST:GBTESTISSUER' },
    { id: 'O-2', debtor: 'B', creditor: 'C', remaining: '50', step: '10', priority: '2', accepted: true, authorized: true, live: true, network: 'Test SDF Network ; September 2015', assetId: 'TEST:GBTESTISSUER' },
    { id: 'O-3', debtor: 'C', creditor: 'A', remaining: '40', step: '10', priority: '1', accepted: true, authorized: true, live: true, network: 'Test SDF Network ; September 2015', assetId: 'TEST:GBTESTISSUER' },
  ],
};

test('exhaustive solver finds the exact lexicographic optimum and conserves net positions', () => {
  const result = solveClearingRound(round);
  assert.equal(result.status, 'OPTIMAL');
  assert.deepEqual(result.selectedDischarges.map((item) => item.discharged), ['60', '50', '0']);
  assert.deepEqual(result.objective.priorityTotals, [
    { priority: '3', discharged: '60' },
    { priority: '2', discharged: '50' },
    { priority: '1', discharged: '0' },
  ]);
  assert.equal(result.certificate.searchSpace, '210');
  assert.equal(result.certificate.evaluatedAssignments, '210');
  assert.equal(result.participantSettlement.reduce((sum, item) => sum + BigInt(item.netDebit), 0n), 0n);
  assert.equal(verifyClearingRoundCertificate(round, result).valid, true);
});

test('canonical ordering produces the same digest and output for reordered arrays', () => {
  const reversed = { ...round, participants: [...round.participants].reverse(), obligations: [...round.obligations].reverse() };
  assert.deepEqual(solveClearingRound(reversed), solveClearingRound(round));
});

test('independent checker rejects altered outputs and incomplete certificates', () => {
  const result = solveClearingRound(round);
  const altered = structuredClone(result);
  altered.selectedDischarges[0].discharged = '50';
  assert.throws(() => verifyClearingRoundCertificate(round, altered), /does not match independent recomputation/);
  const incomplete = structuredClone(result);
  incomplete.certificate.complete = false;
  assert.throws(() => verifyClearingRoundCertificate(round, incomplete), /does not match independent recomputation/);
});

test('exhaustive certificate proves infeasibility inside the supported domain', () => {
  const impossible = structuredClone(round);
  impossible.participants.find((item) => item.id === 'B').minimumReceipt = '70';
  const result = solveClearingRound(impossible);
  assert.equal(result.status, 'INFEASIBLE');
  assert.equal(result.certificate.evaluatedAssignments, result.certificate.searchSpace);
  assert.equal(result.objective, null);
  assert.equal(verifyClearingRoundCertificate(impossible, result).status, 'INFEASIBLE');
});

test('unsupported search spaces and non-canonical monetary values fail explicitly', () => {
  const tooLarge = structuredClone(round);
  tooLarge.obligations[0].remaining = '1000000';
  tooLarge.obligations[0].step = '1';
  assert.throws(() => solveClearingRound(tooLarge), /Unsupported problem size/);
  const unsafe = structuredClone(round);
  unsafe.participants[0].balance = 9007199254740992;
  assert.throws(() => solveClearingRound(unsafe), /canonical non-negative decimal string/);
});

test('unaccepted, unauthorized, cross-asset and non-divisible obligations are rejected', () => {
  for (const mutation of [
    (copy) => { copy.obligations[0].accepted = false; },
    (copy) => { copy.obligations[0].authorized = false; },
    (copy) => { copy.obligations[0].assetId = 'OTHER:ISSUER'; },
    (copy) => { copy.obligations[0].remaining = '61'; },
  ]) {
    const invalid = structuredClone(round);
    mutation(invalid);
    assert.throws(() => solveClearingRound(invalid));
  }
});

test('1,000 seeded small cases agree with the separate exhaustive checker', () => {
  let state = 0x5eed1234;
  const next = (bound) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % bound;
  };
  for (let index = 0; index < 1000; index += 1) {
    const roundId = `seeded-${index.toString().padStart(4, '0')}`;
    const makeEdge = (id, debtor, creditor) => ({
      id,
      debtor,
      creditor,
      remaining: String(next(4) + 1),
      step: '1',
      priority: String(next(3)),
      accepted: true,
      authorized: true,
      live: true,
      network: 'Test SDF Network ; September 2015',
      assetId: 'TEST:GBTESTISSUER',
    });
    const caseInput = {
      schemaVersion: 1,
      roundId,
      network: 'Test SDF Network ; September 2015',
      assetId: 'TEST:GBTESTISSUER',
      periodDischargeBudget: String(next(9)),
      participants: ['A', 'B', 'C'].map((id) => ({
        id,
        balance: String(next(8)),
        protectedReserve: String(next(4)),
        spendCap: String(next(8)),
        periodBudgetRemaining: String(next(8)),
        minimumReceipt: String(next(5)),
        allowZeroReceipt: next(2) === 0,
      })),
      obligations: [makeEdge('O-1', 'A', 'B'), makeEdge('O-2', 'B', 'C')],
    };
    const result = solveClearingRound(caseInput);
    assert.equal(verifyClearingRoundCertificate(caseInput, result).valid, true);
    if (result.status === 'OPTIMAL') {
      assert.equal(result.participantSettlement.reduce((sum, item) => sum + BigInt(item.netDebit), 0n), 0n);
    }
  }
});

test('checked-in feasible and infeasible fixtures reproduce their recorded certificates', () => {
  for (const name of ['clearing-round', 'clearing-round-infeasible']) {
    const input = JSON.parse(readFileSync(new URL(`../../../examples/${name}.json`, import.meta.url), 'utf8'));
    const recordedWithFlag = JSON.parse(readFileSync(new URL(`../../../examples/${name}-result.json`, import.meta.url), 'utf8'));
    const { independentlyVerified, ...recorded } = recordedWithFlag;
    assert.equal(independentlyVerified, true);
    assert.deepEqual(solveClearingRound(input), recorded);
    assert.equal(verifyClearingRoundCertificate(input, recorded).valid, true);
  }
});
