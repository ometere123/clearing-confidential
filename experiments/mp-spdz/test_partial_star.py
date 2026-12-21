#!/usr/bin/env python3
"""Small independent fixture checks for the MP-SPDZ partial-star harness."""
import hashlib
import json
from pathlib import Path
import unittest

from benchmark import PARTIAL_STAR_FIXTURES, partial_star_oracle

ROOT = Path(__file__).resolve().parent


class PartialStarFixtureTest(unittest.TestCase):
    def test_valid_fixture_has_exact_canonical_outputs(self):
        self.assertEqual(
            partial_star_oracle(PARTIAL_STAR_FIXTURES["valid"]),
            {
                "feasible": True, "discharge_high": 170, "discharge_low": 29,
                "weighted": 369, "total": 199, "cash": 199,
                "net_positions": [199, -170, -29],
            },
        )

    def test_mismatched_openings_and_unaccepted_obligation_are_rejected(self):
        for name in (
            "mismatched-high-invoice", "unaccepted-low-invoice", "invalid-accept-bit",
            "out-of-range-invoice", "out-of-range-policy", "unsupported-reserve", "unsupported-receipt-floor",
        ):
            with self.subTest(name=name):
                outputs = partial_star_oracle(PARTIAL_STAR_FIXTURES[name])
                self.assertFalse(outputs["feasible"])
                self.assertEqual(outputs["discharge_high"], 0)
                self.assertEqual(outputs["discharge_low"], 0)
                self.assertEqual(outputs["net_positions"], [0, 0, 0])

    def test_spend_cap_and_amount_boundaries_match_exact_integer_oracle(self):
        expected = {
            "spend-cap-limits": (150, 0, 300, 150),
            "boundary-min": (100, 0, 200, 100),
            "boundary-max": (199, 0, 398, 199),
        }
        for name, (high, low, weighted, total) in expected.items():
            with self.subTest(name=name):
                output = partial_star_oracle(PARTIAL_STAR_FIXTURES[name])
                self.assertTrue(output["feasible"])
                self.assertEqual((output["discharge_high"], output["discharge_low"], output["weighted"], output["total"]),
                                 (high, low, weighted, total))

    def test_fixture_shape_and_domain_are_checked(self):
        with self.assertRaises(ValueError):
            partial_star_oracle([[170, 180]])
        outside = [party[:] for party in PARTIAL_STAR_FIXTURES["valid"]]
        outside[0][0] = 200
        self.assertFalse(partial_star_oracle(outside)["feasible"])

    def test_recorded_source_hashes_match_current_experiment(self):
        metadata = json.loads((ROOT / "RESULTS-2026-12-21-partial-star.json").read_text(encoding="utf-8"))
        for field, path in (
            ("source_sha256", ROOT / "cc_partial_star.mpc"),
            ("benchmark_sha256", ROOT / "benchmark.py"),
        ):
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
            self.assertEqual(metadata[field], actual, field)


if __name__ == "__main__":
    unittest.main()
