#!/usr/bin/env node

const network = 'Test SDF Network ; September 2015';
const assetId = 'TEST:GBTESTISSUER';
const participants = Array.from({ length: 12 }, (_, index) => ({
  id: `P${String(index).padStart(2, '0')}`,
  balance: '100',
  protectedReserve: '20',
  spendCap: '80',
  periodBudgetRemaining: '80',
  minimumReceipt: '25',
  allowZeroReceipt: true,
}));
const pairs = [
  ...Array.from({ length: 12 }, (_, index) => [index, (index + 1) % 12]),
  [0, 3], [2, 5], [4, 7], [6, 9], [8, 11], [10, 1],
];
const obligations = pairs.map(([from, to], index) => ({
  id: `E-${String(index + 1).padStart(2, '0')}`,
  debtor: `P${String(from).padStart(2, '0')}`,
  creditor: `P${String(to).padStart(2, '0')}`,
  remaining: '25',
  step: '25',
  priority: String((index % 3) + 1),
  accepted: true,
  authorized: true,
  live: true,
  network,
  assetId,
}));
const fixture = {
  schemaVersion: 1,
  roundId: 'synthetic-12p-18e-directed-density-0.136',
  network,
  assetId,
  periodDischargeBudget: '250',
  participants,
  obligations,
};
process.stdout.write(`${JSON.stringify(fixture, null, 2)}\n`);
