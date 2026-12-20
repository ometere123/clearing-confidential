//! Certificate wire types (CERTIFICATE_FORMAT.md §6–8, §10).
use crate::canon::{put_dec, put_str, sha256};
use num_bigint::BigInt;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ObjectiveSpec {
    pub version: u32,
    #[serde(rename = "K1")]
    pub k1: String,
    #[serde(rename = "K2")]
    pub k2: String,
    #[serde(rename = "A")]
    pub a: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BranchEntry {
    pub edge_id: String,
    pub take: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Claimed {
    #[serde(rename = "W")]
    pub w: String,
    #[serde(rename = "D")]
    pub d: String,
    pub t: String,
    pub cost: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BranchCertificate {
    pub kind: String,
    pub version: u32,
    pub snapshot_hash: String,
    pub objective: ObjectiveSpec,
    pub branch: Vec<BranchEntry>,
    pub flows: Vec<String>,
    pub potentials: Vec<String>,
    pub claimed: Claimed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind")]
pub enum Witness {
    #[serde(rename = "EMPTY_INTERVAL")]
    EmptyInterval { party: String },
    #[serde(rename = "HOFFMAN_CUT")]
    HoffmanCut { nodes: Vec<usize> },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BranchResult {
    pub assignment: Vec<u8>,
    pub status: String, // FEASIBLE | INFEASIBLE
    #[serde(skip_serializing_if = "Option::is_none")]
    pub certificate: Option<BranchCertificate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub witness: Option<Witness>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ResultCertificate {
    pub kind: String,
    pub version: u32,
    pub snapshot_hash: String,
    pub objective: ObjectiveSpec,
    pub status: String, // OPTIMAL | INFEASIBLE
    pub branches: Vec<BranchResult>,
    pub best: Option<usize>,
}

pub fn signed_dec(out: &mut Vec<u8>, v: &BigInt) {
    put_dec(out, v);
}

/// §10
pub fn cert_hash(c: &ResultCertificate) -> [u8; 32] {
    let mut o = Vec::new();
    put_str(&mut o, "CLEARING-CERT-V1");
    o.extend_from_slice(&hex::decode(&c.snapshot_hash).expect("hex"));
    o.extend_from_slice(&(c.branches.len() as u32).to_be_bytes());
    for (i, b) in c.branches.iter().enumerate() {
        o.extend_from_slice(&(i as u32).to_be_bytes());
        match (&b.certificate, b.status.as_str()) {
            (Some(bc), "FEASIBLE") => {
                o.push(1);
                put_str(&mut o, &bc.claimed.cost);
                o.extend_from_slice(&(bc.flows.len() as u32).to_be_bytes());
                for f in &bc.flows {
                    put_str(&mut o, f);
                }
                o.extend_from_slice(&(bc.potentials.len() as u32).to_be_bytes());
                for p in &bc.potentials {
                    put_str(&mut o, p);
                }
            }
            _ => o.push(0),
        }
    }
    let best = c.best.map(|b| b as u32).unwrap_or(0xFFFF_FFFF);
    o.extend_from_slice(&best.to_be_bytes());
    sha256(&o)
}
