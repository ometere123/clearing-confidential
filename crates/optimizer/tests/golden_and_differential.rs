mod common;
use clearing_optimizer::*;
use clearing_reference::{brute_force, Oracle};
use common::*;
use serde_json::Value;

fn fixtures() -> Value {
    let p = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/fixtures/data/reference_cases.json"
    );
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn golden_fixtures_match_expected() {
    let f = fixtures();
    let mut n = 0;
    for c in f["cases"].as_array().unwrap() {
        let snap = from_fixture(c);
        let r = solve(&snap, &SolveLimits::default()).unwrap();
        let exp = &c["expected"];
        assert_eq!(r.status, exp["status"].as_str().unwrap(), "{}", c["name"]);
        if r.status == "OPTIMAL" {
            let got: Vec<String> = r.discharge.iter().map(|d| d.amount.clone()).collect();
            let want: Vec<String> = exp["discharge_by_edge"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().to_string())
                .collect();
            assert_eq!(got, want, "{} discharge", c["name"]);
            assert_eq!(
                r.d.as_deref().unwrap(),
                exp["gross_discharge"].as_str().unwrap()
            );
            assert_eq!(
                r.cash_moved.as_deref().unwrap(),
                exp["cash_moved"].as_str().unwrap()
            );
            assert_eq!(
                r.residual.as_deref().unwrap(),
                exp["residual"].as_str().unwrap()
            );
            for np in &r.net_positions {
                assert_eq!(
                    np.net,
                    exp["net_positions"][&np.address].as_str().unwrap(),
                    "{} net {}",
                    c["name"],
                    np.address
                );
            }
        }
        n += 1;
    }
    assert_eq!(n, 12);
}

fn to_json(s: &Snapshot) -> Value {
    serde_json::to_value(s).unwrap()
}

fn check_feasible(s: &Snapshot, r: &SolveResult) {
    // independent recomputation of constraints on the returned discharge
    let mut net = std::collections::BTreeMap::<String, i128>::new();
    for p in &s.parties {
        net.insert(p.address.clone(), 0);
    }
    for (e, d) in s.edges.iter().zip(r.discharge.iter()) {
        // discharge is reported in canonical (id) order == input order in these tests (ids ascending)
        assert_eq!(e.id, d.id);
        let x: i128 = d.amount.parse().unwrap();
        let a: i128 = e.amount.parse().unwrap();
        assert!(x >= 0 && x <= a, "bounds");
        assert!(e.partial_allowed || x == 0 || x == a, "indivisible");
        *net.get_mut(&e.debtor).unwrap() += x;
        *net.get_mut(&e.creditor).unwrap() -= x;
    }
    assert_eq!(net.values().sum::<i128>(), 0);
    for p in &s.parties {
        let v = net[&p.address];
        let (b, rs, c, m): (i128, i128, i128, i128) = (
            p.balance.parse().unwrap(),
            p.reserve.parse().unwrap(),
            p.max_debit.parse().unwrap(),
            p.min_receipt.parse().unwrap(),
        );
        assert!(
            v <= c && b - v >= rs && (m == 0 || v <= -m),
            "policy violated for {}",
            p.address
        );
    }
    // transfers conserve net positions and are at most n-1
    let mut tnet = std::collections::BTreeMap::<String, i128>::new();
    for t in &r.transfers {
        let a: i128 = t.amount.parse().unwrap();
        assert!(a > 0 && t.from != t.to);
        *tnet.entry(t.from.clone()).or_default() += a;
        *tnet.entry(t.to.clone()).or_default() -= a;
    }
    for (k, v) in &net {
        assert_eq!(
            tnet.get(k).copied().unwrap_or(0),
            *v,
            "transfer plan must realise net position of {k}"
        );
    }
    assert!(r.transfers.len() <= s.parties.len().saturating_sub(1));
}

#[test]
fn differential_vs_bruteforce_3000_seeds() {
    let (mut optimal, mut infeasible, mut with_indivisible) = (0u32, 0u32, 0u32);
    for seed in 0..3000u64 {
        let mut rng = Rng(seed.wrapping_mul(0x1234_5678_9ABC_DEF1) ^ 0x00C1_EA21);
        let s = random_snapshot(&mut rng, 5, 5, 6);
        let r = solve(&s, &SolveLimits::default()).unwrap();
        match brute_force(&to_json(&s), 2_000_000) {
            Oracle::TooLarge => panic!("seed {seed}: generator exceeded oracle bound"),
            Oracle::Infeasible => {
                assert_eq!(r.status, "INFEASIBLE", "seed {seed}");
                infeasible += 1;
            }
            Oracle::Optimal(b) => {
                assert_eq!(r.status, "OPTIMAL", "seed {seed}");
                assert_eq!(r.w.as_deref().unwrap(), b.w.to_string(), "seed {seed} W");
                assert_eq!(r.d.as_deref().unwrap(), b.d.to_string(), "seed {seed} D");
                assert_eq!(
                    r.cash_moved.as_deref().unwrap(),
                    b.t.to_string(),
                    "seed {seed} t"
                );
                check_feasible(&s, &r);
                optimal += 1;
            }
        }
        if s.edges.iter().any(|e| !e.partial_allowed) {
            with_indivisible += 1;
        }
    }
    println!(
        "seeds=3000 optimal={optimal} infeasible={infeasible} with_indivisible={with_indivisible}"
    );
    assert!(
        optimal > 500 && infeasible > 100,
        "generator should exercise both outcomes"
    );
}

