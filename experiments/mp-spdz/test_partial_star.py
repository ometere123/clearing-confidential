#!/usr/bin/env python3
"""Small independent fixture checks for the MP-SPDZ partial-star harness."""
import unittest

from benchmark import PARTIAL_STAR_FIXTURES, partial_star_oracle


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
        for name in ("mismatched-high-invoice", "unaccepted-low-invoice"):
            with self.subTest(name=name):
                outputs = partial_star_oracle(PARTIAL_STAR_FIXTURES[name])
                self.assertFalse(outputs["feasible"])
                self.assertEqual(outputs["discharge_high"], 0)
                self.assertEqual(outputs["discharge_low"], 0)
                self.assertEqual(outputs["net_positions"], [0, 0, 0])

    def test_fixture_shape_and_domain_are_checked(self):
        with self.assertRaises(ValueError):
            partial_star_oracle([[170, 180]])
        outside = [party[:] for party in PARTIAL_STAR_FIXTURES["valid"]]
        outside[0][0] = 200
        self.assertFalse(partial_star_oracle(outside)["feasible"])


if __name__ == "__main__":
    unittest.main()
