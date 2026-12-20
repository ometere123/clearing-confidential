//! Independent brute-force oracle. Enumerates every integer discharge vector for tiny instances
//! and applies the hard constraints and lexicographic objective literally from the spec
//! (docs/spec/02_OPTIMIZER_AND_CERTIFICATES.md). It shares no code with `clearing-optimizer`:
//! it reads the snapshot as raw JSON and uses i128 arithmetic only.
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Best {
    pub w: i128,
    pub d: i128,
    pub t: i128,
    pub x: Vec<i128>, // in input edge order
    pub net: Vec<(String, i128)>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Oracle {
    Infeasible,
    Optimal(Best),
    TooLarge,
}

fn s(v: &Value, k: &str) -> String {
    v[k].as_str()
        .unwrap_or_else(|| panic!("missing {k}"))
        .to_string()
}
fn n(v: &Value, k: &str) -> i128 {
    s(v, k)
        .parse::<i128>()
        .unwrap_or_else(|_| panic!("bad {k}"))
}

/// `max_states` bounds the number of enumerated assignments.
pub fn brute_force(snapshot: &Value, max_states: u128) -> Oracle {
    let parties = snapshot["parties"].as_array().expect("parties");
    let edges = snapshot["edges"].as_array().expect("edges");
    let names: Vec<String> = parties.iter().map(|p| s(p, "address")).collect();
    let idx = |name: &str| names.iter().position(|x| x == name).expect("unknown party");
    let amounts: Vec<i128> = edges.iter().map(|e| n(e, "amount")).collect();
    let weights: Vec<i128> = edges
        .iter()
        .map(|e| e["weight"].as_i64().unwrap() as i128)
        .collect();
    let partial: Vec<bool> = edges
        .iter()
        .map(|e| e["partial_allowed"].as_bool().unwrap())
        .collect();
    let deb: Vec<usize> = edges.iter().map(|e| idx(&s(e, "debtor"))).collect();
    let cre: Vec<usize> = edges.iter().map(|e| idx(&s(e, "creditor"))).collect();
    let mut states: u128 = 1;
    for (i, a) in amounts.iter().enumerate() {
        let r = if partial[i] { (*a as u128) + 1 } else { 2 };
        states = match states.checked_mul(r) {
            Some(v) if v <= max_states => v,
            _ => return Oracle::TooLarge,
        };
    }
    let cap: Vec<i128> = parties.iter().map(|p| n(p, "max_debit")).collect();
    let bal: Vec<i128> = parties.iter().map(|p| n(p, "balance")).collect();
    let res: Vec<i128> = parties.iter().map(|p| n(p, "reserve")).collect();
    let rec: Vec<i128> = parties.iter().map(|p| n(p, "min_receipt")).collect();

    let m = edges.len();
    let mut x = vec![0i128; m];
    type Candidate = (i128, i128, i128, Vec<i128>, Vec<i128>);
    let mut best: Option<Candidate> = None;
    // odometer over x
    loop {
        // evaluate
        let mut p = vec![0i128; parties.len()];
        for e in 0..m {
            p[deb[e]] += x[e];
            p[cre[e]] -= x[e];
        }
        let ok = (0..parties.len())
            .all(|i| p[i] <= cap[i] && bal[i] - p[i] >= res[i] && (rec[i] == 0 || p[i] <= -rec[i]));
        if ok {
            let w: i128 = (0..m).map(|e| weights[e] * x[e]).sum();
            let d: i128 = x.iter().sum();
            let t: i128 = p.iter().filter(|v| **v > 0).sum();
            let better = match &best {
                None => true,
                Some((bw, bd, bt, _, _)) => (w, d, -t) > (*bw, *bd, -*bt),
            };
            if better {
                best = Some((w, d, t, x.clone(), p.clone()));
            }
        }
        // advance
        let mut i = 0;
        loop {
            if i == m {
                return match best {
                    None => Oracle::Infeasible,
                    Some((w, d, t, x, p)) => Oracle::Optimal(Best {
                        w,
                        d,
                        t,
                        x,
                        net: names.iter().cloned().zip(p).collect(),
                    }),
                };
            }
            if partial[i] {
                if x[i] < amounts[i] {
                    x[i] += 1;
                    break;
                }
                x[i] = 0;
            } else if x[i] == 0 {
                x[i] = amounts[i];
                break;
            } else {
                x[i] = 0;
            }
            i += 1;
        }
    }
}
