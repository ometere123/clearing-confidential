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
elif relation == 'partial-cycle-private-records-v1':
    groups = {
        'public-and-amounts': ('expected_policy_root', 'expected_inventory_root', 'expected_accepted_root',
                               'transfer_high', 'transfer_low', 'record_count', 'amount'),
        'policies': ('balance', 'spend_cap', 'reserve', 'min_receipt'),
        'openings-and-selection': ('record_ids', 'ciphertext_hashes', 'salts', 'discharge'),
    }
elif relation in ('partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1',
                  'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'):
    roots = tuple(f'expected_{root}_root_{limb}' for root in ('policy', 'inventory', 'accepted', 'opening') for limb in ('hi', 'lo'))
    groups = {
        'public-and-amounts': (*roots, 'transfer_high', 'transfer_low'),
        'policies': ('balance', 'spend_cap', 'reserve', 'min_receipt'),
        'openings-and-selection': ('record_count', 'accepted', 'record_ids', 'ciphertext_hashes',
                                   'opening_attestation_digests', 'opaque_commitments', 'amount', 'salts',
                                   'discharge', *(('potential',) if relation.endswith('-dual-v1') else ())),
    }
else:
    raise SystemExit('Unsupported collaborative research relation')
if set(values) != {name for fields in groups.values() for name in fields}:
    raise SystemExit('Unexpected synthetic input schema')
def bounded(value, minimum, maximum):
    return isinstance(value, str) and re.fullmatch(r'0|[1-9][0-9]*', value) is not None and minimum <= int(value) <= maximum

def array_of(value, length, minimum, maximum):
    return isinstance(value, list) and len(value) == length and all(bounded(item, minimum, maximum) for item in value)

rootpacked_relation = relation in ('partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1',
                                   'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1')
if not rootpacked_relation and not all(
        array_of(values[name], 32, 0, 255) for name in ('expected_policy_root', 'expected_inventory_root', 'expected_accepted_root')):
    raise SystemExit('Malformed synthetic public roots')
if not all(bounded(values[name], 0, 65535) for name in ('transfer_high', 'transfer_low')):
    raise SystemExit('Malformed synthetic transfers')
if relation == 'partial-cycle-private-records-v1':
    if not bounded(values['record_count'], 2, 4):
        raise SystemExit('Synthetic inventory count is outside the supported exact-count domain')
    count = int(values['record_count'])
    if not isinstance(values['amount'], list) or len(values['amount']) != 4:
        raise SystemExit('Malformed synthetic cycle amount openings')
    for index, amount in enumerate(values['amount']):
        if index < count and not bounded(amount, 1, 4):
            raise SystemExit('Synthetic cycle amount is outside its active/inactive slot domain')
        if index >= count and amount != '0':
            raise SystemExit('Synthetic cycle amount is outside its active/inactive slot domain')
    if not all(array_of(values[name], 3, 10, 19) for name in ('balance', 'spend_cap')):
        raise SystemExit('Synthetic participant policy is outside the bounded circuit domain')
    if not all(array_of(values[name], 3, 0, 9) for name in ('reserve', 'min_receipt')):
        raise SystemExit('Synthetic reserve or receipt-floor value is outside the relation domain')
    if not isinstance(values['discharge'], list) or len(values['discharge']) != 4:
        raise SystemExit('Malformed synthetic cycle discharge')
    if not all(bounded(value, 0, int(values['amount'][index])) for index, value in enumerate(values['discharge']) if index < count):
        raise SystemExit('Synthetic cycle discharge exceeds its accepted amount')
    if any(values['discharge'][index] != '0' for index in range(count, 4)):
        raise SystemExit('Inactive cycle discharge slots must be zero')
    if not all(isinstance(values[name], list) and len(values[name]) == 4 and all(array_of(record, 32, 0, 255) for record in values[name])
               for name in ('record_ids', 'ciphertext_hashes')):
        raise SystemExit('Malformed private inventory IDs or ciphertext digests')
    if not isinstance(values['salts'], list) or len(values['salts']) != 7 or not all(array_of(salt, 32, 0, 255) for salt in values['salts']):
        raise SystemExit('Malformed private policy/obligation salts')
