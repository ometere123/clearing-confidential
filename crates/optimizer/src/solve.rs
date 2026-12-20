use crate::canon::{self, Transfer};
use crate::certificate::*;
use crate::mcf::{self, Outcome};
use crate::model::{validate_and_parse, Parsed, Snapshot, SolveError, MAX_INDIVISIBLE};
use crate::network::{self, BranchChoice, Compiled};
use num_bigint::BigInt;
use num_traits::{Signed, Zero};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy)]
pub struct SolveLimits {
    pub max_augmentations_per_branch: u64,
}

impl Default for SolveLimits {
    fn default() -> Self {
        SolveLimits {
            max_augmentations_per_branch: 5_000_000,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Discharge {
    pub id: String,
    pub amount: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetPosition {
    pub address: String,
    pub net: String, // positive: net payer, negative: net receiver
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Stats {
    pub branches: usize,
    pub feasible_branches: usize,
    pub augmentations: u64,
    pub nodes: usize,
    pub arcs: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SolveResult {
    /// OPTIMAL | INFEASIBLE | FEASIBLE_ONLY | UNKNOWN
    pub status: String,
    pub snapshot_hash: String,
    pub objective: ObjectiveSpec,
    pub discharge: Vec<Discharge>,
    pub net_positions: Vec<NetPosition>,
    pub transfers: Vec<Transfer>,
    pub transfers_hash: Option<String>,
    #[serde(rename = "W")]
    pub w: Option<String>,
    #[serde(rename = "D")]
    pub d: Option<String>,
    pub cash_moved: Option<String>,
    pub residual: Option<String>,
    pub certificate: Option<ResultCertificate>,
    pub certificate_hash: Option<String>,
    /// For FEASIBLE_ONLY: upper bounds from the relaxation (all indivisible edges divisible).
    pub bound_relaxed: Option<RelaxedBound>,
    pub message: Option<String>,
    pub stats: Stats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelaxedBound {
    #[serde(rename = "W")]
    pub w: String,
    #[serde(rename = "D")]
    pub d: String,
}

struct BranchSolution {
    certificate: BranchCertificate,
    cost: BigInt,
    flows: Vec<BigInt>,
    w: BigInt,
    d: BigInt,
}

fn objective_spec(c: &Compiled) -> ObjectiveSpec {
    ObjectiveSpec {
        version: 1,
        k1: c.k1.to_string(),
        k2: c.k2.to_string(),
        a: c.a.to_string(),
    }
}

pub fn totals(p: &Parsed, c: &Compiled, flows: &[BigInt]) -> (BigInt, BigInt, BigInt, BigInt) {
    let mut w = BigInt::zero();
    let mut d = BigInt::zero();
    for (i, e) in p.edges.iter().enumerate() {
        w += &flows[i] * BigInt::from(e.weight);
        d += &flows[i];
    }
    let mut t = BigInt::zero();
    let mut cost = BigInt::zero();
    for (i, a) in c.arcs.iter().enumerate() {
        cost += &a.cost * &flows[i];
    }
    for i in 0..p.parties.len() {
        t += &flows[network::arc_flow_index_payment(c.n_edges, i)];
    }
    (w, d, t, cost)
}

fn party_witness(p: &Parsed, w: network::Witness) -> Witness {
    match w {
        network::Witness::EmptyInterval(i) => Witness::EmptyInterval {
            party: p.parties[i].address.clone(),
        },
        network::Witness::Hoffman(nodes) => Witness::HoffmanCut { nodes },
    }
}

#[allow(clippy::large_enum_variant)] // short-lived value returned once per branch; boxing would only add allocation
enum BranchOutcome {
    Feasible(BranchSolution, u64),
    Infeasible(Witness),
    Limit,
}

fn solve_branch(
    p: &Parsed,
    snap_hash_hex: &str,
    choices: &[BranchChoice],
    indivisible: &[String],
    limits: &SolveLimits,
) -> (BranchOutcome, usize, usize) {
    let c = match network::compile(p, choices) {
        Ok(c) => c,
        Err(w) => return (BranchOutcome::Infeasible(party_witness(p, w)), 0, 0),
    };
    let (nn, na) = (c.n_nodes, c.arcs.len());
    match mcf::min_cost_circulation(c.n_nodes, &c.arcs, limits.max_augmentations_per_branch) {
        Outcome::Infeasible { set } => {
            debug_assert!(
                network::hoffman_violated(&c, &set),
                "witness must violate Hoffman"
            );
            (
                BranchOutcome::Infeasible(Witness::HoffmanCut { nodes: set }),
                nn,
                na,
            )
        }
        Outcome::Limit { .. } => (BranchOutcome::Limit, nn, na),
        Outcome::Optimal {
            flow,
            potentials,
            augmentations,
        } => {
            let (w, d, t, cost) = totals(p, &c, &flow);
            let branch: Vec<BranchEntry> = indivisible
                .iter()
                .zip(choices.iter())
                .map(|(id, ch)| BranchEntry {
                    edge_id: id.clone(),
                    take: matches!(ch, BranchChoice::Take(true)) as u8,
                })
                .collect();
            let cert = BranchCertificate {
                kind: "CIRCULATION_OPTIMAL".into(),
                version: 1,
                snapshot_hash: snap_hash_hex.to_string(),
                objective: objective_spec(&c),
                branch,
                flows: flow.iter().map(|f| f.to_string()).collect(),
                potentials: potentials.iter().map(|f| f.to_string()).collect(),
                claimed: Claimed {
                    w: w.to_string(),
                    d: d.to_string(),
                    t: t.to_string(),
                    cost: cost.to_string(),
                },
            };
            (
                BranchOutcome::Feasible(
                    BranchSolution {
                        certificate: cert,
                        cost,
                        flows: flow,
                        w,
                        d,
                    },
                    augmentations,
                ),
                nn,
                na,
            )
        }
    }
}

pub fn solve(snapshot: &Snapshot, limits: &SolveLimits) -> Result<SolveResult, SolveError> {
    let p = validate_and_parse(snapshot)?;
    let snap_hash = hex::encode(canon::snapshot_hash(snapshot, &p));
    let indivisible: Vec<String> = p
        .edges
        .iter()
        .filter(|e| !e.partial_allowed)
        .map(|e| e.id.clone())
        .collect();
    let k = indivisible.len();
    let base_obj = {
        let (k1, k2) = network::objective_constants(&p.total);
        ObjectiveSpec {
            version: 1,
            k1: k1.to_string(),
            k2: k2.to_string(),
            a: p.total.to_string(),
        }
    };
    let addrs: Vec<String> = p.parties.iter().map(|x| x.address.clone()).collect();
    let mut stats = Stats {
        branches: 0,
        feasible_branches: 0,
        augmentations: 0,
        nodes: 0,
        arcs: 0,
    };

    let mut empty = SolveResult {
        status: "UNKNOWN".into(),
        snapshot_hash: snap_hash.clone(),
        objective: base_obj.clone(),
        discharge: vec![],
        net_positions: vec![],
        transfers: vec![],
        transfers_hash: None,
        w: None,
        d: None,
        cash_moved: None,
        residual: None,
        certificate: None,
        certificate_hash: None,
        bound_relaxed: None,
        message: None,
        stats: stats.clone(),
    };

    if k > MAX_INDIVISIBLE {
        return Ok(feasible_only(
            &p,
            &snap_hash,
            &indivisible,
            &addrs,
            limits,
            empty,
            base_obj,
        ));
    }

    let mut branches: Vec<BranchResult> = Vec::with_capacity(1 << k);
    let mut best: Option<(usize, BigInt)> = None;
    let mut best_sol: Option<BranchSolution> = None;
    let mut limit_hit = false;
    for idx in 0..(1usize << k) {
        // first indivisible edge is the most significant bit
        let assignment: Vec<u8> = (0..k).map(|j| ((idx >> (k - 1 - j)) & 1) as u8).collect();
        let choices: Vec<BranchChoice> = assignment
            .iter()
            .map(|&b| BranchChoice::Take(b == 1))
            .collect();
        let (out, nn, na) = solve_branch(&p, &snap_hash, &choices, &indivisible, limits);
        stats.nodes = nn.max(stats.nodes);
        stats.arcs = na.max(stats.arcs);
        stats.branches += 1;
        match out {
            BranchOutcome::Feasible(sol, augs) => {
                stats.feasible_branches += 1;
                stats.augmentations += augs;
                let better = match &best {
                    None => true,
                    Some((_, bc)) => sol.cost < *bc,
                };
                branches.push(BranchResult {
                    assignment,
                    status: "FEASIBLE".into(),
                    certificate: Some(sol.certificate.clone()),
                    witness: None,
                });
                if better {
                    best = Some((idx, sol.cost.clone()));
                    best_sol = Some(sol);
                }
            }
            BranchOutcome::Infeasible(w) => {
                branches.push(BranchResult {
                    assignment,
                    status: "INFEASIBLE".into(),
                    certificate: None,
                    witness: Some(w),
                });
            }
            BranchOutcome::Limit => {
                limit_hit = true;
                break;
            }
        }
    }
    empty.stats = stats.clone();
    if limit_hit {
        empty.message = Some("resource limit reached before all branches were decided; no optimality or infeasibility claim".into());
        return Ok(empty);
    }
    let status = if best.is_some() {
        "OPTIMAL"
    } else {
        "INFEASIBLE"
    };
    let cert = ResultCertificate {
        kind: "CLEARING_RESULT".into(),
        version: 1,
        snapshot_hash: snap_hash.clone(),
        objective: base_obj.clone(),
        status: status.into(),
        branches,
        best: best.as_ref().map(|b| b.0),
    };
    let ch = hex::encode(cert_hash(&cert));
    let mut res = empty;
    res.status = status.into();
    res.certificate_hash = Some(ch);
    if let Some(sol) = best_sol {
        fill_plan(&mut res, &p, &addrs, &sol.flows, &sol.w, &sol.d);
    }
    res.certificate = Some(cert);
    Ok(res)
}

fn fill_plan(
    res: &mut SolveResult,
    p: &Parsed,
    addrs: &[String],
    flows: &[BigInt],
    w: &BigInt,
    d: &BigInt,
) {
    let mut net = vec![BigInt::zero(); p.parties.len()];
    for (i, e) in p.edges.iter().enumerate() {
        net[e.debtor] += &flows[i];
        net[e.creditor] -= &flows[i];
    }
    res.discharge = p
        .edges
        .iter()
        .enumerate()
        .map(|(i, e)| Discharge {
            id: e.id.clone(),
            amount: flows[i].to_string(),
        })
        .collect();
    res.net_positions = addrs
        .iter()
        .zip(net.iter())
        .map(|(a, n)| NetPosition {
            address: a.clone(),
            net: n.to_string(),
        })
        .collect();
    let transfers = canon::transfer_plan(addrs, &net);
    let cash: BigInt = net
        .iter()
        .filter(|v| v.is_positive())
        .fold(BigInt::zero(), |a, v| a + v);
    res.transfers_hash = Some(hex::encode(canon::transfers_hash(&transfers)));
    res.transfers = transfers;
    res.w = Some(w.to_string());
    res.d = Some(d.to_string());
    res.cash_moved = Some(cash.to_string());
    res.residual = Some((&p.total - d).to_string());
}

/// More than MAX_INDIVISIBLE all-or-nothing edges: no exact enumeration. Return a feasible plan
/// (greedy flips by weight) if one exists, labelled FEASIBLE_ONLY with the relaxation bound.
fn feasible_only(
    p: &Parsed,
    snap_hash: &str,
    indivisible: &[String],
    addrs: &[String],
    limits: &SolveLimits,
    mut res: SolveResult,
    obj: ObjectiveSpec,
) -> SolveResult {
    res.objective = obj;
    let k = indivisible.len();
    // relaxation bound
    let relaxed: Vec<BranchChoice> = vec![BranchChoice::Relaxed; k];
    if let Ok(c) = network::compile(p, &relaxed) {
        if let Outcome::Optimal { flow, .. } =
            mcf::min_cost_circulation(c.n_nodes, &c.arcs, limits.max_augmentations_per_branch)
        {
            let (w, d, _, _) = totals(p, &c, &flow);
            res.bound_relaxed = Some(RelaxedBound {
                w: w.to_string(),
                d: d.to_string(),
            });
        }
    }
    let mut take = vec![false; k];
    let mk = |t: &Vec<bool>| t.iter().map(|&b| BranchChoice::Take(b)).collect::<Vec<_>>();
    let (first, _, _) = solve_branch(p, snap_hash, &mk(&take), indivisible, limits);
    let mut cur = match first {
        BranchOutcome::Feasible(s, _) => s,
        _ => {
            res.message = Some(format!(
                "{k} all-or-nothing obligations exceed the exact enumeration limit ({MAX_INDIVISIBLE}); not even the empty selection is provably feasible. Split the scope."
            ));
            return res;
        }
    };
    // greedy: try to switch indivisible edges on by descending weight*amount
    let mut order: Vec<usize> = (0..k).collect();
    let idx_of: Vec<usize> = p
        .edges
        .iter()
        .enumerate()
        .filter(|(_, e)| !e.partial_allowed)
        .map(|(i, _)| i)
        .collect();
    order.sort_by(|&a, &b| {
        let ea = &p.edges[idx_of[a]];
        let eb = &p.edges[idx_of[b]];
        (BigInt::from(eb.weight) * &eb.amount)
            .cmp(&(BigInt::from(ea.weight) * &ea.amount))
            .then(a.cmp(&b))
    });
    for j in order {
        take[j] = true;
        if let (BranchOutcome::Feasible(s, _), _, _) =
            solve_branch(p, snap_hash, &mk(&take), indivisible, limits)
        {
            if s.cost < cur.cost {
                cur = s;
                continue;
            }
        }
        take[j] = false;
    }
    fill_plan(&mut res, p, addrs, &cur.flows, &cur.w, &cur.d);
    res.status = "FEASIBLE_ONLY".into();
    res.message = Some(format!(
        "{k} all-or-nothing obligations exceed the exact enumeration limit ({MAX_INDIVISIBLE}); plan satisfies all constraints but optimality is NOT claimed. Compare with bound_relaxed or split the scope."
    ));
    res
}
