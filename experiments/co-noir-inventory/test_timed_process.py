#!/usr/bin/env python3
"""Tests for the bounded prover process timer and resource report."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('timed_process.py')


class TimedProcessTest(unittest.TestCase):
    def test_success_records_elapsed_time_and_peak_rss(self):
        with tempfile.TemporaryDirectory() as temporary:
            stats = Path(temporary) / 'stats'
            result = subprocess.run([sys.executable, str(SCRIPT), '--timeout-seconds', '5',
                                     '--stats-file', str(stats), '--', sys.executable, '-c', 'pass'],
                                    check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertRegex(stats.read_text(encoding='ascii'), r'^\d+\.\d{2} \d+\n$')
            self.assertEqual(stats.stat().st_mode & 0o777, 0o600)

    def test_timeout_returns_124_and_still_records_resource_stats(self):
        with tempfile.TemporaryDirectory() as temporary:
            stats = Path(temporary) / 'stats'
            result = subprocess.run([sys.executable, str(SCRIPT), '--timeout-seconds', '1',
                                     '--stats-file', str(stats), '--', sys.executable, '-c',
                                     'import time; time.sleep(10)'],
                                    check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 124, result.stderr)
            self.assertRegex(stats.read_text(encoding='ascii'), r'^\d+\.\d{2} \d+\n$')

    def test_existing_stats_path_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as temporary:
            stats = Path(temporary) / 'stats'
            stats.write_text('preserve\n', encoding='ascii')
            result = subprocess.run([sys.executable, str(SCRIPT), '--timeout-seconds', '1',
                                     '--stats-file', str(stats), '--', sys.executable, '-c', 'pass'],
                                    check=False, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(stats.read_text(encoding='ascii'), 'preserve\n')


if __name__ == '__main__':
    unittest.main()