elif rootpacked_relation:
    packed_roots = {name for fields in groups.values() for name in fields if name.startswith('expected_')}
    if packed_roots != {f'expected_{root}_root_{limb}' for root in ('policy', 'inventory', 'accepted', 'opening') for limb in ('hi', 'lo')}:
        raise SystemExit('Malformed root-packed public statement schema')
    for name in packed_roots:
        if not isinstance(values[name], str) or re.fullmatch(r'0x[0-9a-f]{64}', values[name]) is None or int(values[name], 16) >= 2**128:
            raise SystemExit('Malformed or over-width packed public root limb')
    if values['record_count'] != '4' or not isinstance(values['accepted'], list) or len(values['accepted']) != 4 or not all(isinstance(value, bool) for value in values['accepted']):
        raise SystemExit('Malformed exact-four-record acceptance vector')
    if not isinstance(values['amount'], list) or len(values['amount']) != 4:
        raise SystemExit('Malformed accepted amount openings')
    for index, amount in enumerate(values['amount']):
        if values['accepted'][index] and not bounded(amount, 1, 4):
            raise SystemExit('Accepted obligation amount is outside the bounded relation domain')
        if not values['accepted'][index] and amount != '0':
            raise SystemExit('Rejected obligation amount slot must be zero')
    if not array_of(values['balance'], 3, 10, 19) or not array_of(values['spend_cap'], 3, 1, 19):
        raise SystemExit('Synthetic participant policy is outside the bounded circuit domain')
    if not all(array_of(values[name], 3, 0, 9) for name in ('reserve', 'min_receipt')):
        raise SystemExit('Synthetic reserve or receipt-floor value is outside the relation domain')
    if any(int(values['reserve'][i]) > int(values['balance'][i]) for i in range(3)):
        raise SystemExit('Protected reserve exceeds a participant balance')
    if not isinstance(values['discharge'], list) or len(values['discharge']) != 4:
        raise SystemExit('Malformed bounded discharge vector')
    for index, discharge in enumerate(values['discharge']):
        upper = int(values['amount'][index]) if values['accepted'][index] else 0
        if not bounded(discharge, 0, upper):
            raise SystemExit('Discharge exceeds the accepted obligation or is not canonical')
    for name in ('record_ids', 'ciphertext_hashes', 'opening_attestation_digests', 'opaque_commitments'):
        if not isinstance(values[name], list) or len(values[name]) != 4 or not all(array_of(record, 32, 0, 255) for record in values[name]):
            raise SystemExit(f'Malformed private record field: {name}')
    if not isinstance(values['salts'], list) or len(values['salts']) != 7 or not all(array_of(salt, 32, 0, 255) for salt in values['salts']):
        raise SystemExit('Malformed private policy/obligation salts')
    if relation.endswith('-dual-v1') and (not isinstance(values['potential'], list) or len(values['potential']) != 4 or not all(bounded(value, 0, 6000000) for value in values['potential'])):
        raise SystemExit('Malformed bounded residual potential witness')
elif relation in ('indivisible-star-v1', 'partial-star-policy-v2'):
    if not array_of(values['amount'], 2, 100, 199) or not all(array_of(values[name], 3, 100, 199) for name in ('balance', 'spend_cap')):
        raise SystemExit('Synthetic financial fields are outside the fixed circuit domain')
    if not isinstance(values['salts'], list) or len(values['salts']) != 5 or not all(array_of(salt, 32, 0, 255) for salt in values['salts']):
        raise SystemExit('Malformed synthetic salts')
if relation == 'indivisible-star-v1':
    if not all(isinstance(values[name], bool) for name in ('selected_high', 'selected_low')):
        raise SystemExit('Malformed synthetic selection')
elif relation == 'partial-star-policy-v2':
    if not all(array_of(values[name], 3, 0, 9) for name in ('reserve', 'min_receipt')):
        raise SystemExit('Synthetic reserve or receipt-floor value is outside the policy relation domain')
    if not all(bounded(values[name], 0, 199) for name in ('discharge_high', 'discharge_low')):
        raise SystemExit('Synthetic partial discharge is outside the policy relation domain')
def allowed(value):
    # The laboratory generator emits strings, booleans and arrays only. Reject
    # other TOML values before creating any group to avoid partial output.
    return isinstance(value, (str, bool)) or (isinstance(value, list) and all(allowed(item) for item in value))

if not all(allowed(values[name]) for fields in groups.values() for name in fields):
    raise SystemExit('Unexpected synthetic value type')

for group, fields in groups.items():
    text = ''.join(f'{name} = {json.dumps(values[name])}\n' for name in fields)
    fd = os.open(output / f'{group}.toml', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as target:
        target.write(text)
