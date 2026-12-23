#!/usr/bin/env python3
"""Verify that a safe preflight failure is retained without raw diagnostics."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from summarize_run import summarize

ROOT = Path(__file__).resolve().parents[2]


class RunnerPreflightDiagnosticsTest(unittest.TestCase):
    def test_missing_binary_is_reported_as_allowlisted_preflight_state(self):
        with tempfile.TemporaryDirectory(prefix='cc-co-noir-preflight-') as temporary:
            work = Path(temporary)
            work.chmod(0o700)
            synthetic = work / 'synthetic-input.toml'
            synthetic.write_text('synthetic = true\n', encoding='utf-8')
            synthetic.chmod(0o600)
            env = {
                'PATH': os.environ['PATH'],
                'CC_CO_NOIR_BIN': str(work / 'missing-co-noir'),
                'CC_CO_NOIR_UPSTREAM': str(work / 'missing-upstream'),
                'CC_CIRCUIT': str(work / 'missing-circuit.json'),
                'CC_SYNTHETIC_INPUT': str(synthetic),
                'CC_MPC_WORK': str(work),
            }
            process = subprocess.run(
                ['bash', str(ROOT / 'experiments/co-noir-inventory/run.sh')],
                cwd=ROOT,
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
            self.assertEqual(process.returncode, 1)
            result = summarize(work / 'public', 'failure', True)
            self.assertTrue(result['diagnostics_file_present'])
            self.assertEqual((work / 'public' / 'performance.tsv').read_text(encoding='ascii'),
                             'phase\tparty\telapsed_seconds\tmax_rss_kib\n')
            self.assertEqual((work / 'public' / 'communication.tsv').read_text(encoding='ascii'),
                             'phase\tinterface\treceive_bytes\ttransmit_bytes\n')
            self.assertEqual((work / 'public' / 'communication.tsv').read_text(encoding='ascii'),
                             'phase\tinterface\treceive_bytes\ttransmit_bytes\n')
            self.assertEqual(result['failure_categories'], [{
                'phase': 'preflight',
                'party': 'runner',
                'exit_code': 1,
                'category': 'unclassified',
            }])
            self.assertNotIn('synthetic', json.dumps(result))

    def test_invalid_memory_limit_is_reported_without_missing_telemetry(self):
        with tempfile.TemporaryDirectory(prefix='cc-co-noir-preflight-limit-') as temporary:
            work = Path(temporary)
            work.chmod(0o700)
            synthetic = work / 'synthetic-input.toml'
            synthetic.write_text('synthetic = true\n', encoding='utf-8')
            synthetic.chmod(0o600)
            env = {
                'PATH': os.environ['PATH'],
                'CC_CO_NOIR_BIN': str(work / 'missing-co-noir'),
                'CC_CO_NOIR_UPSTREAM': str(work / 'missing-upstream'),
                'CC_CIRCUIT': str(work / 'missing-circuit.json'),
                'CC_SYNTHETIC_INPUT': str(synthetic),
                'CC_MPC_WORK': str(work),
                'CC_CO_NOIR_VIRTUAL_MEMORY_KIB': '1',
            }
            process = subprocess.run(
                ['bash', str(ROOT / 'experiments/co-noir-inventory/run.sh')],
                cwd=ROOT,
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
            self.assertEqual(process.returncode, 1)
            result = summarize(work / 'public', 'failure', True)
            self.assertTrue(result['diagnostics_file_present'])
            self.assertEqual(result['failure_categories'], [{
                'phase': 'preflight',
                'party': 'runner',
                'exit_code': 1,
                'category': 'unclassified',
            }])

    def test_invalid_phase_timeout_is_reported_without_missing_telemetry(self):
        with tempfile.TemporaryDirectory(prefix='cc-co-noir-preflight-timeout-') as temporary:
            work = Path(temporary)
            work.chmod(0o700)
            synthetic = work / 'synthetic-input.toml'
            synthetic.write_text('synthetic = true\n', encoding='utf-8')
            synthetic.chmod(0o600)
            env = {
                'PATH': os.environ['PATH'],
                'CC_CO_NOIR_BIN': str(work / 'missing-co-noir'),
                'CC_CO_NOIR_UPSTREAM': str(work / 'missing-upstream'),
                'CC_CIRCUIT': str(work / 'missing-circuit.json'),
                'CC_SYNTHETIC_INPUT': str(synthetic),
                'CC_MPC_WORK': str(work),
                'CC_CO_NOIR_PHASE_TIMEOUT_SECONDS': '1801',
            }
            process = subprocess.run(
                ['bash', str(ROOT / 'experiments/co-noir-inventory/run.sh')],
                cwd=ROOT,
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
            self.assertEqual(process.returncode, 1)
            result = summarize(work / 'public', 'failure', True)
            self.assertTrue(result['diagnostics_file_present'])
            self.assertEqual(result['failure_categories'], [{
                'phase': 'preflight',
                'party': 'runner',
                'exit_code': 1,
                'category': 'unclassified',
            }])


if __name__ == '__main__':
    unittest.main()
