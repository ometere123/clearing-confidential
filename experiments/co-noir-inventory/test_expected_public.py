import os
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest

SCRIPT = Path(__file__).with_name('expected_public.py')
CONFIG_SCRIPT = Path(__file__).with_name('make_configs.py')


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


if __name__ == '__main__':
    unittest.main()
