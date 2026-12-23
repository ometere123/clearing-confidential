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


def fixed_rootpacked_dual_cycle():
    values = {f'expected_{name}_root_{limb}': f'0x{(index + 1):064x}'
              for index, (name, limb) in enumerate((name, limb) for name in ('policy', 'inventory', 'accepted', 'opening') for limb in ('hi', 'lo'))}
    values.update({
        'transfer_high': '2', 'transfer_low': '1', 'record_count': '4',
        'accepted': [True, False, False, True],
        'record_ids': [[str(i)] * 32 for i in range(4)],
        'ciphertext_hashes': [[str(i + 4)] * 32 for i in range(4)],
        'opening_attestation_digests': [[str(i + 8)] * 32 for i in range(4)],
        'opaque_commitments': [[str(i + 12)] * 32 for i in range(4)],
        'amount': ['1', '0', '0', '1'], 'balance': ['10', '10', '10'],
        'spend_cap': ['1', '10', '10'], 'reserve': ['0', '0', '0'],
        'min_receipt': ['0', '0', '0'], 'salts': [[str(i + 16)] * 32 for i in range(7)],
        'discharge': ['1', '0', '0', '1'], 'potential': ['0', '0', '0', '0'],
    })
    return values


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

    def test_rootpacked_dual_splits_public_statement_policies_and_private_witness(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_rootpacked_dual_cycle()
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output),
                                     'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            groups = {path.stem: tomllib.loads(path.read_text(encoding='utf-8')) for path in output.glob('*.toml')}
            self.assertEqual(set(groups['public-and-amounts']), {f'expected_{name}_root_{limb}' for name in ('policy', 'inventory', 'accepted', 'opening') for limb in ('hi', 'lo')} | {'transfer_high', 'transfer_low'})
            self.assertEqual(set(groups['policies']), {'balance', 'spend_cap', 'reserve', 'min_receipt'})
            self.assertEqual(set(groups['openings-and-selection']), {'record_count', 'accepted', 'record_ids', 'ciphertext_hashes',
                                                                      'opening_attestation_digests', 'opaque_commitments', 'amount',
                                                                      'salts', 'discharge', 'potential'})
            self.assertEqual({key for group in groups.values() for key in group}, set(values))

    def test_rootpacked_dual_rejects_overwide_root_limb_before_writing(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_rootpacked_dual_cycle()
            values['expected_policy_root_hi'] = '0x' + 'f' * 64
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output),
                                     'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(output.iterdir()), [])

    def test_rootpacked_tie_baseline_has_same_public_statement_without_dual_potential(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, output = root / 'input.toml', root / 'groups'
            output.mkdir()
            values = fixed_rootpacked_dual_cycle()
            del values['potential']
            write_toml(source, values)
            result = subprocess.run(['python3', str(PARTITIONER), str(source), str(output),
                                     'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1'],
                                    cwd=ROOT, check=False, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            groups = {path.stem: tomllib.loads(path.read_text(encoding='utf-8')) for path in output.glob('*.toml')}
            self.assertEqual(set(groups['public-and-amounts']), {f'expected_{name}_root_{limb}' for name in ('policy', 'inventory', 'accepted', 'opening') for limb in ('hi', 'lo')} | {'transfer_high', 'transfer_low'})
            original = tomllib.loads((root / 'input.toml').read_text(encoding='utf-8'))
            self.assertEqual(groups['policies'], {key: original[key] for key in
                                                 ('balance', 'spend_cap', 'reserve', 'min_receipt')})
            self.assertNotIn('potential', groups['openings-and-selection'])
            self.assertEqual({key for group in groups.values() for key in group}, set(values))


if __name__ == '__main__':
    unittest.main()
