#!/usr/bin/env python3
"""Map a private co-noir process log to one fixed, non-sensitive category."""
from pathlib import Path
import re
import sys


RULES = (
    ('memory_allocation', r'out of memory|memory allocation|allocate memory'),
    ('unsupported_operation', r'unsupported|not implemented'),
    # Historical logs are discarded; the broad public-safe classifier cannot
    # distinguish certificate rejection from another TLS transport error.
    ('mpc_tls', r'certificate|handshake|\btls\b|unknown ca|peer authentication'),
    ('mpc_connectivity', r'connection refused|no route to host|network is unreachable|failed to connect'),
    ('mpc_peer_closed', r'connection reset|broken pipe|unexpected eof|connection aborted|connection closed|peer closed|closed the socket'),
    ('mpc_timeout', r'connection timed out|timed out|deadline exceeded'),
    ('mpc_frame_protocol', r'frame.{0,32}(too large|length|limit)|message.{0,32}(too large|length|limit)|protocol error|invalid frame'),
    ('prover_panic', r'panicked|panic at|thread .*panic'),
    ('missing_file', r'no such file|cannot find.{0,32}file'),
    ('command_missing', r'command not found|executable file not found'),
    ('permission_denied', r'permission denied|operation not permitted'),
    ('process_launcher_failure', r'could not execute|failed to spawn|failed to launch'),
    ('input_parsing', r'parse error|deserializ|invalid input format'),
    ('mpc_transport', r'connection|transport|socket|network'),
)


def classify_text(text: str) -> str:
    for category, pattern in RULES:
        if re.search(pattern, text, re.IGNORECASE):
            return category
    return 'unclassified'


def main() -> None:
    if len(sys.argv) != 2:
        print('unclassified')
        return
    try:
        text = Path(sys.argv[1]).read_text(encoding='utf-8', errors='replace')
    except OSError:
        print('unclassified')
        return
    print(classify_text(text))


if __name__ == '__main__':
    main()
