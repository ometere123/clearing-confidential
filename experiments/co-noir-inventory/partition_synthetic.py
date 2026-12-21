#!/usr/bin/env python3
"""Partition the laboratory's synthetic top-level inputs; this is not private input collection."""
import json
import os
from pathlib import Path
import re
import sys
import tomllib

if len(sys.argv) not in (3, 4):
    raise SystemExit('Expected synthetic TOML, empty output directory, and optional research relation')
source, output = Path(sys.argv[1]), Path(sys.argv[2])
relation = sys.argv[3] if len(sys.argv) == 4 else 'indivisible-star-v1'
if not source.is_file() or source.is_symlink() or not output.is_dir() or any(output.iterdir()):
    raise SystemExit('Expected a synthetic input and empty output directory')
with source.open('rb') as handle:
    values = tomllib.load(handle)
if relation == 'indivisible-star-v1':
    groups = {
        'public-and-amounts': ('expected_policy_root', 'expected_inventory_root', 'expected_accepted_root', 'transfer_high', 'transfer_low', 'amount'),
        'policies': ('balance', 'spend_cap'),
        'openings-and-selection': ('salts', 'selected_high', 'selected_low'),
    }
elif relation == 'partial-star-policy-v2':
    groups = {
        'public-and-amounts': ('expected_policy_root', 'expected_inventory_root', 'expected_accepted_root', 'transfer_high', 'transfer_low', 'amount'),
        'policies': ('balance', 'spend_cap', 'reserve', 'min_receipt'),
        'openings-and-selection': ('salts', 'discharge_high', 'discharge_low'),
    }
else:
    raise SystemExit('Unsupported collaborative research relation')
if set(values) != {name for fields in groups.values() for name in fields}:
    raise SystemExit('Unexpected synthetic input schema')
def bounded(value, minimum, maximum):
    return isinstance(value, str) and re.fullmatch(r'0|[1-9][0-9]*', value) is not None and minimum <= int(value) <= maximum

def array_of(value, length, minimum, maximum):
    return isinstance(value, list) and len(value) == length and all(bounded(item, minimum, maximum) for item in value)

if not all(array_of(values[name], 32, 0, 255) for name in ('expected_policy_root', 'expected_inventory_root', 'expected_accepted_root')):
    raise SystemExit('Malformed synthetic public roots')
if not all(bounded(values[name], 0, 65535) for name in ('transfer_high', 'transfer_low')):
    raise SystemExit('Malformed synthetic transfers')
if not array_of(values['amount'], 2, 100, 199) or not all(array_of(values[name], 3, 100, 199) for name in ('balance', 'spend_cap')):
    raise SystemExit('Synthetic financial fields are outside the fixed circuit domain')
if not isinstance(values['salts'], list) or len(values['salts']) != 5 or not all(array_of(salt, 32, 0, 255) for salt in values['salts']):
    raise SystemExit('Malformed synthetic salts')
if relation == 'indivisible-star-v1':
    if not all(isinstance(values[name], bool) for name in ('selected_high', 'selected_low')):
        raise SystemExit('Malformed synthetic selection')
else:
    if not all(array_of(values[name], 3, 0, 9) for name in ('reserve', 'min_receipt')):
        raise SystemExit('Synthetic reserve or receipt-floor value is outside the policy relation domain')
    if not all(bounded(values[name], 0, 199) for name in ('discharge_high', 'discharge_low')):
        raise SystemExit('Synthetic partial discharge is outside the policy relation domain')
for group, fields in groups.items():
    # The laboratory generator emits strings, booleans and arrays only. Reject
    # other TOML values instead of serializing arbitrary caller-supplied data.
    def allowed(value):
        return isinstance(value, (str, bool)) or (isinstance(value, list) and all(allowed(item) for item in value))
    if not all(allowed(values[name]) for name in fields):
        raise SystemExit('Unexpected synthetic value type')
    text = ''.join(f'{name} = {json.dumps(values[name])}\n' for name in fields)
    fd = os.open(output / f'{group}.toml', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as target:
        target.write(text)
