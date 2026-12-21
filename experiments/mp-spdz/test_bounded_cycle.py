#!/usr/bin/env python3
"""Independent oracle, adversarial fixture and provenance checks for the cycle MPC."""
import hashlib
import json
from pathlib import Path
import unittest

from benchmark import BOUNDED_CYCLE_FIXTURES, bounded_cycle_oracle, parse_bounded_cycle_outputs

ROOT = Path(__file__).resolve().parent


class BoundedCycleTest(unittest.TestCase):
    def test_bounded_canonical_outputs_match_exact_oracle(self):
        self.assertEqual(
            bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["valid"]),
            {"feasible": True, "weighted": 17, "total": 9, "cash": 2, "net_positions": [2, -1, -1]},
        )
        for name in ("mismatched-opening", "unaccepted-edge", "infeasible-floors", "invalid-range"):
            with self.subTest(name=name):
                output = bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES[name])
                self.assertFalse(output["feasible"])
                self.assertEqual(output["net_positions"], [0, 0, 0])
        self.assertEqual(
            bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["accepted-subset-one-edge"]),
            {"feasible": True, "weighted": 6, "total": 2, "cash": 2, "net_positions": [-2, 0, 2]},
        )
        self.assertEqual(
            bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["accepted-subset-two-edges"]),
            {"feasible": True, "weighted": 14, "total": 6, "cash": 4, "net_positions": [2, -4, 2]},
        )
        self.assertEqual(
            bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["accepted-subset-empty"]),
            {"feasible": True, "weighted": 0, "total": 0, "cash": 0, "net_positions": [0, 0, 0]},
        )

    def test_input_fixtures_have_exact_shape_and_fail_closed(self):
        for name, values in BOUNDED_CYCLE_FIXTURES.items():
            with self.subTest(name=name):
                self.assertEqual(len(values), 3)
                self.assertTrue(all(len(party) == 8 for party in values))
        self.assertFalse(bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["mismatched-opening"])["feasible"])
        self.assertFalse(bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["unaccepted-edge"])["feasible"])
        self.assertTrue(bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["accepted-subset-one-edge"])["feasible"])

    def test_party_output_parser_requires_owner_scope_and_rejects_aggregate_output(self):
        expected = bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES["valid"])
        output = (
            "participant=0 clearing_feasible=1 net=2\n"
            "participant=1 clearing_feasible=1 net=-1\n"
            "participant=2 clearing_feasible=1 net=-1\n"
        )
        self.assertEqual(
            parse_bounded_cycle_outputs(output, expected),
            {"feasible": True, "owner_scoped_net_positions": [2, -1, -1]},
        )
        with self.assertRaisesRegex(RuntimeError, "owner-scoped"):
            parse_bounded_cycle_outputs(output.replace("participant=2", "participant=1"), expected)
        with self.assertRaisesRegex(RuntimeError, "aggregates"):
            parse_bounded_cycle_outputs(output + "weighted=17\n", expected)

    def test_recorded_source_hashes_match_current_experiment(self):
        metadata = json.loads((ROOT / "RESULTS-2026-12-21-bounded-cycle.json").read_text(encoding="utf-8"))
        for field, path in (
            ("current_source_sha256", ROOT / "cc_bounded_cycle.mpc"),
            ("current_benchmark_sha256", ROOT / "benchmark.py"),
        ):
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), metadata[field], field)


if __name__ == "__main__":
    unittest.main()
