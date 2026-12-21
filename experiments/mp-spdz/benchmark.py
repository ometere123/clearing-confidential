#!/usr/bin/env python3
"""Reproduce the small MP-SPDZ feasibility benchmark from an external install."""
import argparse
from itertools import product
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
PARTIAL_STAR_FIXTURES = {
    # Each party supplies its own opening and policy. Amounts and policy values
    # are independently input by every relevant participant and compared in MPC.
    "valid": [[170, 180, 199, 0, 199, 0], [170, 1, 199, 0, 199, 0], [180, 1, 199, 0, 199, 0]],
    "spend-cap-limits": [[180, 180, 199, 0, 150, 0], [180, 1, 199, 0, 199, 0], [180, 1, 199, 0, 199, 0]],
    "boundary-min": [[100, 100, 100, 0, 199, 0], [100, 1, 199, 0, 199, 0], [100, 1, 199, 0, 199, 0]],
    "boundary-max": [[199, 199, 199, 0, 199, 0], [199, 1, 199, 0, 199, 0], [199, 1, 199, 0, 199, 0]],
    "mismatched-high-invoice": [[170, 180, 199, 0, 199, 0], [171, 1, 199, 0, 199, 0], [180, 1, 199, 0, 199, 0]],
    "unaccepted-low-invoice": [[170, 180, 199, 0, 199, 0], [170, 1, 199, 0, 199, 0], [180, 0, 199, 0, 199, 0]],
    "invalid-accept-bit": [[170, 180, 199, 0, 199, 0], [170, 2, 199, 0, 199, 0], [180, 1, 199, 0, 199, 0]],
    "out-of-range-invoice": [[200, 180, 199, 0, 199, 0], [200, 1, 199, 0, 199, 0], [180, 1, 199, 0, 199, 0]],
    "out-of-range-policy": [[170, 180, 200, 0, 199, 0], [170, 1, 199, 0, 199, 0], [180, 1, 199, 0, 199, 0]],
    "unsupported-reserve": [[170, 180, 199, 1, 199, 0], [170, 1, 199, 0, 199, 0], [180, 1, 199, 0, 199, 0]],
    "unsupported-receipt-floor": [[170, 180, 199, 0, 199, 0], [170, 1, 199, 0, 199, 1], [180, 1, 199, 0, 199, 0]],
}
BOUNDED_CYCLE_FIXTURES = {
    # Per party: outgoing amount, incoming amount, outgoing acceptance,
    # incoming acceptance, balance, reserve, spend cap, net receipt floor.
    "valid": [[4, 2, 1, 1, 6, 1, 3, 0], [3, 4, 1, 1, 5, 1, 2, 1], [2, 3, 1, 1, 4, 0, 3, 0]],
    "mismatched-opening": [[4, 2, 1, 1, 6, 1, 3, 0], [3, 3, 1, 1, 5, 1, 2, 1], [2, 3, 1, 1, 4, 0, 3, 0]],
    "unaccepted-edge": [[4, 2, 1, 1, 6, 1, 3, 0], [3, 4, 1, 1, 5, 1, 2, 1], [2, 3, 1, 0, 4, 0, 3, 0]],
    "infeasible-floors": [[4, 2, 1, 1, 6, 1, 3, 4], [3, 4, 1, 1, 5, 1, 2, 4], [2, 3, 1, 1, 4, 0, 3, 4]],
    "invalid-range": [[5, 2, 1, 1, 6, 1, 3, 0], [3, 5, 1, 1, 5, 1, 2, 1], [2, 3, 1, 1, 4, 0, 3, 0]],
    # Edge 2 (party 2 -> party 0) is accepted by both endpoints. Edges 0 and 1
    # are rejected by both endpoints and remain in the declared inventory.
    "accepted-subset-one-edge": [[4, 2, 0, 1, 6, 1, 3, 0], [3, 4, 0, 0, 5, 1, 2, 0], [2, 3, 1, 0, 4, 0, 3, 0]],
    # Edges 0 and 2 are accepted; edge 1 is rejected.
    "accepted-subset-two-edges": [[4, 2, 1, 1, 6, 1, 3, 0], [3, 4, 0, 1, 5, 1, 2, 0], [2, 3, 1, 0, 4, 0, 3, 0]],
    # A declared inventory can be fully rejected; the exact result is empty.
    "accepted-subset-empty": [[4, 2, 0, 0, 6, 1, 3, 0], [3, 4, 0, 0, 5, 1, 2, 0], [2, 3, 0, 0, 4, 0, 3, 0]],
}
FOUR_RECORD_CYCLE_FIXTURES = {
    # Each party enters every endpoint-owned record opening/acceptance bit,
    # followed by that party's [balance, reserve, spend-cap, receipt-floor].
    "all-accepted": [
        [4, 1, 2, 1, 1, 1, 16, 1, 13, 0],
        [4, 1, 3, 1, 1, 1, 15, 1, 12, 1],
        [3, 1, 2, 1, 14, 0, 13, 0],
    ],
    "parallel-tie": [
        [1, 1, 1, 0, 1, 1, 10, 0, 1, 0],
        [1, 1, 1, 0, 1, 1, 10, 0, 10, 0],
        [1, 0, 1, 0, 10, 0, 10, 0],
    ],
    "mismatched-opening": [
        [1, 1, 1, 0, 1, 1, 10, 0, 1, 0],
        [2, 1, 1, 0, 1, 1, 10, 0, 10, 0],
        [1, 0, 1, 0, 10, 0, 10, 0],
    ],
    "inconsistent-acceptance": [
        [1, 1, 1, 0, 1, 1, 10, 0, 1, 0],
        [1, 0, 1, 0, 1, 1, 10, 0, 10, 0],
        [1, 0, 1, 0, 10, 0, 10, 0],
    ],
    "infeasible-floors": [
        [4, 1, 2, 1, 1, 1, 16, 1, 13, 4],
        [4, 1, 3, 1, 1, 1, 15, 1, 12, 4],
        [3, 1, 2, 1, 14, 0, 13, 4],
    ],
    "invalid-range": [
        [5, 1, 2, 1, 1, 1, 16, 1, 13, 0],
        [5, 1, 3, 1, 1, 1, 15, 1, 12, 1],
        [3, 1, 2, 1, 14, 0, 13, 0],
    ],
    "accepted-empty": [
        [4, 0, 2, 0, 1, 0, 16, 1, 13, 0],
        [4, 0, 3, 0, 1, 0, 15, 1, 12, 0],
        [3, 0, 2, 0, 14, 0, 13, 0],
    ],
}


