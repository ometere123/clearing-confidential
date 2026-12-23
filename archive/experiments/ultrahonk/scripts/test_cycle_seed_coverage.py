#!/usr/bin/env python3
"""Check deterministic synthetic cycle openings against one pinned circuit."""

import json
import os
import subprocess
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) == 2:
        rows = [json.loads(line) for line in Path(sys.argv[1]).read_text().splitlines() if line]
    elif len(sys.argv) == 1:
        repo = Path(__file__).resolve().parents[3]
        script = repo / "experiments/ultrahonk/scripts/inventory-link.mts"
        rows = []
        for seed in range(16):
            env = os.environ.copy()
            env.update(
                CC_INVENTORY_RELATION="partial-cycle-unique-v2",
                CC_INVENTORY_TEST_SEED=str(seed),
                CC_INVENTORY_VARY_CYCLE_INPUTS="1",
            )
            completed = subprocess.run(
                ["pnpm", "exec", "tsx", str(script)],
                cwd=repo,
                env=env,
                check=True,
                text=True,
                capture_output=True,
            )
            rows.append(json.loads(completed.stdout.splitlines()[-1]))
    else:
        raise SystemExit("usage: test_cycle_seed_coverage.py [results.jsonl]")
    expected = list(range(16))
    seeds = [int(row["synthetic_test_seed"]) for row in rows]
    if seeds != expected:
        raise SystemExit(f"expected ordered cycle seeds 0..15, received {seeds}")
    if not all(row.get("cycle_inputs_varied") is True for row in rows):
        raise SystemExit("cycle input variation was not enabled for every seed")
    source_hashes = {row["source_sha256"] for row in rows}
    if len(source_hashes) != 1:
        raise SystemExit("synthetic openings were not checked against one unchanged circuit source")
    scenario_hashes = [row.get("synthetic_opening_sha256") for row in rows]
    if any(not value for value in scenario_hashes) or len(set(scenario_hashes)) != len(expected):
        raise SystemExit("seeded synthetic policy/opening scenarios are missing or not distinct")
    if any(not row.get("public_output", {}).get("transfers") for row in rows):
        raise SystemExit("one or more canonical public settlement projections are missing")
    print(
        "cycle_seed_coverage_passed "
        f"seeds={len(rows)} unique_openings={len(set(scenario_hashes))} "
        f"circuit_sha256={next(iter(source_hashes))}"
    )


if __name__ == "__main__":
    main()
