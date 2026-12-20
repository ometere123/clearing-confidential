-- Contract v2: cumulative period budgets are part of a policy.
ALTER TABLE chain_policies ADD COLUMN period_budget TEXT NOT NULL DEFAULT '0' CHECK (period_budget NOT GLOB '*[^0-9]*' AND length(period_budget) BETWEEN 1 AND 39);
ALTER TABLE chain_policies ADD COLUMN period_ledgers INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chain_policies ADD COLUMN budget_remaining TEXT CHECK (budget_remaining IS NULL OR (budget_remaining NOT GLOB '*[^0-9]*' AND length(budget_remaining) BETWEEN 1 AND 39));
