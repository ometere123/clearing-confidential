#![allow(dead_code)]
use clearing_optimizer::{Edge, Party, Snapshot};
use serde_json::Value;

pub struct Rng(pub u64);
impl Rng {
    pub fn next(&mut self) -> u64 {
        // splitmix64
        self.0 = self.0.wrapping_add(0x9E3779B97F4A7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
        z ^ (z >> 31)
    }
    pub fn range(&mut self, lo: u64, hi: u64) -> u64 {
        lo + self.next() % (hi - lo + 1)
    }
    pub fn chance(&mut self, pct: u64) -> bool {
        self.next() % 100 < pct
    }
}

pub fn snapshot(parties: Vec<Party>, edges: Vec<Edge>) -> Snapshot {
    Snapshot {
        network: "Test SDF Network ; September 2015".into(),
        contract_id: "CTEST".into(),
        token_id: "TTEST".into(),
        ledger: 1,
        objective_version: 1,
        parties,
        edges,
    }
}

pub fn party(addr: &str, balance: u64, reserve: u64, max_debit: u64, min_receipt: u64) -> Party {
    Party {
        address: addr.into(),
        balance: balance.to_string(),
        reserve: reserve.to_string(),
        max_debit: max_debit.to_string(),
        min_receipt: min_receipt.to_string(),
        policy_version: 1,
    }
}

pub fn edge(id: &str, d: &str, c: &str, amount: u64, weight: u64, partial: bool) -> Edge {
    Edge {
        id: id.into(),
        debtor: d.into(),
        creditor: c.into(),
        amount: amount.to_string(),
        version: 1,
        weight,
        partial_allowed: partial,
    }
}

/// Convert a planning fixture case (`policies` map form) into a Snapshot.
pub fn from_fixture(case: &Value) -> Snapshot {
    let pol = case["policies"].as_object().unwrap();
    let parties = pol
        .iter()
        .map(|(k, v)| Party {
            address: k.clone(),
            balance: v["balance"].as_str().unwrap().into(),
            reserve: v["reserve"].as_str().unwrap().into(),
            max_debit: v["max_debit"].as_str().unwrap().into(),
            min_receipt: v["min_receipt"].as_str().unwrap().into(),
            policy_version: 1,
        })
        .collect();
    let edges = case["edges"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| Edge {
            id: e["id"].as_str().unwrap().into(),
            debtor: e["debtor"].as_str().unwrap().into(),
            creditor: e["creditor"].as_str().unwrap().into(),
            amount: e["amount"].as_str().unwrap().into(),
            version: 1,
            weight: e["weight"].as_u64().unwrap(),
            partial_allowed: e["partial_allowed"].as_bool().unwrap(),
        })
        .collect();
    snapshot(parties, edges)
}

pub fn random_snapshot(rng: &mut Rng, max_parties: u64, max_edges: u64, max_amt: u64) -> Snapshot {
    let np = rng.range(2, max_parties);
    let ne = rng.range(1, max_edges);
    let names: Vec<String> = (0..np).map(|i| format!("P{i}")).collect();
    let parties = names
        .iter()
        .map(|n| {
            let balance = rng.range(0, 14);
            let reserve = if rng.chance(30) { rng.range(0, 5) } else { 0 };
            let max_debit = if rng.chance(25) { 0 } else { rng.range(0, 12) };
            let min_receipt = if rng.chance(25) { rng.range(1, 4) } else { 0 };
            party(n, balance, reserve, max_debit, min_receipt)
        })
        .collect();
    let mut edges = Vec::new();
    for i in 0..ne {
        let d = rng.range(0, np - 1);
        let mut c = rng.range(0, np - 1);
        if c == d {
            c = (c + 1) % np;
        }
        edges.push(edge(
            &format!("e{i:02}"),
            &names[d as usize],
            &names[c as usize],
            rng.range(1, max_amt),
            rng.range(0, 3),
            !rng.chance(20),
        ));
    }
    snapshot(parties, edges)
}