def write_inputs(root: Path, scenario: str, program: str) -> None:
    data_dir = root / "Player-Data"
    data_dir.mkdir(exist_ok=True)
    if program == "weighted-optimizer":
        values = WEIGHTED_FIXTURES[scenario]
    elif program == "partial-star":
        values = PARTIAL_STAR_FIXTURES[scenario]
    elif program == "bounded-cycle":
        values = BOUNDED_CYCLE_FIXTURES[scenario]
    elif program == "four-record-cycle":
        values = FOUR_RECORD_CYCLE_FIXTURES[scenario]
    else:
        values = FIXTURES[scenario]
    for party, pair in enumerate(values):
        (data_dir / f"Input-P{party}-0").write_text(
            " ".join(str(value) for value in pair) + "\n", encoding="ascii"
        )


def partial_star_oracle(values: list[list[int]]) -> dict:
    """Exact oracle for this program's fixed 2:1 star and 100..199 domain."""
    if len(values) != 3 or any(len(party) != 6 for party in values):
        raise ValueError("partial-star fixture must contain six inputs for each of three parties")
    high_debtor, low_debtor = values[0][:2]
    high_creditor, accept_high = values[1][:2]
    low_creditor, accept_low = values[2][:2]
    policies = [party[2:] for party in values]
    bounded = all(100 <= n <= 199 for n in (high_debtor, low_debtor))
    bounded = bounded and all(100 <= balance <= 199 and reserve == 0 and 100 <= cap <= 199 and floor == 0
                              for balance, reserve, cap, floor in policies)
    valid = high_debtor == high_creditor and low_debtor == low_creditor
    valid = valid and accept_high == 1 and accept_low == 1 and bounded
    if valid:
        debtor_balance, debtor_reserve, debtor_cap, _ = policies[0]
        capacity = min(debtor_balance - debtor_reserve, debtor_cap)
        high = min(high_debtor, capacity)
        low = min(low_debtor, capacity - high)
    else:
        high = low = 0
    return {
        "feasible": valid, "discharge_high": high, "discharge_low": low,
        "weighted": 2 * high + low, "total": high + low, "cash": high + low,
        "net_positions": [high + low, -high, -low],
    }


