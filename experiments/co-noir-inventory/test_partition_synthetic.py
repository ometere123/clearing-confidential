#!/usr/bin/env python3
"""Check that only the two pinned circuit input shapes can be partitioned."""
import json
from pathlib import Path
import subprocess
import tempfile
import tomllib
import unittest

ROOT = Path(__file__).resolve().parents[2]
PARTITIONER = ROOT / 'experiments/co-noir-inventory/partition_synthetic.py'


def fixed_public():
    return {
        'expected_policy_root': ['0'] * 32,
        'expected_inventory_root': ['1'] * 32,
        'expected_accepted_root': ['2'] * 32,
        'transfer_high': '100',
        'transfer_low': '25',
        'amount': ['170', '180'],
        'balance': ['199', '150', '150'],
        'spend_cap': ['199', '199', '199'],
        'salts': [['0'] * 32 for _ in range(5)],
    }


def fixed_private_cycle():
    return {
        'expected_policy_root': ['3'] * 32,
        'expected_inventory_root': ['4'] * 32,
        'expected_accepted_root': ['5'] * 32,
        'transfer_high': '2',
        'transfer_low': '1',
        'record_count': '4',
        'amount': ['4', '3', '2', '1'],
        'balance': ['10', '19', '15'],
        'spend_cap': ['10', '19', '15'],
        'reserve': ['1', '0', '2'],
        'min_receipt': ['0', '1', '0'],
        'record_ids': [[str(i)] * 32 for i in range(4)],
        'ciphertext_hashes': [[str(i + 4)] * 32 for i in range(4)],
        'salts': [[str(i + 8)] * 32 for i in range(7)],
        'discharge': ['4', '3', '2', '1'],
    }


def write_toml(path: Path, values: dict) -> None:
    path.write_text(''.join(f'{key} = {json.dumps(value)}\n' for key, value in values.items()), encoding='utf-8')
    path.chmod(0o600)


class SyntheticPartitionTest(unittest.TestCase):
    def test_default_indivisible_relation_keeps_existing_abi_groups(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_public()
            values.update({'selected_high': True, 'selected_low': False})
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output)],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual({frozenset(tomllib.loads(path.read_text(encoding='utf-8')).keys())
                              for path in output.glob('*.toml')},
                             {frozenset({'expected_policy_root', 'expected_inventory_root', 'expected_accepted_root',
                                         'transfer_high', 'transfer_low', 'amount'}),
                              frozenset({'balance', 'spend_cap'}),
                              frozenset({'salts', 'selected_high', 'selected_low'})})

    def test_policy_star_v2_keeps_policy_and_openings_in_separate_groups(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_public()
            values.update({'reserve': ['2', '3', '4'], 'min_receipt': ['0', '5', '6'],
                           'discharge_high': '120', 'discharge_low': '25'})
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output), 'partial-star-policy-v2'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            policies = tomllib.loads((output / 'policies.toml').read_text(encoding='utf-8'))
            openings = tomllib.loads((output / 'openings-and-selection.toml').read_text(encoding='utf-8'))
            public = tomllib.loads((output / 'public-and-amounts.toml').read_text(encoding='utf-8'))
            self.assertEqual(set(policies), {'balance', 'spend_cap', 'reserve', 'min_receipt'})
            self.assertEqual(set(openings), {'salts', 'discharge_high', 'discharge_low'})
            self.assertEqual(set(public), {'expected_policy_root', 'expected_inventory_root', 'expected_accepted_root',
                                           'transfer_high', 'transfer_low', 'amount'})

    def test_v2_rejects_out_of_domain_policy_value(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_public()
            values.update({'reserve': ['10', '0', '0'], 'min_receipt': ['0', '0', '0'],
                           'discharge_high': '100', 'discharge_low': '25'})
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output), 'partial-star-policy-v2'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(output.iterdir()), [])

    def test_private_cycle_records_separates_public_policy_and_private_record_openings(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            write_toml(source, fixed_private_cycle())
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output),
                                     'partial-cycle-private-records-v1'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            public = tomllib.loads((output / 'public-and-amounts.toml').read_text(encoding='utf-8'))
            policies = tomllib.loads((output / 'policies.toml').read_text(encoding='utf-8'))
            openings = tomllib.loads((output / 'openings-and-selection.toml').read_text(encoding='utf-8'))
            self.assertEqual(set(public), {'expected_policy_root', 'expected_inventory_root', 'expected_accepted_root',
                                           'transfer_high', 'transfer_low', 'record_count', 'amount'})
            self.assertEqual(set(policies), {'balance', 'spend_cap', 'reserve', 'min_receipt'})
            self.assertEqual(set(openings), {'record_ids', 'ciphertext_hashes', 'salts', 'discharge'})

    def test_private_cycle_records_rejects_malformed_digest_before_writing_groups(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_private_cycle()
            values['ciphertext_hashes'][0] = ['256'] * 32
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output),
                                     'partial-cycle-private-records-v1'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(output.iterdir()), [])

    def test_private_cycle_records_rejects_inactive_nonzero_slot(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_private_cycle()
            values['record_count'] = '3'
            values['amount'][3] = '1'
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output),
                                     'partial-cycle-private-records-v1'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(output.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
