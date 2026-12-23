#!/usr/bin/env python3
"""Run one child with a timeout and write elapsed seconds plus peak RSS."""
import argparse
import os
from pathlib import Path
import resource
import signal
import subprocess
import sys
import time


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--timeout-seconds', type=int, required=True)
    parser.add_argument('--stats-file', type=Path, required=True)
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command and args.command[0] == '--' else args.command
    if args.timeout_seconds < 1 or not command:
        parser.error('a positive timeout and a command are required')
    if args.stats_file.exists() or args.stats_file.is_symlink():
        parser.error('stats file already exists')

    started = time.monotonic()
    status = 127
    try:
        child = subprocess.Popen(command)
        try:
            status = child.wait(timeout=args.timeout_seconds)
        except subprocess.TimeoutExpired:
            child.send_signal(signal.SIGTERM)
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            status = 124
    except OSError:
        status = 127
    elapsed = time.monotonic() - started
    max_rss_kib = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    fd = os.open(args.stats_file, flags, 0o600)
    with os.fdopen(fd, 'w', encoding='ascii') as stats:
        stats.write(f'{elapsed:.2f} {max_rss_kib}\n')
    return status


if __name__ == '__main__':
    sys.exit(main())
