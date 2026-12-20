---
title: Sweep the frontier
group: Cookbook
order: 52
summary: Choose a cash cap before proposing.
---
```bash
node frontier.mjs
```
Pick the lowest cap with status `OPTIMAL` that meets your liquidity target. `INFEASIBLE` caps cannot satisfy every policy.
