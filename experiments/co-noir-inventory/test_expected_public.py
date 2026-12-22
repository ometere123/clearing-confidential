import os
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest

SCRIPT = Path(__file__).with_name('expected_public.py')
CONFIG_SCRIPT = Path(__file__).with_name('make_configs.py')
PARTITION_SCRIPT = Path(__file__).with_name('partition_synthetic.py')


class PublicEncodingTests(unittest.TestCase):
    def test_exact_order_and_bounded_values(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('CC_TEST_TMP', os.getcwd())) as directory:
            root = Path(directory)
            source, output = root / 'synthetic.toml', root / 'public.bin'
            roots = [', '.join(f'"{n}"' for n in range(start, start + 32)) for start in (0, 32, 64)]
            source.write_text(f'expected_policy_root = [{roots[0]}]\nexpected_inventory_root = [{roots[1]}]\n'
                              f'expected_accepted_root = [{roots[2]}]\ntransfer_high = "123"\ntransfer_low = "0"\n')
            result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(output)], capture_output=True)
            self.assertEqual(result.returncode, 0)
            encoded = output.read_bytes()
            self.assertEqual(len(encoded), 98 * 32)
            self.assertEqual([int.from_bytes(encoded[i:i+32], 'big') for i in range(0, len(encoded), 32)], list(range(96)) + [123, 0])
            self.assertNotEqual(subprocess.run([sys.executable, str(SCRIPT), str(source), str(output)], capture_output=True).returncode, 0)
            output.unlink()
            source.write_text(source.read_text().replace('transfer_high = "123"', 'transfer_high = "65536"'))
            self.assertNotEqual(subprocess.run([sys.executable, str(SCRIPT), str(source), str(output)], capture_output=True).returncode, 0)
            self.assertFalse(output.exists())

    def test_private_record_openings_are_not_added_to_public_statement_bytes(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('CC_TEST_TMP', os.getcwd())) as directory:
            root = Path(directory)
            source, output = root / 'synthetic.toml', root / 'public.bin'
            roots = [[str(value)] * 32 for value in (7, 11, 13)]
            source.write_text(
                f'expected_policy_root = {roots[0]}\nexpected_inventory_root = {roots[1]}\n'
                f'expected_accepted_root = {roots[2]}\ntransfer_high = "2"\ntransfer_low = "1"\n'
                'record_count = "4"\namount = ["4", "3", "2", "1"]\n'
                'record_ids = [[' + ', '.join('"21"' for _ in range(32)) + ']]\n'
                'ciphertext_hashes = [[' + ', '.join('"22"' for _ in range(32)) + ']]\n'
                'discharge = ["4", "3", "2", "1"]\n',
                encoding='utf-8',
            )
            result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(output)], capture_output=True)
            self.assertEqual(result.returncode, 0)
            encoded = output.read_bytes()
            self.assertEqual(len(encoded), 98 * 32)
            self.assertEqual([int.from_bytes(encoded[i:i + 32], 'big') for i in range(0, len(encoded), 32)],
                             [7] * 32 + [11] * 32 + [13] * 32 + [2, 1])

    def test_rootpacked_dual_statement_has_exactly_eight_root_limbs_and_two_transfers(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('CC_TEST_TMP', os.getcwd())) as directory:
            root = Path(directory)
            source, output = root / 'synthetic.toml', root / 'public.bin'
            names = [f'expected_{name}_root_{limb}' for name in ('policy', 'inventory', 'accepted', 'opening') for limb in ('hi', 'lo')]
            values = [1, 2, 0x10, 0x20, 0x100, 0x200, 0x1000, 0x2000]
            source.write_text(''.join(f'{name} = "0x{value:064x}"\n' for name, value in zip(names, values)) +
                              'transfer_high = "2"\ntransfer_low = "1"\n', encoding='utf-8')
            for relation in ('partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1',
                             'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'):
                result = subprocess.run([sys.executable, str(SCRIPT), str(source), str(output), relation], capture_output=True)
                self.assertEqual(result.returncode, 0, result.stderr.decode())
                encoded = output.read_bytes()
                self.assertEqual(len(encoded), 10 * 32)
                self.assertEqual([int.from_bytes(encoded[i:i + 32], 'big') for i in range(0, len(encoded), 32)], values + [2, 1])
                output.unlink()
            source.write_text(source.read_text().replace(f'0x{values[0]:064x}', '0x' + '1' * 64))
            self.assertNotEqual(subprocess.run([sys.executable, str(SCRIPT), str(source), str(output),
                                                'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'],
                                               capture_output=True).returncode, 0)
            self.assertFalse(output.exists())

    def test_current_tls_config_schema_and_no_overwrite(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('CC_TEST_TMP', os.getcwd())) as directory:
            root = Path(directory)
            data, configs = root / 'test-data', root / 'configs'
            data.mkdir()
            configs.mkdir()
            for index in range(3):
                (data / f'key{index}.der').write_bytes(b'public-test-fixture')
                (data / f'cert{index}.der').write_bytes(b'public-test-fixture')
            args = [sys.executable, str(CONFIG_SCRIPT), str(data), str(configs)]
            self.assertEqual(subprocess.run(args, capture_output=True).returncode, 0)
            for index in range(3):
                with (configs / f'party{index}.toml').open('rb') as source:
                    network = tomllib.load(source)['network']
                self.assertEqual(network['my_id'], index)
                self.assertEqual(network['bind_addr'], f'127.0.0.1:{21210 + index}')
                self.assertEqual(network['max_frame_length'], 469_762_056)
                self.assertEqual(network['tls']['key'], str(data / f'key{index}.der'))
                self.assertEqual(network['tls']['certs'], [str(data / f'cert{peer}.der') for peer in range(3)])
                self.assertEqual(network['parties'], [{'id': peer, 'dns_name': f'127.0.0.1:{21210 + peer}'} for peer in range(3)])
                self.assertNotIn('key_path', network)
            self.assertNotEqual(subprocess.run(args, capture_output=True).returncode, 0)

    def test_synthetic_input_groups_cover_each_field_once(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('CC_TEST_TMP', os.getcwd())) as directory:
            root = Path(directory)
            source, output = root / 'synthetic.toml', root / 'groups'
            output.mkdir()
            root_value = '[' + ', '.join('"1"' for _ in range(32)) + ']'
            salt_value = '[' + ', '.join(root_value for _ in range(5)) + ']'
            source.write_text(f'expected_policy_root = {root_value}\nexpected_inventory_root = {root_value}\n'
                              f'expected_accepted_root = {root_value}\ntransfer_high = "0"\ntransfer_low = "0"\n'
                              f'amount = ["101", "102"]\nbalance = ["103", "104", "105"]\nspend_cap = ["106", "107", "108"]\n'
                              f'salts = {salt_value}\nselected_high = true\nselected_low = false\n')
            args = [sys.executable, str(PARTITION_SCRIPT), str(source), str(output)]
            self.assertEqual(subprocess.run(args, capture_output=True).returncode, 0)
            with source.open('rb') as handle:
                original = tomllib.load(handle)
            combined = {}
            for name in ('public-and-amounts', 'policies', 'openings-and-selection'):
                path = output / f'{name}.toml'
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                with path.open('rb') as handle:
                    group = tomllib.load(handle)
                self.assertTrue(set(combined).isdisjoint(group))
                combined.update(group)
            self.assertEqual(combined, original)
            self.assertNotEqual(subprocess.run(args, capture_output=True).returncode, 0)
            for path in output.iterdir():
                path.unlink()
            source.write_text(source.read_text().replace('"101"', '"99"'))
            self.assertNotEqual(subprocess.run(args, capture_output=True).returncode, 0)
            self.assertFalse(any(output.iterdir()))


if __name__ == '__main__':
    unittest.main()
