#!/usr/bin/env python3
"""Check the preserved hosted proof fixture contains public artifacts only."""
import hashlib
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parent
FIXTURES = {
    "fixtures-merge-v2": "indivisible-star-v1",
    "fixtures-partial-star-policy-v2-merge-v1": "partial-star-policy-v2",
}


class PublicFixtureTest(unittest.TestCase):
    def test_artifact_allowlist_hashes_and_relation_summaries(self):
        expected_names = {
            "diagnostics.tsv", "expected-public-input", "proof", "public-input",
            "result.json", "sanitized-run.json", "verification-key",
        }
        for name, relation in FIXTURES.items():
            with self.subTest(fixture=name):
                fixture = ROOT / name
                self.assertEqual({path.name for path in fixture.iterdir()}, expected_names)
                result = json.loads((fixture / "result.json").read_text(encoding="utf-8"))
                self.assertEqual(result["relation"], relation)
                artifact = result["public_artifacts"]
                for file_name, byte_count, digest in (
                    ("proof", "proof_bytes", "proof_sha256"),
                    ("public-input", "public_input_bytes", "public_input_sha256"),
                    ("verification-key", "verification_key_bytes", "verification_key_sha256"),
                ):
                    data = (fixture / file_name).read_bytes()
                    self.assertEqual(len(data), artifact[byte_count], file_name)
                    self.assertEqual(hashlib.sha256(data).hexdigest(), artifact[digest], file_name)
                self.assertEqual((fixture / "public-input").read_bytes(), (fixture / "expected-public-input").read_bytes())
                self.assertEqual((fixture / "diagnostics.tsv").read_text(encoding="utf-8"), "phase\tparty\texit_code\tcategory\n")
                run = json.loads((fixture / "sanitized-run.json").read_text(encoding="utf-8"))
                self.assertEqual(run["experiment_step_outcome"], "success")
                # The earlier V1 fixture predates relation tagging in sanitized summaries.
                self.assertEqual(run.get("relation", relation), relation)
                self.assertTrue(run["merge_inputs"])
                self.assertFalse(run["input_or_share_data_included"])
                self.assertFalse(run["private_process_logs_included"])
                self.assertEqual(run["failure_categories"], [])


if __name__ == "__main__":
    unittest.main()
