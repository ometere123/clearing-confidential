#!/usr/bin/env python3
"""Deterministic oracle checks for the bounded collaborative dual experiment."""
import unittest

from benchmark import (
    CASH_SCALE,
    DUAL_CERTIFICATE_FIXTURES,
    MAX_CASH_MOVEMENT,
    MAX_TIE_SCORE,
    MAX_TOTAL_DISCHARGE,
    TOTAL_SCALE,
    WEIGHT_SCALE,
    dual_certificate_oracle,
    dual_certificate_player_inputs,
)


class DualCertificateOracleTests(unittest.TestCase):
    def test_scalarization_scales_strictly_preserve_objective_order(self):
        self.assertEqual(MAX_TIE_SCORE, 4 * sum(5 ** i for i in range(4)))
        self.assertGreater(CASH_SCALE, MAX_TIE_SCORE)
        self.assertGreater(TOTAL_SCALE, MAX_CASH_MOVEMENT * CASH_SCALE + MAX_TIE_SCORE)
        self.assertGreater(
            WEIGHT_SCALE,
            MAX_TOTAL_DISCHARGE * TOTAL_SCALE + MAX_CASH_MOVEMENT * CASH_SCALE + MAX_TIE_SCORE,
        )

    def test_valid_and_positive_net_receipt_floors(self):
        for name in ("valid", "valid-positive-floors"):
            with self.subTest(name=name):
                self.assertEqual(
                    dual_certificate_oracle(DUAL_CERTIFICATE_FIXTURES[name]),
                    {"feasible": True, "net_positions": [3, -2, -1]},
                )

    def test_invalid_primal_dual_opening_and_floor_are_rejected(self):
        for name in ("invalid-dual", "invalid-primal", "invalid-net-floor", "invalid-opening",
                     "invalid-canonical-record-id-tie"):
            with self.subTest(name=name):
                self.assertEqual(
                    dual_certificate_oracle(DUAL_CERTIFICATE_FIXTURES[name]),
                    {"feasible": False, "net_positions": [0, 0, 0]},
                )

    def test_objective_certificate_binds_bounded_canonical_id_tie_break(self):
        canonical = DUAL_CERTIFICATE_FIXTURES["canonical-record-id-tie"]
        self.assertEqual(canonical["discharge"], [0, 0, 0, 1])
        self.assertEqual(
            dual_certificate_oracle(canonical),
            {"feasible": True, "net_positions": [1, -1, 0]},
        )

    def test_each_private_field_is_partitioned_to_its_owner(self):
        values = dual_certificate_player_inputs(DUAL_CERTIFICATE_FIXTURES["valid"])
        self.assertEqual([len(party) for party in values], [15, 14, 11])


if __name__ == "__main__":
    unittest.main()
