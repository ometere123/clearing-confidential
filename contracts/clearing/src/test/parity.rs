//! Cross-language parity: values produced by the independent TypeScript encodings
//! (packages/fixtures/data/contract_vectors.json) must be reproduced byte-for-byte by the contract.
use super::*;
use serde_json::Value;

fn vectors() -> Value {
    let p = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/fixtures/data/contract_vectors.json"
    );
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}
fn at(env: &Env, s: &str) -> Address {
    Address::from_str(env, s)
}

#[test]
fn contract_matches_typescript_encodings() {
    let v = vectors();
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 100;
        l.max_entry_ttl = 6_000_000;
    });
    let token_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let contract_addr = at(&env, v["contract"].as_str().unwrap());
    env.register_at(
        &contract_addr,
        ClearingContract,
        (&token_sac.address(), 1u32, 8u32, 8u32),
    );
    let client = ClearingContractClient::new(&env, &contract_addr);

    // 1. obligation ids: contract-derived == TS-derived
    for o in v["obligations"].as_array().unwrap() {
        let id = client.register(
            &at(&env, o["creditor"].as_str().unwrap()),
            &at(&env, o["debtor"].as_str().unwrap()),
            &unhex(&env, o["ref"].as_str().unwrap()),
            &o["amount"].as_str().unwrap().parse::<i128>().unwrap(),
            &0u64,
            &true,
            &1u32,
            &h32(&env, 0),
        );
        assert_eq!(
            hex::encode(id.to_array()),
            o["id"].as_str().unwrap(),
            "obligation id parity"
        );
    }

    // 2. transfers hash and plan id
    let pl = &v["plan"];
    let mut participants = SVec::new(&env);
    for p in pl["participants"].as_array().unwrap() {
        participants.push_back(Participant {
            address: at(&env, p["address"].as_str().unwrap()),
            expected_policy_version: p["expected_policy_version"].as_u64().unwrap() as u32,
        });
    }
    let mut net = SVec::new(&env);
    for n in pl["expected_net"].as_array().unwrap() {
        net.push_back(n.as_str().unwrap().parse::<i128>().unwrap());
    }
    let th = client.derive_transfers_hash(&participants, &net);
    assert_eq!(
        hex::encode(th.to_array()),
        pl["expected_transfers_hash"].as_str().unwrap(),
        "transfers hash parity (also fixes party ordering semantics)"
    );

    let mut clearings = SVec::new(&env);
    for c in pl["clearings"].as_array().unwrap() {
        clearings.push_back(Clearing {
            id: unhex(&env, c["id"].as_str().unwrap()),
            expected_version: c["expected_version"].as_u64().unwrap() as u32,
            amount: c["amount"].as_str().unwrap().parse().unwrap(),
        });
    }
    let plan = Plan {
        version: 1,
        batch_id: h32(&env, 0),
        token: at(&env, pl["token"].as_str().unwrap()),
        expires_ledger: pl["expires_ledger"].as_u64().unwrap() as u32,
        snapshot_hash: unhex(&env, pl["snapshot_hash"].as_str().unwrap()),
        objective_version: 1,
        cert_hash: unhex(&env, pl["cert_hash"].as_str().unwrap()),
        clearings,
        participants,
        expected_net: net,
        expected_transfers_hash: th,
    };
    assert_eq!(
        hex::encode(client.plan_id(&plan).to_array()),
        pl["batch_id"].as_str().unwrap(),
        "batch id parity"
    );

    // 3. party order used by the TS/Rust solvers equals Soroban Address order
    let sorted: Vec<StdString> = v["parties"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap().to_string())
        .collect();
    let addrs: Vec<Address> = sorted.iter().map(|s| at(&env, s)).collect();
    for w in addrs.windows(2) {
        assert!(
            w[0] < w[1],
            "canonical order must equal Soroban Address order"
        );
    }
}
