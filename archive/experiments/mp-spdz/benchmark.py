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
DUAL_CERTIFICATE_FIXTURES = {
    "valid": {
        "amounts": [4, 3, 2, 1], "accepted": [1, 1, 1, 1],
        "discharge": [4, 3, 2, 1],
        "policies": [[16, 1, 13, 0], [15, 1, 12, 1], [14, 0, 13, 0]],
    },
    "valid-positive-floors": {
        "amounts": [4, 3, 2, 1], "accepted": [1, 1, 1, 1],
        "discharge": [4, 3, 2, 1],
        "policies": [[16, 1, 13, 0], [15, 1, 12, 2], [14, 0, 13, 1]],
    },
    "canonical-record-id-tie": {
        "amounts": [1, 1, 1, 1], "accepted": [1, 0, 0, 1],
        "discharge": [0, 0, 0, 1],
        "policies": [[10, 9, 10, 0], [10, 0, 10, 0], [10, 0, 10, 0]],
    },
    "invalid-canonical-record-id-tie": {
        "amounts": [1, 1, 1, 1], "accepted": [1, 0, 0, 1],
        "discharge": [1, 0, 0, 0],
        "policies": [[10, 9, 10, 0], [10, 0, 10, 0], [10, 0, 10, 0]],
    },
    "invalid-dual": {
        "amounts": [4, 3, 2, 1], "accepted": [1, 1, 1, 1],
        "discharge": [4, 3, 2, 1],
        "policies": [[16, 1, 13, 0], [15, 1, 12, 1], [14, 0, 13, 0]],
        "potential": [0, 0, 0], "root_potential": 0, "use_supplied_potential": True,
    },
    "invalid-primal": {
        "amounts": [4, 3, 2, 1], "accepted": [1, 1, 1, 1],
        "discharge": [3, 3, 2, 1],
        "policies": [[16, 1, 13, 0], [15, 1, 12, 1], [14, 0, 13, 0]],
        "potential": [1, 0, 0], "root_potential": 0,
    },
    "invalid-net-floor": {
        "amounts": [4, 3, 2, 1], "accepted": [1, 1, 1, 1],
        "discharge": [4, 3, 2, 1],
        "policies": [[16, 1, 13, 1], [15, 1, 12, 0], [14, 0, 13, 0]],
        "potential": [1, 0, 0], "root_potential": 0,
    },
    "invalid-opening": {
        "amounts": [4, 3, 2, 1], "accepted": [1, 1, 1, 1],
        "discharge": [4, 3, 2, 1],
        "policies": [[16, 1, 13, 0], [15, 1, 12, 1], [14, 0, 13, 0]],
        "potential": [1, 0, 0], "root_potential": 0,
        "incoming_amount_override": {"party": 1, "edge": 0, "value": 5},
    },
}

MAX_POLICY = 20
MAX_EDGE_AMOUNT = 4
MAX_EDGE_COUNT = 4
MAX_TOTAL_DISCHARGE = MAX_EDGE_AMOUNT * MAX_EDGE_COUNT
MAX_CASH_MOVEMENT = MAX_POLICY * 3
MAX_TIE_SCORE = MAX_EDGE_AMOUNT * sum(5 ** i for i in range(MAX_EDGE_COUNT))
CASH_SCALE = MAX_TIE_SCORE + 1
TOTAL_SCALE = MAX_CASH_MOVEMENT * CASH_SCALE + MAX_TIE_SCORE + 1
WEIGHT_SCALE = MAX_TOTAL_DISCHARGE * TOTAL_SCALE + MAX_CASH_MOVEMENT * CASH_SCALE + MAX_TIE_SCORE + 1
EDGE_TIE_WEIGHTS = [5 ** i for i in range(MAX_EDGE_COUNT)]
POTENTIAL_BOUND = 6_000_000


