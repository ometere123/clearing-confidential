#!/usr/bin/env python3
"""Check the preserved hosted proof fixture contains public artifacts only."""
import hashlib
import json
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parent / "fixtures-merge-v2"


class PublicFixtureTest(unittest.TestCase):
    def test_artifact_allowlist_and_hashes(self):
        expected_names = {
            "diagnostics.tsv", "expected-public-input", "proof", "public-input",
            "result.json", "sanitized-run.json", "verification-key",
        }
        self.assertEqual({path.name for path in FIXTURE.iterdir()}, expected_names)
        result = json.loads((FIXTURE / "result.json").read_text(encoding="utf-8"))
        artifact = result["public_artifacts"]
        for file_name, byte_count, digest in (
            ("proof", "proof_bytes", "proof_sha256"),
            ("public-input", "public_input_bytes", "public_input_sha256"),
            ("verification-key", "verification_key_bytes", "verification_key_sha256"),
        ):
            data = (FIXTURE / file_name).read_bytes()
            self.assertEqual(len(data), artifact[byte_count], file_name)
            self.assertEqual(hashlib.sha256(data).hexdigest(), artifact[digest], file_name)
        self.assertEqual((FIXTURE / "public-input").read_bytes(), (FIXTURE / "expected-public-input").read_bytes())
        run = json.loads((FIXTURE / "sanitized-run.json").read_text(encoding="utf-8"))
        self.assertEqual(run["experiment_step_outcome"], "success")
        self.assertTrue(run["merge_inputs"])
        self.assertFalse(run["input_or_share_data_included"])
        self.assertFalse(run["private_process_logs_included"])


if __name__ == "__main__":
    unittest.main()
