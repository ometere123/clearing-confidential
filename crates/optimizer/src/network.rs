//! Network compilation (CERTIFICATE_FORMAT.md §4–5).
use crate::model::Parsed;
use num_bigint::BigInt;
use num_traits::{One, Signed, Zero};

#[derive(Debug, Clone)]
pub struct Arc {
    pub from: usize,
    pub to: usize,
    pub lo: BigInt,
    pub hi: BigInt,
    pub cost: BigInt,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BranchChoice {
    Take(bool),
    /// Treat an indivisible edge as divisible (relaxation, used only for bounds).
    Relaxed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Witness {
    EmptyInterval(usize), // party index (0-based)
    Hoffman(Vec<usize>),  // node indices (0 = root)
}

#[derive(Debug, Clone)]
pub struct Compiled {
    pub n_nodes: usize,
    pub arcs: Vec<Arc>,
    pub n_edges: usize,
    pub k1: BigInt,
    pub k2: BigInt,
    pub a: BigInt,
}

pub fn objective_constants(a: &BigInt) -> (BigInt, BigInt) {
    let k2 = a + BigInt::one();
    let k1 = &k2 * &k2;
    (k1, k2)
}

/// `choices` has one entry per indivisible edge, in edge-id order.
pub fn compile(p: &Parsed, choices: &[BranchChoice]) -> Result<Compiled, Witness> {
    let (k1, k2) = objective_constants(&p.total);
    let n = p.parties.len();
    let mut arcs: Vec<Arc> = Vec::with_capacity(p.edges.len() + 2 * n);
    let mut ci = 0usize;
    let mut incoming_hi = vec![BigInt::zero(); n];
    for e in &p.edges {
        let (lo, hi) = if e.partial_allowed {
            (BigInt::zero(), e.amount.clone())
        } else {
            let c = choices[ci];
            ci += 1;
            match c {
                BranchChoice::Take(true) => (e.amount.clone(), e.amount.clone()),
                BranchChoice::Take(false) => (BigInt::zero(), BigInt::zero()),
                BranchChoice::Relaxed => (BigInt::zero(), e.amount.clone()),
            }
        };
        incoming_hi[e.creditor] += &hi;
        let cost = -(&k1 * BigInt::from(e.weight) + &k2);
        arcs.push(Arc {
            from: e.debtor + 1,
            to: e.creditor + 1,
            lo,
            hi,
            cost,
        });
    }
    debug_assert_eq!(ci, choices.len());
    for (i, party) in p.parties.iter().enumerate() {
        let mut u = party.max_debit.clone();
        let cap_by_balance = &party.balance - &party.reserve;
        if cap_by_balance < u {
            u = cap_by_balance;
        }
        if party.min_receipt.is_positive() {
            let m = -party.min_receipt.clone();
            if m < u {
                u = m;
            }
        }
        let l = -incoming_hi[i].clone();
        if l > u {
            return Err(Witness::EmptyInterval(i));
        }
        let zero = BigInt::zero();
        let pay_lo = std::cmp::max(zero.clone(), l.clone());
        let pay_hi = std::cmp::max(zero.clone(), u.clone());
        let rec_lo = std::cmp::max(zero.clone(), -u.clone());
        let rec_hi = std::cmp::max(zero.clone(), -l.clone());
        arcs.push(Arc {
            from: 0,
            to: i + 1,
            lo: pay_lo,
            hi: pay_hi,
            cost: BigInt::one(),
        });
        arcs.push(Arc {
            from: i + 1,
            to: 0,
            lo: rec_lo,
            hi: rec_hi,
            cost: BigInt::zero(),
        });
    }
    Ok(Compiled {
        n_nodes: n + 1,
        arcs,
        n_edges: p.edges.len(),
        k1,
        k2,
        a: p.total.clone(),
    })
}

/// Hoffman violation: sum lo over arcs entering S exceeds sum hi over arcs leaving S.
pub fn hoffman_violated(c: &Compiled, set: &[usize]) -> bool {
    let mut inside = vec![false; c.n_nodes];
    for &v in set {
        if v < c.n_nodes {
            inside[v] = true;
        }
    }
    let mut enter = BigInt::zero();
    let mut leave = BigInt::zero();
    for a in &c.arcs {
        match (inside[a.from], inside[a.to]) {
            (false, true) => enter += &a.lo,
            (true, false) => leave += &a.hi,
            _ => {}
        }
    }
    enter > leave
}

pub fn arc_flow_index_payment(n_edges: usize, party: usize) -> usize {
    n_edges + 2 * party
}
pub fn arc_flow_index_receipt(n_edges: usize, party: usize) -> usize {
    n_edges + 2 * party + 1
}
