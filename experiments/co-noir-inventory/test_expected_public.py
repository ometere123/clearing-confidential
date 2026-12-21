import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('expected_public.py')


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


if __name__ == '__main__':
    unittest.main()