def dual_objective_costs() -> list[int]:
    """Scalarize (weighted, total, -cash, descending record-ID discharge)."""
    return [-(weight * WEIGHT_SCALE + TOTAL_SCALE + EDGE_TIE_WEIGHTS[i])
            for i, weight in enumerate((2, 1, 3, 2))] + [CASH_SCALE] * 3 + [0] * 3


def derive_dual_potentials(case: dict) -> tuple[list[int], int]:
    """Derive a feasible integer potential for the supplied residual graph.

    Bellman-Ford runs over the public bounded experiment data in this harness;
    the MPC program still checks the supplied potentials as private inputs.
    A negative cycle means the proposed primal is not scalar-optimal.
    """
    edges = [(0, 1), (1, 2), (2, 0), (0, 1)]
    net = [case["discharge"][0] + case["discharge"][3] - case["discharge"][2],
           case["discharge"][1] - case["discharge"][0] - case["discharge"][3],
           case["discharge"][2] - case["discharge"][1]]
    debit = [max(value, 0) for value in net]
    credit = [max(-value, 0) for value in net]
    capacities = [case["amounts"][i] * case["accepted"][i] for i in range(4)]
    for balance, reserve, cap, _ in case["policies"]:
        capacities.append(min(cap, balance - reserve))
    for party in range(3):
        capacities.append(sum(case["amounts"][i] * case["accepted"][i]
                              for i, (_, creditor) in enumerate(edges) if creditor == party))
    lower = [0] * 7 + [policy[3] for policy in case["policies"]]
    flow = case["discharge"] + debit + credit
    tails = [0, 1, 2, 0, 3, 3, 3, 0, 1, 2]
    heads = [1, 2, 0, 1, 0, 1, 2, 3, 3, 3]
    costs = dual_objective_costs()
    arcs = []
    for f, lo, hi, cost, tail, head in zip(flow, lower, capacities, costs, tails, heads):
        if f < hi:
            arcs.append((tail, head, cost))
        if f > lo:
            arcs.append((head, tail, -cost))
    distance = [0, 0, 0, 0]
    for _ in range(3):
        updated = False
        for tail, head, cost in arcs:
            if distance[head] > distance[tail] + cost:
                distance[head] = distance[tail] + cost
                updated = True
        if not updated:
            break
    else:
        if any(distance[head] > distance[tail] + cost for tail, head, cost in arcs):
            raise ValueError("proposed primal has a negative residual cycle")
    shift = -min(distance)
    potential = [value + shift for value in distance[:3]]
    root_potential = distance[3] + shift
    if max(potential + [root_potential]) > POTENTIAL_BOUND:
        raise ValueError("derived dual potential exceeds the experiment bound")
    return potential, root_potential


def dual_certificate_player_inputs(case: dict) -> list[list[int]]:
    edges = [(0, 1), (1, 2), (2, 0), (0, 1)]
    if case.get("use_supplied_potential"):
        potential, root_potential = case["potential"], case["root_potential"]
    else:
        try:
            potential, root_potential = derive_dual_potentials(case)
        except ValueError:
            # Non-optimal candidates have no feasible residual potential; a
            # bounded placeholder lets the MPC verifier reject the witness.
            potential, root_potential = [0, 0, 0], 0
    inputs = []
    for party in range(3):
        values = []
        for edge, (debtor, creditor) in enumerate(edges):
            if debtor == party:
                values.extend((case["amounts"][edge], case["accepted"][edge], case["discharge"][edge]))
            if creditor == party:
                amount = case["amounts"][edge]
                override = case.get("incoming_amount_override")
                if override and override["party"] == party and override["edge"] == edge:
                    amount = override["value"]
                values.extend((amount, case["accepted"][edge], case["discharge"][edge]))
        values.extend(case["policies"][party])
        values.append(potential[party])
        if party == 0:
            values.append(root_potential)
        inputs.append(values)
    return inputs


