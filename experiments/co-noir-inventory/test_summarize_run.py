#!/usr/bin/env python3
"""Local tests for the allow-listed public diagnostic artifact."""
import json
from pathlib import Path
import tempfile
import unittest

from summarize_run import summarize


class SanitizedRunSummaryTest(unittest.TestCase):
    def test_only_allowlisted_phase_party_status_and_category_are_retained(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / 'diagnostics.tsv').write_text(
                'phase\tparty\texit_code\tcategory\n'
                'witness\t1\t1\tmemory_allocation\n'
                'prove\t2\t124\tunclassified\n'
                'preflight\trunner\t1\tunclassified\n'
                'witness\t1\t1\tprivate-secret-value\n'
                'unknown\t1\t1\tinput_parsing\n'
                'merge\tGSECRET\t1\tinput_parsing\n',
                encoding='utf-8',
            )
            result = summarize(root, 'failure', True)
            self.assertEqual(result['experiment_step_outcome'], 'failure')
            self.assertEqual(result['relation'], 'indivisible-star-v1')
            self.assertTrue(result['merge_inputs'])
            self.assertTrue(result['diagnostics_file_present'])
            self.assertEqual(result['failure_categories'], [
                {'phase': 'witness', 'party': '1', 'exit_code': 1, 'category': 'memory_allocation'},
                {'phase': 'prove', 'party': '2', 'exit_code': 124, 'category': 'unclassified'},
                {'phase': 'preflight', 'party': 'runner', 'exit_code': 1, 'category': 'unclassified'},
            ])
            encoded = json.dumps(result)
            self.assertNotIn('GSECRET', encoded)
            self.assertNotIn('private-secret-value', encoded)

    def test_missing_diagnostics_still_produces_a_safe_empty_result(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            result = summarize(root, 'success', False)
            self.assertEqual(result['failure_categories'], [])
            self.assertFalse(result['diagnostics_file_present'])
            self.assertFalse(result['merge_inputs'])
            self.assertEqual(set(result), {
                'schema_version', 'relation', 'experiment_step_outcome', 'merge_inputs', 'diagnostics_file_present',
                'failure_categories', 'private_process_logs_included', 'input_or_share_data_included',
            })

    def test_only_known_research_relation_names_are_retained(self):
        with tempfile.TemporaryDirectory() as temporary:
            result = summarize(Path(temporary), 'success', True, 'partial-star-policy-v2')
            self.assertEqual(result['relation'], 'partial-star-policy-v2')
            unsafe = summarize(Path(temporary) / 'other', 'success', True, 'private-witness-name')
            self.assertEqual(unsafe['relation'], 'unknown')


if __name__ == '__main__':
    unittest.main()
