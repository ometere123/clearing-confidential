use num_bigint::BigInt;
use num_traits::{Signed, Zero};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const MAX_AMOUNT_BITS: u64 = 120;
pub const MAX_TOTAL_BITS: u64 = 100;
pub const MAX_WEIGHT: u64 = 1_000_000;
pub const MAX_INDIVISIBLE: usize = 8;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Party {
    pub address: String,
    pub balance: String,
    pub reserve: String,
    pub max_debit: String,
    pub min_receipt: String,
    pub policy_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Edge {
    pub id: String,
    pub debtor: String,
    pub creditor: String,
    pub amount: String,
    pub version: u64,
    pub weight: u64,
    pub partial_allowed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Snapshot {
    pub network: String,
    pub contract_id: String,
    pub token_id: String,
    pub ledger: u64,
    pub objective_version: u32,
    pub parties: Vec<Party>,
    pub edges: Vec<Edge>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SolveError {
    Invalid(String),
}

impl std::fmt::Display for SolveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SolveError::Invalid(m) => write!(f, "INVALID_SNAPSHOT: {m}"),
        }
    }
}

impl std::error::Error for SolveError {}

/// Strict canonical decimal parser: digits only, no sign, no leading zeros, no whitespace.
pub fn parse_amount(field: &str, s: &str) -> Result<BigInt, SolveError> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err(SolveError::Invalid(format!(
            "{field}: not a canonical non-negative integer"
        )));
    }
    if s.len() > 1 && s.starts_with('0') {
        return Err(SolveError::Invalid(format!("{field}: leading zeros")));
    }
    let v: BigInt = s
        .parse()
        .map_err(|_| SolveError::Invalid(format!("{field}: parse failure")))?;
    if v.bits() > MAX_AMOUNT_BITS {
        return Err(SolveError::Invalid(format!(
            "{field}: exceeds 2^{MAX_AMOUNT_BITS}"
        )));
    }
    Ok(v)
}

/// Parsed, validated numeric view of a snapshot (parties/edges in canonical order).
#[derive(Debug, Clone)]
pub struct Parsed {
    pub parties: Vec<ParsedParty>,
    pub edges: Vec<ParsedEdge>,
    pub total: BigInt,
}

#[derive(Debug, Clone)]
pub struct ParsedParty {
    pub address: String,
    pub balance: BigInt,
    pub reserve: BigInt,
    pub max_debit: BigInt,
    pub min_receipt: BigInt,
}

#[derive(Debug, Clone)]
pub struct ParsedEdge {
    pub id: String,
    pub debtor: usize,   // index into parties (0-based)
    pub creditor: usize, // index into parties (0-based)
    pub amount: BigInt,
    pub weight: u64,
    pub partial_allowed: bool,
}

pub fn validate_and_parse(s: &Snapshot) -> Result<Parsed, SolveError> {
    use crate::canon::{bytes_cmp, party_cmp};
    let mut parties = s.parties.clone();
    parties.sort_by(|a, b| party_cmp(&a.address, &b.address));
    for w in parties.windows(2) {
        if w[0].address == w[1].address {
            return Err(SolveError::Invalid(format!(
                "duplicate party {}",
                w[0].address
            )));
        }
    }
    let mut pp = Vec::with_capacity(parties.len());
    for p in &parties {
        pp.push(ParsedParty {
            address: p.address.clone(),
            balance: parse_amount("balance", &p.balance)?,
            reserve: parse_amount("reserve", &p.reserve)?,
            max_debit: parse_amount("max_debit", &p.max_debit)?,
            min_receipt: parse_amount("min_receipt", &p.min_receipt)?,
        });
    }
    let mut edges = s.edges.clone();
    edges.sort_by(|a, b| bytes_cmp(a.id.as_bytes(), b.id.as_bytes()));
    let mut seen = BTreeSet::new();
    let mut pe = Vec::with_capacity(edges.len());
    let mut total = BigInt::zero();
    for e in &edges {
        if !seen.insert(e.id.clone()) {
            return Err(SolveError::Invalid(format!("duplicate edge id {}", e.id)));
        }
        if e.debtor == e.creditor {
            return Err(SolveError::Invalid(format!(
                "edge {} is a self obligation",
                e.id
            )));
        }
        if e.weight > MAX_WEIGHT {
            return Err(SolveError::Invalid(format!(
                "edge {} weight exceeds {MAX_WEIGHT}",
                e.id
            )));
        }
        let amount = parse_amount("amount", &e.amount)?;
        if !amount.is_positive() {
            return Err(SolveError::Invalid(format!(
                "edge {} amount must be positive",
                e.id
            )));
        }
        let find = |addr: &str| {
            parties
                .binary_search_by(|p| party_cmp(&p.address, addr))
                .map_err(|_| {
                    SolveError::Invalid(format!(
                        "edge {} references party {addr} with no policy",
                        e.id
                    ))
                })
        };
        let debtor = find(&e.debtor)?;
        let creditor = find(&e.creditor)?;
        total += &amount;
        pe.push(ParsedEdge {
            id: e.id.clone(),
            debtor,
            creditor,
            amount,
            weight: e.weight,
            partial_allowed: e.partial_allowed,
        });
    }
    if total.bits() > MAX_TOTAL_BITS {
        return Err(SolveError::Invalid(format!(
            "total obligations exceed 2^{MAX_TOTAL_BITS}"
        )));
    }
    Ok(Parsed {
        parties: pp,
        edges: pe,
        total,
    })
}
