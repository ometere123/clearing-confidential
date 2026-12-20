---
title: Solve and verify in CI
group: Cookbook
order: 51
summary: Run the exact solver and verify its certificate in a pipeline.
---
```bash
node solve-and-verify.mjs && echo "certificate ok"
```
The script exits non-zero if the remote or local verifier rejects the result.
