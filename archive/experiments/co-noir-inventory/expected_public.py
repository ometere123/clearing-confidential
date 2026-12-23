#!/usr/bin/env python3
"""Encode only the fixed research circuit's public fields from synthetic TOML."""
import os
from pathlib import Path
import re
import sys
import tomllib

if len(sys.argv) not in (3, 4):
    raise SystemExit('Expected synthetic input path, new public-output path, and optional research relation')
relation = sys.argv[3] if len(sys.argv) == 4 else 'legacy-root-bytes'
with Path(sys.argv[1]).open('rb') as source:
    values = tomllib.load(source)

fields = []
if relation in ('partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1',
                'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'):
    for name in ('expected_policy_root', 'expected_inventory_root', 'expected_accepted_root', 'expected_opening_root'):
        for limb in ('hi', 'lo'):
            value = values.get(f'{name}_{limb}')
            if not isinstance(value, str) or re.fullmatch(r'0x[0-9a-f]{64}', value) is None or int(value, 16) >= 2**128:
                raise SystemExit('Malformed or over-width packed public root limb')
            fields.append((str(int(value, 16)), 2**128 - 1))
else:
    for name in ('expected_policy_root', 'expected_inventory_root', 'expected_accepted_root'):
        root = values.get(name)
        if not isinstance(root, list) or len(root) != 32:
            raise SystemExit('Malformed public root')
        fields.extend((value, 255) for value in root)
fields.extend((values.get(name), 65535) for name in ('transfer_high', 'transfer_low'))
encoded = bytearray()
for value, maximum in fields:
    if not isinstance(value, str) or re.fullmatch(r'0|[1-9][0-9]*', value) is None:
        raise SystemExit('Malformed public field')
    number = int(value)
    if number > maximum:
        raise SystemExit('Public field out of range')
    encoded.extend(number.to_bytes(32, 'big'))
fd = os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, 'wb') as target:
    target.write(encoded)