def bounded_cycle_oracle(values: list[list[int]]) -> dict:
    """Enumerate the exact 3-edge bounded network relation independently."""
    if len(values) != 3 or any(len(party) != 8 for party in values):
        raise ValueError("bounded-cycle fixture must contain eight inputs for each of three parties")
    outgoing = [party[0] for party in values]
    incoming = [party[1] for party in values]
    outgoing_accept = [party[2] for party in values]
    incoming_accept = [party[3] for party in values]
    policies = [party[4:] for party in values]
    domain_ok = all(1 <= x <= 4 for x in outgoing + incoming)
    domain_ok = domain_ok and all(x in (0, 1) for x in outgoing_accept + incoming_accept)
    domain_ok = domain_ok and all(0 <= balance <= 20 and 0 <= reserve <= balance and 0 <= cap <= 20 and 0 <= floor <= 4
                                  for balance, reserve, cap, floor in policies)
    openings_match = all(outgoing[i] == incoming[(i + 1) % 3] for i in range(3))
    accepted = [outgoing_accept[i] for i in range(3)]
    acceptance_consistent = all(accepted[i] == incoming_accept[(i + 1) % 3] for i in range(3))

    best = None
    if domain_ok and openings_match and acceptance_consistent:
        limits = [outgoing[i] if accepted[i] else 0 for i in range(3)]
        for discharge_0 in range(limits[0] + 1):
            for discharge_1 in range(limits[1] + 1):
                for discharge_2 in range(limits[2] + 1):
                    discharges = [discharge_0, discharge_1, discharge_2]
                    net = [discharge_0 - discharge_2, discharge_1 - discharge_0, discharge_2 - discharge_1]
                    feasible = all(
                        net[i] <= policies[i][2]
                        and policies[i][0] - net[i] >= policies[i][1]
                        and (policies[i][3] == 0 or net[i] <= -policies[i][3])
                        for i in range(3)
                    )
                    if not feasible:
                        continue
                    weighted = 2 * discharge_0 + discharge_1 + 3 * discharge_2
                    total = sum(discharges)
                    cash = sum(max(position, 0) for position in net)
                    candidate = (weighted, total, -cash)
                    if best is None or candidate > best[0]:
                        best = (candidate, net, weighted, total, cash)
    return {
        "feasible": best is not None,
        "weighted": best[2] if best else 0,
        "total": best[3] if best else 0,
        "cash": best[4] if best else 0,
        "net_positions": best[1] if best else [0, 0, 0],
    }


def parse_bounded_cycle_outputs(output: str, expected: dict) -> dict:
    """Check that each output is routed once to its owner and matches the oracle."""
    private_outputs = re.findall(r"participant=([012]) clearing_feasible=([01]) net=(-?\d+)", output)
    if len(private_outputs) != 3 or sorted(int(row[0]) for row in private_outputs) != [0, 1, 2]:
        raise RuntimeError("bounded-cycle did not produce exactly one owner-scoped output per participant")
    actual = sorted((int(owner), int(feasible), int(net)) for owner, feasible, net in private_outputs)
    if any(value[1] != actual[0][1] for value in actual):
        raise RuntimeError("participants received inconsistent feasibility outputs")
    if re.search(r"\b(weighted|total|cash)=", output):
        raise RuntimeError("bounded-cycle exposed objective aggregates")
    result = {
        "feasible": bool(actual[0][1]),
        "owner_scoped_net_positions": [row[2] for row in actual],
    }
    expected_owner_outputs = {
        "feasible": expected["feasible"], "owner_scoped_net_positions": expected["net_positions"],
    }
    if result != expected_owner_outputs:
        raise RuntimeError(f"bounded-cycle owner outputs differ from independent exact oracle: {result} vs {expected_owner_outputs}")
    return result


