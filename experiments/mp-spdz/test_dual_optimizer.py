#!/usr/bin/env python3
"""Reproducibility and oracle checks for the bounded dual-optimizer result."""
import hashlib
import json
from pathlib import Path
import unittest

from benchmark import FOUR_RECORD_CYCLE_FIXTURES, four_record_cycle_oracle

ROOT = Path(__file__).resolve().parent


class DualOptimizerResultTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result = json.loads((ROOT / "RESULTS-2026-12-22-dual-optimizer.json").read_text(encoding="utf-8"))

    def test_program_and_harness_hashes_match_recorded_artifacts(self):
        for field, path in (
            ("program_sha256", ROOT / "cc_four_record_dual_optimizer.mpc"),
            ("harness_sha256", ROOT / "benchmark.py"),
        ):
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), self.result[field], field)

    def test_integrated_results_match_independent_canonical_oracle(self):
        runs = self.result["integrated_runs"]
        for name, fixture_name in (("all-accepted", "all-accepted"), ("parallel-tie", "parallel-tie")):
            expected = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES[fixture_name])
            measurements = runs[name] if isinstance(runs[name], list) else [runs[name]]
            for measurement in measurements:
                self.assertTrue(measurement["feasible"])
                self.assertEqual(measurement["owner_scoped_net_positions"], expected["net_positions"])
        infeasible = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES["infeasible-floors"])
        self.assertFalse(infeasible["feasible"])
        self.assertEqual(runs["infeasible-floors"]["feasible"], False)
        self.assertEqual(runs["infeasible-floors"]["owner_scoped_net_positions"], [0, 0, 0])
        malformed = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES["mismatched-opening"])
        self.assertFalse(malformed["feasible"])
        self.assertEqual(runs["mismatched-opening"]["feasible"], False)
        self.assertEqual(runs["mismatched-opening"]["owner_scoped_net_positions"], [0, 0, 0])

    def test_comparison_is_small_same_host_evidence_not_an_architecture_claim(self):
        comparison = self.result["comparison"]
        self.assertLess(comparison["integrated_median_seconds"], comparison["baseline_median_seconds"])
        self.assertIn("cannot isolate the certificate's cost", comparison["interpretation"])
        self.assertEqual(self.result["toolchain"]["administrative_domains"], 1)
        self.assertIn("no_public_zk_proof", self.result["status"])


if __name__ == "__main__":
    unittest.main()
