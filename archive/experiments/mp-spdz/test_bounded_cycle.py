#!/usr/bin/env python3
"""Independent oracle, adversarial fixture and provenance checks for the cycle MPC."""
import hashlib
import json
from pathlib import Path
import unittest

from benchmark import (
    BOUNDED_CYCLE_FIXTURES,
    FOUR_RECORD_CYCLE_FIXTURES,
    bounded_cycle_oracle,
    four_record_cycle_oracle,
    parse_bounded_cycle_outputs,
)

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
        source = ROOT / "cc_bounded_cycle.mpc"
        self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), metadata["current_source_sha256"])

    def test_four_record_inventory_oracle_covers_tie_and_adversarial_endpoints(self):
        self.assertEqual(
            four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES["parallel-tie"]),
            {"feasible": True, "weighted": 2, "total": 1, "cash": 1, "net_positions": [1, -1, 0]},
        )
        all_accepted = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES["all-accepted"])
        self.assertTrue(all_accepted["feasible"])
        self.assertEqual(all_accepted["net_positions"], [3, -2, -1])
        self.assertEqual((all_accepted["weighted"], all_accepted["total"], all_accepted["cash"]), (19, 10, 3))
        self.assertEqual(
            four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES["accepted-empty"]),
            {"feasible": True, "weighted": 0, "total": 0, "cash": 0, "net_positions": [0, 0, 0]},
        )
        for name in ("mismatched-opening", "inconsistent-acceptance", "infeasible-floors", "invalid-range"):
            with self.subTest(name=name):
                result = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES[name])
                self.assertFalse(result["feasible"])
                self.assertEqual(result["net_positions"], [0, 0, 0])

    def test_four_record_fixture_owner_input_layouts_are_well_formed(self):
        for name, values in FOUR_RECORD_CYCLE_FIXTURES.items():
            with self.subTest(name=name):
                self.assertEqual([len(party) for party in values], [10, 10, 8])
                four_record_cycle_oracle(values)

    def test_four_record_result_pins_original_source_and_all_oracle_outputs(self):
        metadata = json.loads((ROOT / "RESULTS-2026-12-21-four-record-cycle.json").read_text(encoding="utf-8"))
        for field, path in (("program_sha256", ROOT / "cc_four_record_cycle.mpc"),):
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), metadata[field], field)
        # This is a historical run: its recorded harness hash identifies the
        # exact pre-extension benchmark source and must not be rewritten to the
        # current harness merely because another experiment was added.
        self.assertEqual(
            metadata["harness_sha256"],
            "778295ebb52c0dfbd24487d9043cb987b7ae31406651195d52a29ad2fc1f0c03",
        )
        self.assertEqual(metadata["test_sha256"], "5d49b72fc4bd870205de9b03794e2a8deb0450c48db564cbf5b1ed18810433bf")
        self.assertEqual(set(metadata["runs"]), set(FOUR_RECORD_CYCLE_FIXTURES))
        for name, evidence in metadata["runs"].items():
            with self.subTest(name=name):
                oracle = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES[name])
                self.assertTrue(evidence["matched_oracle"])
                self.assertEqual(evidence["observed_owner_outputs"]["owner_scoped_net_positions"], oracle["net_positions"])
                self.assertEqual(evidence["oracle_objective"], {
                    "weighted_discharge": str(oracle["weighted"]),
                    "total_discharge": str(oracle["total"]),
                    "cash_movement": str(oracle["cash"]),
                })


if __name__ == "__main__":
    unittest.main()