def four_record_cycle_oracle(values: list[list[int]]) -> dict:
    """Enumerate all bounded discharge vectors for four directed records."""
    if len(values) != 3 or [len(party) for party in values] != [10, 10, 8]:
        raise ValueError("four-record fixture must contain 10/10/8 endpoint and policy inputs")
    p0, p1, p2 = values
    edges = [
        (p0[0], p1[0], p0[1], p1[1], 0, 1, 2),
        (p1[2], p2[0], p1[3], p2[1], 1, 2, 1),
        (p2[2], p0[2], p2[3], p0[3], 2, 0, 3),
        (p0[4], p1[4], p0[5], p1[5], 0, 1, 2),
    ]
    policies = [p0[6:10], p1[6:10], p2[4:8]]
    domain_ok = all(1 <= amount <= 4 for edge in edges for amount in edge[:2])
    domain_ok = domain_ok and all(accept in (0, 1) for edge in edges for accept in edge[2:4])
    domain_ok = domain_ok and all(
        0 <= balance <= 20 and 0 <= reserve <= balance and 0 <= cap <= 20 and 0 <= floor <= 4
        for balance, reserve, cap, floor in policies
    )
    openings_match = all(debtor_amount == creditor_amount for debtor_amount, creditor_amount, *_ in edges)
    acceptance_match = all(debtor_accept == creditor_accept for _, _, debtor_accept, creditor_accept, *_ in edges)
    best = None
    if domain_ok and openings_match and acceptance_match:
        for discharge in product(range(5), repeat=4):
            if any(discharge[i] > edges[i][0] * edges[i][2] for i in range(4)):
                continue
            net = [discharge[0] + discharge[3] - discharge[2],
                   discharge[1] - discharge[0] - discharge[3], discharge[2] - discharge[1]]
            feasible = all(
                net[i] <= policies[i][2]
                and policies[i][0] - net[i] >= policies[i][1]
                and (policies[i][3] == 0 or net[i] <= -policies[i][3])
                for i in range(3)
            )
            if not feasible:
                continue
            weighted = sum(discharge[i] * edges[i][6] for i in range(4))
            total = sum(discharge)
            cash = sum(max(position, 0) for position in net)
            candidate = (weighted, total, -cash)
            if best is None or candidate > best[0]:
                best = candidate, net, weighted, total, cash
    return {
        "feasible": best is not None,
        "weighted": best[2] if best else 0,
        "total": best[3] if best else 0,
        "cash": best[4] if best else 0,
        "net_positions": best[1] if best else [0, 0, 0],
    }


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
    program_name = {
        "weighted-optimizer": "cc_weighted_optimizer",
        "partial-star": "cc_partial_star",
        "bounded-cycle": "cc_bounded_cycle",
        "four-record-cycle": "cc_four_record_cycle",
        "constraint": "cc_constraint",
    }[program]
    if protocol == "rep3":
        command = ["Scripts/compile-run.py", "-R", "64", "-E", "mal-rep-ring", program_name]
    else:
        command = ["Scripts/compile-run.py", "-F", "128", "-E", "mascot", program_name, "--", "-N", "3", "-e"]
    if program == "bounded-cycle":
        command.extend(["--", "-OF", "."] if protocol == "rep3" else ["-OF", "."])
    if program == "four-record-cycle":
        command.extend(["--", "-OF", "."] if protocol == "rep3" else ["-OF", "."])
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
    if program in ("bounded-cycle", "four-record-cycle"):
        # MP-SPDZ stores output per party when -OF . is enabled. The harness
        # reads those separate files only to check the owner-routing fixture;
        # a single-admin runner can still inspect every party's output.
        # compile-run.py already streams party 0's log to stdout; append only
        # the other per-party output files to avoid counting that line twice.
        party_logs = [root / "logs" / f"{program_name}-{party}" for party in (1, 2)]
        output += "\n" + "\n".join(path.read_text(encoding="utf-8") for path in party_logs if path.is_file())
    wall = time.perf_counter() - started
    match_time = re.search(r"Time\s*=\s*([0-9.]+)\s+seconds", output)
    match_global = re.search(r"Global data sent\s*=\s*([0-9.]+)\s*MB", output)
    match_party = re.search(r"Data sent\s*=\s*([0-9.]+)\s*MB in ~([0-9]+) rounds", output)
    match_feasible = re.search(r"clearing_feasible=([01])", output)
    match_selected = re.search(r"selected_high=([01]) selected_low=([01])", output)
    match_partial = re.search(
        r"clearing_feasible=([01]) discharge_high=(-?\d+) discharge_low=(-?\d+) weighted=(-?\d+) total=(-?\d+) cash=(-?\d+) net_debtor=(-?\d+) net_high_creditor=(-?\d+) net_low_creditor=(-?\d+)",
        output,
    )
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
    if program == "partial-star":
        if not match_partial:
            print(output, file=sys.stderr)
            raise RuntimeError("partial-star output did not include all canonical outputs")
        actual = [int(value) for value in match_partial.groups()]
        result["partial_star_outputs"] = {
            "feasible": bool(actual[0]), "discharge_high": actual[1], "discharge_low": actual[2],
            "weighted": actual[3], "total": actual[4], "cash": actual[5],
            "net_positions": actual[6:9],
        }
        expected = partial_star_oracle(PARTIAL_STAR_FIXTURES[scenario])
        if result["partial_star_outputs"] != expected:
            raise RuntimeError(f"partial-star outputs differ from independent fixture oracle: {result['partial_star_outputs']}")
    if program == "bounded-cycle":
        expected = bounded_cycle_oracle(BOUNDED_CYCLE_FIXTURES[scenario])
        try:
            result["bounded_cycle_outputs"] = parse_bounded_cycle_outputs(output, expected)
        except RuntimeError:
            print(output, file=sys.stderr)
            raise
    if program == "four-record-cycle":
        expected = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES[scenario])
        try:
            result["four_record_cycle_outputs"] = parse_bounded_cycle_outputs(output, expected)
        except RuntimeError:
            print(output, file=sys.stderr)
            raise
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mp-spdz", required=True, type=Path, help="path to MP-SPDZ v0.4.4 distribution")
    parser.add_argument("--protocol", choices=("rep3", "mascot"), default="rep3")
    parser.add_argument("--program", choices=("constraint", "weighted-optimizer", "partial-star", "bounded-cycle", "four-record-cycle"), default="constraint")
    parser.add_argument("--scenario", default="valid")
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    valid_scenarios = {
        "constraint": FIXTURES,
        "weighted-optimizer": WEIGHTED_FIXTURES,
        "partial-star": PARTIAL_STAR_FIXTURES,
        "bounded-cycle": BOUNDED_CYCLE_FIXTURES,
        "four-record-cycle": FOUR_RECORD_CYCLE_FIXTURES,
    }[args.program]
    if args.scenario not in valid_scenarios:
        parser.error(f"scenario must be one of {', '.join(valid_scenarios)} for {args.program}")
    root = args.mp_spdz.resolve()
    source_name = {
        "constraint": "cc_constraint.mpc",
        "weighted-optimizer": "cc_weighted_optimizer.mpc",
        "partial-star": "cc_partial_star.mpc",
        "bounded-cycle": "cc_bounded_cycle.mpc",
        "four-record-cycle": "cc_four_record_cycle.mpc",
    }[args.program]
    source = Path(__file__).with_name(source_name)
    target = root / "Programs" / "Source" / source.name
    target.write_bytes(source.read_bytes())
    results = [run_once(root, args.protocol, args.scenario, args.program) for _ in range(args.runs)]
    print(json.dumps({"program": args.program, "protocol": args.protocol, "scenario": args.scenario, "runs": results}, indent=2))


if __name__ == "__main__":
    main()