def four_record_cycle_fixture_from_dual(case: dict) -> list[list[int]]:
    a, accepted, policies = case["amounts"], case["accepted"], case["policies"]
    return [
        [a[0], accepted[0], a[2], accepted[2], a[3], accepted[3], *policies[0]],
        [a[0], accepted[0], a[1], accepted[1], a[3], accepted[3], *policies[1]],
        [a[1], accepted[1], a[2], accepted[2], *policies[2]],
    ]


def dual_certificate_oracle(case: dict) -> dict:
    """Independently validate the proposed flow/potentials and objective."""
    amounts, accepted, discharge = case["amounts"], case["accepted"], case["discharge"]
    policies = case["policies"]
    try:
        potential, root_potential = (
            (case["potential"], case["root_potential"])
            if case.get("use_supplied_potential") else derive_dual_potentials(case)
        )
    except ValueError:
        return {"feasible": False, "net_positions": [0, 0, 0]}
    edges = [(0, 1), (1, 2), (2, 0), (0, 1)]
    net = [discharge[0] + discharge[3] - discharge[2],
           discharge[1] - discharge[0] - discharge[3],
           discharge[2] - discharge[1]]
    valid = all(1 <= amount <= 4 for amount in amounts)
    valid = valid and all(flag in (0, 1) for flag in accepted)
    valid = valid and all(0 <= flow <= amounts[i] * accepted[i] for i, flow in enumerate(discharge))
    valid = valid and len(policies) == 3 and len(potential) == 3
    for i, (balance, reserve, cap, floor) in enumerate(policies):
        valid = valid and 0 <= reserve <= balance <= 20 and 0 <= cap <= 20 and 0 <= floor <= 4
        valid = valid and net[i] <= cap and balance - net[i] >= reserve
        valid = valid and (floor == 0 or net[i] <= -floor)
    valid = valid and 0 <= root_potential <= POTENTIAL_BOUND and all(0 <= value <= POTENTIAL_BOUND for value in potential)
    valid = valid and case.get("incoming_amount_override") is None

    costs = dual_objective_costs()
    flows = discharge + [max(value, 0) for value in net] + [max(-value, 0) for value in net]
    lowers = [0] * 7 + [policy[3] for policy in policies]
    capacities = [amounts[i] * accepted[i] for i in range(4)]
    capacities.extend(min(cap, balance - reserve) for balance, reserve, cap, _ in policies)
    for party in range(3):
        capacities.append(sum(amounts[edge] * accepted[edge] for edge, (_, creditor) in enumerate(edges) if creditor == party))
    potentials = potential + [root_potential]
    tails = [0, 1, 2, 0, 3, 3, 3, 0, 1, 2]
    heads = [1, 2, 0, 1, 0, 1, 2, 3, 3, 3]
    if valid:
        for flow, lower, capacity, cost, u, v in zip(flows, lowers, capacities, costs, tails, heads):
            if flow < capacity and cost + potentials[u] - potentials[v] < 0:
                valid = False
            if flow > lower and -cost + potentials[v] - potentials[u] < 0:
                valid = False

    cycle = four_record_cycle_oracle(four_record_cycle_fixture_from_dual(case), include_discharge=True)
    weighted = sum(flow * weight for flow, weight in zip(discharge, (2, 1, 3, 2)))
    total = sum(discharge)
    cash = sum(max(value, 0) for value in net)
    tie_score = sum(flow * weight for flow, weight in zip(discharge, EDGE_TIE_WEIGHTS))
    valid = valid and cycle["feasible"] and (weighted, total, cash, tie_score) == (
        cycle["weighted"], cycle["total"], cycle["cash"],
        sum(flow * weight for flow, weight in zip(cycle["discharge"], EDGE_TIE_WEIGHTS)),
    )
    return {"feasible": valid, "net_positions": net if valid else [0, 0, 0]}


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
    elif program == "four-record-dual-optimizer":
        values = FOUR_RECORD_CYCLE_FIXTURES[scenario]
    elif program == "four-record-dual-certificate":
        values = dual_certificate_player_inputs(DUAL_CERTIFICATE_FIXTURES[scenario])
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