#[test]
fn shuffle_invariance() {
    for seed in 0..200u64 {
        let mut rng = Rng(seed + 77);
        let s = random_snapshot(&mut rng, 5, 5, 6);
        let mut t = s.clone();
        // deterministic shuffle: reverse both lists and rotate
        t.parties.reverse();
        t.edges.reverse();
        let n = t.edges.len().min(1);
        t.edges.rotate_left(n);
        let a = solve(&s, &SolveLimits::default()).unwrap();
        let b = solve(&t, &SolveLimits::default()).unwrap();
        assert_eq!(a.snapshot_hash, b.snapshot_hash, "seed {seed}");
        assert_eq!(
            serde_json::to_string(&a).unwrap(),
            serde_json::to_string(&b).unwrap(),
            "seed {seed}"
        );
    }
}

#[test]
fn rejects_malformed_input() {
    let base = snapshot(
        vec![party("A", 10, 0, 10, 0), party("B", 0, 0, 0, 0)],
        vec![edge("e1", "A", "B", 5, 1, true)],
    );
    let bad = |f: &dyn Fn(&mut Snapshot)| {
        let mut s = base.clone();
        f(&mut s);
        assert!(solve(&s, &SolveLimits::default()).is_err());
    };
    bad(&|s| s.edges[0].amount = "0".into());
    bad(&|s| s.edges[0].amount = "-5".into());
    bad(&|s| s.edges[0].amount = "05".into());
    bad(&|s| s.edges[0].amount = "1.5".into());
    bad(&|s| s.edges[0].amount = " 5".into());
    bad(&|s| s.edges[0].amount = "340282366920938463463374607431768211456".into()); // 2^128
    bad(&|s| s.edges[0].creditor = "A".into());
    bad(&|s| s.edges[0].creditor = "Z".into());
    bad(&|s| s.edges.push(s.edges[0].clone()));
    bad(&|s| s.parties.push(s.parties[0].clone()));
    bad(&|s| s.edges[0].weight = 1_000_001);
    bad(&|s| s.parties[0].balance = "x".into());
}

#[test]
fn huge_values_are_exact() {
    // 2^100-scale amounts: no float, no overflow; result must still be exact.
    let big = "633825300114114700748351602688"; // 2^99
    let mut s = snapshot(
        vec![
            party("A", 0, 0, 0, 0),
            party("B", 0, 0, 0, 0),
            party("C", 0, 0, 0, 0),
        ],
        vec![],
    );
    for p in &mut s.parties {
        p.balance = "1000".into();
    }
    s.edges = vec![
        Edge {
            id: "e1".into(),
            debtor: "A".into(),
            creditor: "B".into(),
            amount: big.into(),
            version: 1,
            weight: 1,
            partial_allowed: true,
        },
        Edge {
            id: "e2".into(),
            debtor: "B".into(),
            creditor: "C".into(),
            amount: big.into(),
            version: 1,
            weight: 1,
            partial_allowed: true,
        },
    ];
    // 2*2^99 = 2^100 total => rejected by the total bound (>= 2^100)
    assert!(solve(&s, &SolveLimits::default()).is_err());
    s.edges[1].amount = "633825300114114700748351602687".into();
    let r = solve(&s, &SolveLimits::default()).unwrap();
    assert_eq!(r.status, "OPTIMAL");
    // zero-cash path A->B->C with caps 0: no cash can move, B nets through; only a cycle clears, none exists
    assert_eq!(r.cash_moved.as_deref(), Some("0"));
    assert_eq!(r.d.as_deref(), Some("0"));
}

#[test]
fn more_than_eight_indivisible_is_feasible_only() {
    let mut parties = vec![party("S", 1000, 0, 1000, 0)];
    let mut edges = vec![];
    for i in 0..9 {
        let n = format!("R{i}");
        parties.push(party(&n, 0, 0, 0, 0));
        edges.push(edge(&format!("e{i}"), "S", &n, 10 + i as u64, 1, false));
    }
    let s = snapshot(parties, edges);
    let r = solve(&s, &SolveLimits::default()).unwrap();
    assert_eq!(r.status, "FEASIBLE_ONLY");
    assert!(
        r.certificate.is_none(),
        "no optimality evidence may be attached"
    );
    assert!(r.bound_relaxed.is_some());
    check_feasible(&s, &r);
}

#[test]
fn eight_indivisible_edges_exact() {
    let mut rng = Rng(99);
    for seed in 0..40u64 {
        rng.0 = seed * 31 + 5;
        let mut parties = vec![party("S", 40, 0, 25, 0)];
        let mut edges = vec![];
        for i in 0..8 {
            let n = format!("R{i}");
            parties.push(party(&n, 0, 0, 0, 0));
            edges.push(edge(
                &format!("e{i}"),
                "S",
                &n,
                rng.range(1, 9),
                rng.range(0, 3),
                false,
            ));
        }
        let s = snapshot(parties, edges);
        let r = solve(&s, &SolveLimits::default()).unwrap();
        match brute_force(&to_json(&s), 1000) {
            Oracle::Optimal(b) => {
                assert_eq!(r.status, "OPTIMAL");
                assert_eq!(r.w.as_deref().unwrap(), b.w.to_string());
                assert_eq!(r.d.as_deref().unwrap(), b.d.to_string());
                assert_eq!(r.certificate.as_ref().unwrap().branches.len(), 256);
            }
            _ => panic!(),
        }
    }
}
