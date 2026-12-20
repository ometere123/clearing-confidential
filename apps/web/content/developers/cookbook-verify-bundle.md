---
title: Verify a proof bundle in CI
group: Cookbook
order: 54
summary: Gate releases on EXECUTION_VERIFIED.
---
```bash
clearing verify-bundle bundle.json; test $? -eq 0
```
Exit 0 requires `EXECUTION_VERIFIED`; 3 means only mathematics was verified.
