#!/usr/bin/env node

const network = 'Test SDF Network ; September 2015';
const assetId = 'TEST:GBTESTISSUER';
const participantCount = Number(process.argv[2] ?? 12);
const obligationCount = Number(process.argv[3] ?? 18);
if (!Number.isSafeInteger(participantCount) || participantCount < 4 || participantCount > 40) {
  throw new RangeError('participantCount must be an integer between 4 and 40');
}
if (!Number.isSafeInteger(obligationCount) || obligationCount < participantCount || obligationCount > 19) {
  throw new RangeError('obligationCount must be an integer between participantCount and 19');
}
if (obligationCount > participantCount * (participantCount - 1)) {
  throw new RangeError('obligationCount exceeds the number of distinct directed edges');
}
const participants = Array.from({ length: participantCount }, (_, index) => ({
  id: `P${String(index).padStart(2, '0')}`,
  balance: '100',
  protectedReserve: '20',
  spendCap: '80',
  periodBudgetRemaining: '80',
  minimumReceipt: '25',
  allowZeroReceipt: true,
}));
const pairs = Array.from({ length: participantCount }, (_, index) => [index, (index + 1) % participantCount]);
for (let index = 0; pairs.length < obligationCount && index < participantCount; index += 2) {
  const pair = [index, (index + 3) % participantCount];
  if (pair[0] !== pair[1] && !pairs.some(([from, to]) => from === pair[0] && to === pair[1])) pairs.push(pair);
}
for (let offset = 2; pairs.length < obligationCount && offset < participantCount; offset += 1) {
  for (let from = 0; pairs.length < obligationCount && from < participantCount; from += 1) {
    const pair = [from, (from + offset) % participantCount];
    if (!pairs.some(([previousFrom, previousTo]) => previousFrom === pair[0] && previousTo === pair[1])) pairs.push(pair);
  }
}
if (pairs.length < obligationCount) throw new RangeError('unable to generate the requested distinct edges');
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
  roundId: `synthetic-${participantCount}p-${obligationCount}e-directed-density-${(obligationCount / (participantCount * (participantCount - 1))).toFixed(3)}`,
  network,
  assetId,
  periodDischargeBudget: String(Math.min(250, Math.ceil(obligationCount * 0.55) * 25)),
  participants,
  obligations,
};
process.stdout.write(`${JSON.stringify(fixture, null, 2)}\n`);
