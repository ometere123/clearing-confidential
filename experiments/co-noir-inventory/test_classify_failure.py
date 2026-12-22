#!/usr/bin/env python3
"""Tests for the non-sensitive process-log diagnostic classifier."""
import unittest

from classify_failure import classify_text


class FailureClassificationTest(unittest.TestCase):
    def test_classifies_common_private_runtime_failures_without_returning_text(self):
        cases = {
            'TLS handshake certificate alert for private peer': 'mpc_tls_authentication',
            'connection refused by 127.0.0.1:21211': 'mpc_connectivity',
            'connection reset by peer': 'mpc_peer_closed',
            'operation timed out': 'mpc_timeout',
            'received frame too large for configured limit': 'mpc_frame_protocol',
            'unable to allocate memory for witness': 'memory_allocation',
            'unsupported operation for the selected circuit': 'unsupported_operation',
            'thread prover panicked while processing a share': 'prover_panic',
            'no such file or directory': 'missing_file',
            'unexpected private record content 0123456789': 'unclassified',
        }
        for message, expected in cases.items():
            with self.subTest(expected=expected):
                category = classify_text(message)
                self.assertEqual(category, expected)
                self.assertNotIn(message, category)

    def test_transport_specific_categories_precede_generic_transport(self):
        self.assertEqual(classify_text('TLS peer connection reset'), 'mpc_tls_authentication')
        self.assertEqual(classify_text('peer closed the socket unexpectedly'), 'mpc_peer_closed')
        self.assertEqual(classify_text('MPC transport failed'), 'mpc_transport')


if __name__ == '__main__':
    unittest.main()