def four_record_cycle_oracle(values: list[list[int]], include_discharge: bool = False) -> dict:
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
            candidate = (weighted, total, -cash, tuple(reversed(discharge)))
            if best is None or candidate > best[0]:
                best = candidate, net, weighted, total, cash, list(discharge)
    result = {
        "feasible": best is not None,
        "weighted": best[2] if best else 0,
        "total": best[3] if best else 0,
        "cash": best[4] if best else 0,
        "net_positions": best[1] if best else [0, 0, 0],
    }
    if include_discharge:
        result["discharge"] = best[5] if best else [0, 0, 0, 0]
    return result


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
        "four-record-dual-certificate": "cc_four_record_dual_certificate",
        "four-record-dual-optimizer": "cc_four_record_dual_optimizer",
        "constraint": "cc_constraint",
    }[program]
    if protocol == "rep3":
        command = ["Scripts/compile-run.py", "-R", "64", "-E", "mal-rep-ring", program_name]
    else:
        command = ["Scripts/compile-run.py", "-F", "128", "-E", "mascot", program_name, "--", "-N", "3", "-e"]
    if program == "bounded-cycle":
        command.extend(["--", "-OF", "."] if protocol == "rep3" else ["-OF", "."])
    if program in ("four-record-cycle", "four-record-dual-certificate", "four-record-dual-optimizer"):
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
    if program in ("bounded-cycle", "four-record-cycle", "four-record-dual-certificate", "four-record-dual-optimizer"):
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
    if program == "four-record-dual-certificate":
        expected = dual_certificate_oracle(DUAL_CERTIFICATE_FIXTURES[scenario])
        try:
            result["four_record_dual_certificate_outputs"] = parse_bounded_cycle_outputs(output, expected)
        except RuntimeError:
            print(output, file=sys.stderr)
            raise
    if program == "four-record-dual-optimizer":
        expected = four_record_cycle_oracle(FOUR_RECORD_CYCLE_FIXTURES[scenario])
        try:
            result["four_record_dual_optimizer_outputs"] = parse_bounded_cycle_outputs(output, expected)
        except RuntimeError:
            print(output, file=sys.stderr)
            raise
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mp-spdz", required=True, type=Path, help="path to MP-SPDZ v0.4.4 distribution")
    parser.add_argument("--protocol", choices=("rep3", "mascot"), default="rep3")
    parser.add_argument("--program", choices=("constraint", "weighted-optimizer", "partial-star", "bounded-cycle", "four-record-cycle", "four-record-dual-certificate", "four-record-dual-optimizer"), default="constraint")
    parser.add_argument("--scenario", default="valid")
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    valid_scenarios = {
        "constraint": FIXTURES,
        "weighted-optimizer": WEIGHTED_FIXTURES,
        "partial-star": PARTIAL_STAR_FIXTURES,
        "bounded-cycle": BOUNDED_CYCLE_FIXTURES,
        "four-record-cycle": FOUR_RECORD_CYCLE_FIXTURES,
        "four-record-dual-certificate": DUAL_CERTIFICATE_FIXTURES,
        "four-record-dual-optimizer": FOUR_RECORD_CYCLE_FIXTURES,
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
        "four-record-dual-certificate": "cc_four_record_dual_certificate.mpc",
        "four-record-dual-optimizer": "cc_four_record_dual_optimizer.mpc",
    }[args.program]
    source = Path(__file__).with_name(source_name)
    target = root / "Programs" / "Source" / source.name
    target.write_bytes(source.read_bytes())
    results = [run_once(root, args.protocol, args.scenario, args.program) for _ in range(args.runs)]
    print(json.dumps({"program": args.program, "protocol": args.protocol, "scenario": args.scenario, "runs": results}, indent=2))


if __name__ == "__main__":
    main()
