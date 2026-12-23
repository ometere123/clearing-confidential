#!/usr/bin/env -S pnpm exec tsx
/** Exhaustive small-domain oracle for the fixed 2:1 partial-star objective. */
type Score = readonly [weighted:number,total:number,negativeCash:number];
const greater=(a:Score,b:Score)=>a[0]>b[0] || (a[0]===b[0] && (a[1]>b[1] || (a[1]===b[1] && a[2]>b[2])));
let cases=0, assignments=0;
for(let highAmount=1;highAmount<=10;highAmount++) {
  for(let lowAmount=1;lowAmount<=10;lowAmount++) {
    for(let capacity=0;capacity<=20;capacity++) {
      let best:Score|undefined, bestDischarge:[number,number]|undefined, bestCount=0;
      for(let high=0;high<=highAmount;high++) {
        for(let low=0;low<=lowAmount;low++) {
          if(high+low>capacity) continue;
          assignments++;
          const score:Score=[2*high+low,high+low,-(high+low)];
          if(best===undefined || greater(score,best)) { best=score;bestDischarge=[high,low];bestCount=1; }
          else if(score[0]===best[0] && score[1]===best[1] && score[2]===best[2]) bestCount++;
        }
      }
      const high=Math.min(highAmount,capacity);
      const low=Math.min(lowAmount,capacity-high);
      const formula:Score=[2*high+low,high+low,-(high+low)];
      if(!best || !bestDischarge || formula[0]!==best[0] || formula[1]!==best[1] || formula[2]!==best[2]
        || high!==bestDischarge[0] || low!==bestDischarge[1] || bestCount!==1) {
        throw new Error(`Greedy partial-star objective is suboptimal for ${highAmount}/${lowAmount}/${capacity}`);
      }
      cases++;
    }
  }
}
console.log(JSON.stringify({status:'verified',domain:'two divisible star obligations with weights 2/1 and one shared integer capacity',amount_range:[1,10],capacity_range:[0,20],cases,feasible_assignments:assignments,unique_optimum:true}));
