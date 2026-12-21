#!/usr/bin/env -S pnpm exec tsx
/** Exhaustive oracle for the bounded weighted two-edge star with reserves and receipt floors. */
type Score = readonly [weighted: number, total: number, negativeCash: number];
const compare = (a: Score, b: Score) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
let feasibleCases = 0;
let infeasibleCases = 0;
let feasibleAssignments = 0;
for (let highAmount = 1; highAmount <= 10; highAmount++) {
  for (let lowAmount = 1; lowAmount <= 10; lowAmount++) {
    for (let capacity = 0; capacity <= 20; capacity++) {
      for (let highFloor = 0; highFloor <= Math.min(9, highAmount); highFloor++) {
        for (let lowFloor = 0; lowFloor <= Math.min(9, lowAmount); lowFloor++) {
          let best: Score | undefined;
          let bestDischarge: readonly [number, number] | undefined;
          let bestCount = 0;
          for (let high = highFloor; high <= highAmount; high++) {
            for (let low = lowFloor; low <= lowAmount; low++) {
              if (high + low > capacity) continue;
              feasibleAssignments++;
              const score: Score = [2 * high + low, high + low, -(high + low)];
              if (!best || compare(score, best) > 0) {
                best = score;
                bestDischarge = [high, low];
                bestCount = 1;
              } else if (compare(score, best) === 0) {
                bestCount++;
              }
            }
          }

          const feasible = highFloor + lowFloor <= capacity;
          if (!feasible) {
            if (best) throw new Error('Infeasible floor combination produced a feasible assignment');
            infeasibleCases++;
            continue;
          }
          if (!best || !bestDischarge) throw new Error('Feasible lower bounds produced no assignment');

          const remaining = capacity - highFloor - lowFloor;
          const highExtra = Math.min(highAmount - highFloor, remaining);
          const formulaHigh = highFloor + highExtra;
          const lowExtra = Math.min(lowAmount - lowFloor, remaining - highExtra);
          const formulaLow = lowFloor + lowExtra;
          const formulaScore: Score = [2 * formulaHigh + formulaLow, formulaHigh + formulaLow, -(formulaHigh + formulaLow)];
          if (compare(formulaScore, best) !== 0 || formulaHigh !== bestDischarge[0]
            || formulaLow !== bestDischarge[1] || bestCount !== 1) {
            throw new Error(`Bounded policy formula differs from exhaustive optimum: ${highAmount}/${lowAmount}/${capacity}/${highFloor}/${lowFloor}`);
          }
          feasibleCases++;
        }
      }
    }
  }
}
console.log(JSON.stringify({
  status: 'verified',
  domain: 'two divisible star obligations, weights 2/1, one shared capacity, two minimum receipt floors',
  amount_range: [1, 10],
  floor_range: [0, 9],
  capacity_range: [0, 20],
  feasible_cases: feasibleCases,
  infeasible_cases: infeasibleCases,
  feasible_assignments: feasibleAssignments,
  unique_optimum: true,
}));
