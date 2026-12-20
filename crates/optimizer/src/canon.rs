//! Canonical ordering, deterministic encodings and hashes (CERTIFICATE_FORMAT.md §1–3, §9–10).
use crate::model::{Parsed, Snapshot};
use num_bigint::BigInt;
use sha2::{Digest, Sha256};
use std::cmp::Ordering;

pub fn bytes_cmp(a: &[u8], b: &[u8]) -> Ordering {
    a.cmp(b)
}

/// (kind, payload): G -> 0, C -> 1, anything else -> 2 (utf-8).
pub fn party_key(addr: &str) -> (u8, Vec<u8>) {
    match stellar_strkey::Strkey::from_string(addr) {
        Ok(stellar_strkey::Strkey::PublicKeyEd25519(k)) => (0, k.0.to_vec()),
        Ok(stellar_strkey::Strkey::Contract(c)) => (1, c.0.to_vec()),
        _ => (2, addr.as_bytes().to_vec()),
    }
}

pub fn party_cmp(a: &str, b: &str) -> Ordering {
    party_key(a).cmp(&party_key(b))
}

pub fn put_str(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(&(s.len() as u32).to_be_bytes());
    out.extend_from_slice(s.as_bytes());
}

pub fn put_dec(out: &mut Vec<u8>, v: &BigInt) {
    put_str(out, &v.to_string());
}

pub fn sha256(b: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b);
    h.finalize().into()
}

pub fn snapshot_bytes(s: &Snapshot, p: &Parsed) -> Vec<u8> {
    let mut o = Vec::new();
    put_str(&mut o, "CLEARING-SNAPSHOT-V1");
    put_str(&mut o, &s.network);
    put_str(&mut o, &s.contract_id);
    put_str(&mut o, &s.token_id);
    o.extend_from_slice(&s.ledger.to_be_bytes());
    o.extend_from_slice(&s.objective_version.to_be_bytes());
    // policy versions follow canonical party order
    let mut by_addr: Vec<&crate::model::Party> = s.parties.iter().collect();
    by_addr.sort_by(|a, b| party_cmp(&a.address, &b.address));
    o.extend_from_slice(&(p.parties.len() as u32).to_be_bytes());
    for (pp, raw) in p.parties.iter().zip(by_addr.iter()) {
        put_str(&mut o, &pp.address);
        put_dec(&mut o, &pp.balance);
        put_dec(&mut o, &pp.reserve);
        put_dec(&mut o, &pp.max_debit);
        put_dec(&mut o, &pp.min_receipt);
        o.extend_from_slice(&raw.policy_version.to_be_bytes());
    }
    let mut es: Vec<&crate::model::Edge> = s.edges.iter().collect();
    es.sort_by(|a, b| bytes_cmp(a.id.as_bytes(), b.id.as_bytes()));
    o.extend_from_slice(&(es.len() as u32).to_be_bytes());
    for (pe, raw) in p.edges.iter().zip(es.iter()) {
        put_str(&mut o, &pe.id);
        put_str(&mut o, &raw.debtor);
        put_str(&mut o, &raw.creditor);
        put_dec(&mut o, &pe.amount);
        o.extend_from_slice(&raw.version.to_be_bytes());
        o.extend_from_slice(&pe.weight.to_be_bytes());
        o.push(pe.partial_allowed as u8);
    }
    o
}

pub fn snapshot_hash(s: &Snapshot, p: &Parsed) -> [u8; 32] {
    sha256(&snapshot_bytes(s, p))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Transfer {
    pub from: String,
    pub to: String,
    pub amount: String,
}

/// Deterministic two-pointer matching of net payers to net receivers (§9).
/// `net` is in canonical party order.
pub fn transfer_plan(addrs: &[String], net: &[BigInt]) -> Vec<Transfer> {
    use num_traits::{Signed, Zero};
    let mut payers: Vec<(usize, BigInt)> = Vec::new();
    let mut receivers: Vec<(usize, BigInt)> = Vec::new();
    for (i, v) in net.iter().enumerate() {
        if v.is_positive() {
            payers.push((i, v.clone()));
        } else if v.is_negative() {
            receivers.push((i, -v.clone()));
        }
    }
    let (mut i, mut j) = (0, 0);
    let mut out = Vec::new();
    while i < payers.len() && j < receivers.len() {
        let m = std::cmp::min(payers[i].1.clone(), receivers[j].1.clone());
        out.push(Transfer {
            from: addrs[payers[i].0].clone(),
            to: addrs[receivers[j].0].clone(),
            amount: m.to_string(),
        });
        payers[i].1 -= &m;
        receivers[j].1 -= &m;
        if payers[i].1.is_zero() {
            i += 1;
        }
        if receivers[j].1.is_zero() {
            j += 1;
        }
    }
    out
}

pub fn transfers_hash(t: &[Transfer]) -> [u8; 32] {
    let mut o = Vec::new();
    put_str(&mut o, "CLEARING-TRANSFERS-V1");
    o.extend_from_slice(&(t.len() as u32).to_be_bytes());
    for x in t {
        put_str(&mut o, &x.from);
        put_str(&mut o, &x.to);
        put_str(&mut o, &x.amount);
    }
    sha256(&o)
}
