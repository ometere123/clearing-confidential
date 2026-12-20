#!/usr/bin/env python3
"""Reproduce the small MP-SPDZ feasibility benchmark from an external install."""
import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

FIXTURES = {
    "valid": [[10, 4], [12, 4], [15, 4]],
    "invalid-cap": [[10, 4], [12, 1], [15, 4]],
    "negative": [[-1, 4], [0, 4], [0, 4]],
}
WEIGHTED_FIXTURES = {
    "valid": [[1, 100, 100, 0, 100, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
    "infeasible-floor": [[1, 100, 100, 0, 100, 0], [0, 0, 0, 0], [0, 0, 0, 101]],
}


def write_inputs(root: Path, scenario: str, program: str) -> None:
    data_dir = root / "Player-Data"
    data_dir.mkdir(exist_ok=True)
    values = WEIGHTED_FIXTURES[scenario] if program == "weighted-optimizer" else FIXTURES[scenario]
    for party, pair in enumerate(values):
        (data_dir / f"Input-P{party}-0").write_text(
            " ".join(str(value) for value in pair) + "\n", encoding="ascii"
        )


def sample_group_rss(pgid: int, page_size: int) -> tuple[int, int]:
    total = largest = 0
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            fields = (entry / "stat").read_text().split()
            if int(fields[4]) != pgid:
                continue
            rss = int((entry / "statm").read_text().split()[1]) * page_size
            total += rss
            largest = max(largest, rss)
        except (FileNotFoundError, ProcessLookupError, PermissionError, ValueError):
            continue
    return total, largest


def run_once(root: Path, protocol: str, scenario: str, program: str) -> dict:
    write_inputs(root, scenario, program)
    env = os.environ.copy()
    env["PLAYERS"] = "3"
    program_name = "cc_weighted_optimizer" if program == "weighted-optimizer" else "cc_constraint"
    if protocol == "rep3":
        command = ["Scripts/compile-run.py", "-R", "64", "-E", "mal-rep-ring", program_name]
    else:
        command = ["Scripts/compile-run.py", "-F", "128", "-E", "mascot", program_name, "--", "-N", "3", "-e"]
    started = time.perf_counter()
    process = subprocess.Popen(command, cwd=root, env=env, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True)
    pgid = os.getpgid(process.pid)
    max_group = max_single = 0
    page_size = os.sysconf("SC_PAGE_SIZE")
    while process.poll() is None:
        group_rss, single_rss = sample_group_rss(pgid, page_size)
        max_group = max(max_group, group_rss)
        max_single = max(max_single, single_rss)
        time.sleep(0.05)
    output, _ = process.communicate()
    wall = time.perf_counter() - started
    match_time = re.search(r"Time\s*=\s*([0-9.]+)\s+seconds", output)
    match_global = re.search(r"Global data sent\s*=\s*([0-9.]+)\s*MB", output)
    match_party = re.search(r"Data sent\s*=\s*([0-9.]+)\s*MB in ~([0-9]+) rounds", output)
    match_feasible = re.search(r"clearing_feasible=([01])", output)
    match_selected = re.search(r"selected_high=([01]) selected_low=([01])", output)
    if process.returncode or not (match_time and match_global and match_party and match_feasible):
        print(output, file=sys.stderr)
        raise RuntimeError(f"MP-SPDZ run failed or output was not parsed (exit {process.returncode})")
    result = {
        "wall_seconds_including_compile_startup": wall,
        "mp_spdz_seconds_including_offline_and_online": float(match_time.group(1)),
        "party0_sent_mb": float(match_party.group(1)),
        "party0_rounds_approx": int(match_party.group(2)),
        "all_party_sent_mb": float(match_global.group(1)),
        "max_sampled_process_group_rss_mb": round(max_group / 1048576, 2),
        "max_sampled_single_process_rss_mb": round(max_single / 1048576, 2),
        "revealed_feasible": match_feasible.group(1) == "1",
        "compiler_summary": next((line.strip() for line in output.splitlines() if "Expected communication is" in line), None),
    }
    if program == "weighted-optimizer" and not match_selected:
        print(output, file=sys.stderr)
        raise RuntimeError("weighted optimizer output did not include selected obligation bits")
    if match_selected:
        result["selected_obligation_bits"] = [int(match_selected.group(1)), int(match_selected.group(2))]
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mp-spdz", required=True, type=Path, help="path to MP-SPDZ v0.4.4 distribution")
    parser.add_argument("--protocol", choices=("rep3", "mascot"), default="rep3")
    parser.add_argument("--program", choices=("constraint", "weighted-optimizer"), default="constraint")
    parser.add_argument("--scenario", default="valid")
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    valid_scenarios = WEIGHTED_FIXTURES if args.program == "weighted-optimizer" else FIXTURES
    if args.scenario not in valid_scenarios:
        parser.error(f"scenario must be one of {', '.join(valid_scenarios)} for {args.program}")
    root = args.mp_spdz.resolve()
    source_name = "cc_weighted_optimizer.mpc" if args.program == "weighted-optimizer" else "cc_constraint.mpc"
    source = Path(__file__).with_name(source_name)
    target = root / "Programs" / "Source" / source.name
    target.write_bytes(source.read_bytes())
    results = [run_once(root, args.protocol, args.scenario, args.program) for _ in range(args.runs)]
    print(json.dumps({"program": args.program, "protocol": args.protocol, "scenario": args.scenario, "runs": results}, indent=2))


if __name__ == "__main__":
    main()
