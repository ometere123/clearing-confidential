#!/usr/bin/env python3
"""Generate localhost-only co-noir configs using upstream public test TLS material."""
import json
import os
from pathlib import Path
import sys

if len(sys.argv) != 3:
    raise SystemExit('Expected upstream example-data directory and empty config directory')
data, output = (Path(value).resolve(strict=True) for value in sys.argv[1:])
if not data.is_dir() or not output.is_dir() or any(output.iterdir()):
    raise SystemExit('Expected existing data and empty config directories')
for index in range(3):
    if not (data / f'key{index}.der').is_file() or not (data / f'cert{index}.der').is_file():
        raise SystemExit('Missing upstream test TLS material')
q = lambda value: json.dumps(str(value), ensure_ascii=True)
certs = ', '.join(q(data / f'cert{index}.der') for index in range(3))
for index in range(3):
    lines = ['[network]', f'my_id = {index}', f'bind_addr = "127.0.0.1:{21210 + index}"', 'max_frame_length = 100_000_000']
    for peer in range(3):
        lines += ['', '[[network.parties]]', f'id = {peer}', f'dns_name = "127.0.0.1:{21210 + peer}"']
    lines += ['', '[network.tls]', f'key = {q(data / f"key{index}.der")}', f'certs = [{certs}]', '']
    fd = os.open(output / f'party{index}.toml', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as target:
        target.write('\n'.join(lines))
