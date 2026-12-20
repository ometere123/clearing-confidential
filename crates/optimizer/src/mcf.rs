//! Exact min-cost circulation with lower bounds and negative costs.
//!
//! Method: saturate every negative-cost arc (flow = hi), put every other arc at its lower bound.
//! All residual arcs then have non-negative cost under potentials 0. The resulting node
//! imbalances are routed with successive shortest paths (Dijkstra, multi-source, reduced costs).
//! Each augmentation pushes the bottleneck amount. Complexity: O(A·m log n) for A augmentations;
//! A is bounded by the number of distinct bottlenecks in practice and is measured in benchmarks.
//! When no deficit is reachable the reachable set is a Hoffman cut proving infeasibility.
use crate::network::Arc;
use num_bigint::BigInt;
use num_traits::{Signed, Zero};
use std::cmp::Reverse;
use std::collections::BinaryHeap;

#[derive(Debug, Clone)]
pub enum Outcome {
    Optimal {
        flow: Vec<BigInt>,
        potentials: Vec<BigInt>,
        augmentations: u64,
    },
    Infeasible {
        set: Vec<usize>,
    },
    Limit {
        augmentations: u64,
    },
}

pub fn min_cost_circulation(n: usize, arcs: &[Arc], max_augmentations: u64) -> Outcome {
    let m = arcs.len();
    let mut to = vec![0usize; 2 * m];
    let mut cap: Vec<BigInt> = vec![BigInt::zero(); 2 * m];
    let mut cost: Vec<BigInt> = vec![BigInt::zero(); 2 * m];
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut excess = vec![BigInt::zero(); n];
    for (i, a) in arcs.iter().enumerate() {
        let f0 = if a.cost.is_negative() {
            a.hi.clone()
        } else {
            a.lo.clone()
        };
        to[2 * i] = a.to;
        to[2 * i + 1] = a.from;
        cap[2 * i] = &a.hi - &f0;
        cap[2 * i + 1] = &f0 - &a.lo;
        cost[2 * i] = a.cost.clone();
        cost[2 * i + 1] = -a.cost.clone();
        adj[a.from].push(2 * i);
        adj[a.to].push(2 * i + 1);
        excess[a.to] += &f0;
        excess[a.from] -= &f0;
    }
    let mut pot = vec![BigInt::zero(); n];
    let mut augs: u64 = 0;
    loop {
        let sources: Vec<usize> = (0..n).filter(|&v| excess[v].is_positive()).collect();
        if sources.is_empty() {
            break;
        }
        if augs >= max_augmentations {
            return Outcome::Limit {
                augmentations: augs,
            };
        }
        let mut dist: Vec<Option<BigInt>> = vec![None; n];
        let mut prev = vec![usize::MAX; n];
        let mut heap: BinaryHeap<Reverse<(BigInt, usize)>> = BinaryHeap::new();
        for &s in &sources {
            dist[s] = Some(BigInt::zero());
            heap.push(Reverse((BigInt::zero(), s)));
        }
        let mut target: Option<(usize, BigInt)> = None;
        while let Some(Reverse((d, u))) = heap.pop() {
            if let Some(du) = &dist[u] {
                if d > *du {
                    continue;
                }
            }
            if excess[u].is_negative() {
                target = Some((u, d));
                break;
            }
            for &e in &adj[u] {
                if !cap[e].is_positive() {
                    continue;
                }
                let v = to[e];
                let rc = &cost[e] + &pot[u] - &pot[v];
                debug_assert!(!rc.is_negative(), "negative reduced cost");
                let nd = &d + rc;
                let better = match &dist[v] {
                    None => true,
                    Some(dv) => nd < *dv,
                };
                if better {
                    dist[v] = Some(nd.clone());
                    prev[v] = e;
                    heap.push(Reverse((nd, v)));
                }
            }
        }
        let (t, dt) = match target {
            Some(x) => x,
            None => {
                // No deficit reachable: Hoffman cut = nodes reachable from all surplus nodes.
                let mut seen = vec![false; n];
                let mut stack = sources.clone();
                for &s in &sources {
                    seen[s] = true;
                }
                while let Some(u) = stack.pop() {
                    for &e in &adj[u] {
                        if cap[e].is_positive() && !seen[to[e]] {
                            seen[to[e]] = true;
                            stack.push(to[e]);
                        }
                    }
                }
                return Outcome::Infeasible {
                    set: (0..n).filter(|&v| seen[v]).collect(),
                };
            }
        };
        for v in 0..n {
            let add = match &dist[v] {
                Some(d) if *d < dt => d.clone(),
                _ => dt.clone(),
            };
            pot[v] += add;
        }
        // Walk back to the source.
        let mut path = Vec::new();
        let mut v = t;
        while prev[v] != usize::MAX {
            let e = prev[v];
            path.push(e);
            v = to[e ^ 1];
        }
        let s = v;
        let mut b = std::cmp::min(excess[s].clone(), -excess[t].clone());
        for &e in &path {
            if cap[e] < b {
                b = cap[e].clone();
            }
        }
        debug_assert!(b.is_positive());
        for &e in &path {
            cap[e] -= &b;
            cap[e ^ 1] += &b;
        }
        excess[s] -= &b;
        excess[t] += &b;
        augs += 1;
    }
    let flow: Vec<BigInt> = (0..m).map(|i| &arcs[i].lo + &cap[2 * i + 1]).collect();
    Outcome::Optimal {
        flow,
        potentials: pot,
        augmentations: augs,
    }
}
