#!/usr/bin/env python3
"""Write a strictly allow-listed summary of a same-host synthetic MPC run."""
import csv
import json
import os
from pathlib import Path
import sys

PHASES = {'preflight', 'split', 'merge', 'witness', 'prove'}
CATEGORIES = {'memory_allocation', 'unsupported_operation', 'mpc_transport', 'mpc_tls', 'mpc_tls_authentication',
              'mpc_connectivity', 'mpc_peer_closed', 'mpc_timeout', 'mpc_frame_protocol', 'prover_panic',
              'missing_file', 'command_missing', 'permission_denied', 'process_launcher_failure',
              'input_parsing', 'phase_timeout', 'unclassified'}
PARTIES = {'all', 'runner', 'public-and-amounts', 'policies', 'openings-and-selection'}
OUTCOMES = {'success', 'failure', 'cancelled', 'skipped'}
RELATIONS = {'indivisible-star-v1', 'partial-star-policy-v2', 'partial-cycle-private-records-v1',
             'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1',
             'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'}


def summarize(output_dir: Path, outcome: str, merge_inputs: bool, relation: str = 'indivisible-star-v1') -> dict:
    output_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    diagnostics = output_dir / 'diagnostics.tsv'
    failures = []
    if diagnostics.is_file() and not diagnostics.is_symlink():
        with diagnostics.open(newline='', encoding='utf-8') as source:
            for row in csv.DictReader(source, delimiter='\t'):
                phase = row.get('phase', '')
                party = row.get('party', '')
                status = row.get('exit_code', '')
                category = row.get('category', '')
                if phase not in PHASES or category not in CATEGORIES:
                    continue
                if not (party.isdecimal() or party in PARTIES) or not status.isdecimal():
                    continue
                failures.append({'phase': phase, 'party': party, 'exit_code': int(status), 'category': category})
    return {
        'schema_version': 1,
        'relation': relation if relation in RELATIONS else 'unknown',
        'experiment_step_outcome': outcome if outcome in OUTCOMES else 'unknown',
        'merge_inputs': merge_inputs,
        'diagnostics_file_present': diagnostics.is_file() and not diagnostics.is_symlink(),
        'failure_categories': failures,
        'private_process_logs_included': False,
        'input_or_share_data_included': False,
    }


def main() -> None:
    if len(sys.argv) != 4 or sys.argv[3] not in {'true', 'false'}:
        raise SystemExit('Usage: summarize_run.py OUTPUT_DIR OUTCOME MERGE_INPUTS')
    os.umask(0o077)
    root = Path(sys.argv[1]).resolve()
    result = summarize(root, sys.argv[2], sys.argv[3] == 'true', os.environ.get('CC_INVENTORY_RELATION', 'indivisible-star-v1'))
    target = root / 'sanitized-run.json'
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as stream:
        json.dump(result, stream, sort_keys=True, indent=2)
        stream.write('\n')


if __name__ == '__main__':
    main()
