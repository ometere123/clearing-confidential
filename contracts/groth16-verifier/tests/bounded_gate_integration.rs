use clearing_confidential_groth16_verifier::Groth16Verifier;
use clearing_confidential_proof_gate::{
    Bn254Groth16Proof, BoundedOutputState, ConfidentialProofGate, ConfidentialProofGateClient,
};
use clearing_confidential_round::{ConfidentialRound, ConfidentialRoundClient, ParticipantPolicy};
use soroban_sdk::{testutils::Ledger as _, Address, BytesN, Env, Vec};
use std::{env, path::PathBuf};

fn repeated(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

fn small_scalar(env: &Env, value: u8) -> BytesN<32> {
    let mut bytes = [0; 32];
    bytes[31] = value;
    BytesN::from_array(env, &bytes)
}

fn fixture_file(name: &str) -> PathBuf {
    PathBuf::from(env::var_os("VERIFIER_PROOF_FIXTURE_DIR").expect("integration fixture directory"))
        .join(name)
}

fn load_proof(env: &Env) -> Bn254Groth16Proof {
    let raw = std::fs::read(fixture_file("valid-proof.bin")).expect("read bounded proof");
    Bn254Groth16Proof {
        a: BytesN::from_array(env, raw[0..64].try_into().unwrap()),
        b: BytesN::from_array(env, raw[64..192].try_into().unwrap()),
        c: BytesN::from_array(env, raw[192..256].try_into().unwrap()),
    }
}

fn load_inputs(env: &Env) -> Vec<BytesN<32>> {
    let raw = std::fs::read(fixture_file("public-inputs.bin")).expect("read bounded public inputs");
    assert_eq!(raw.len(), 18 * 32);
    let mut inputs = Vec::new(env);
    let (chunks, remainder) = raw.as_chunks::<32>();
    assert!(remainder.is_empty());
    for chunk in chunks {
        inputs.push_back(BytesN::from_array(env, chunk));
    }
    inputs
}

#[test]
fn bounded_context_proof_passes_the_real_verifier_through_the_state_gate() {
    if env::var("VERIFIER_RESOURCE_BENCH").as_deref() != Ok("netting-dual-inventory-output-18") {
        return;
    }
    let env = Env::default();
    env.ledger().set_network_id([0; 32]);
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number = 100;
        ledger.min_persistent_entry_ttl = 100;
        ledger.max_entry_ttl = 6_000_000;
    });
    let gate_address = Address::from_str(
        &env,
        "CDGDQ47CLFVMFHUPZSSVOQPZOULT5U6TU3ZSM26SKHDJ7QXZ5SFUCBAT",
    );
    let verifier_address = Address::from_str(
        &env,
        "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR",
    );
    let inventory_address = Address::from_str(
        &env,
        "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J",
    );
    env.register_at(&verifier_address, Groth16Verifier, ());
    let inventory_address = env.register_at(&inventory_address, ConfidentialRound, (4u32,));
    let gate = env.register_at(
        &gate_address,
        ConfidentialProofGate,
        (verifier_address, inventory_address.clone()),
    );
    let gate_client = ConfidentialProofGateClient::new(&env, &gate);
    let inventory_client = ConfidentialRoundClient::new(&env, &inventory_address);
    let participant_strings = [
        "GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H",
        "GABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEJXA",
        "GABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQHGPC",
    ];
    let participants = participant_strings.map(|value| Address::from_str(&env, value));
    let gate_round_id = repeated(&env, 0xab);
    let inventory_round_id = repeated(&env, 0xcd);
    let public_inputs = load_inputs(&env);
    let mut policies = Vec::new(&env);
    for (index, address) in participants.iter().enumerate() {
        policies.push_back(ParticipantPolicy {
            address: address.clone(),
            version: (index + 1) as u32,
            commitment: public_inputs.get(9 + index as u32).unwrap(),
        });
    }
    inventory_client
        .mock_all_auths()
        .open_round(&inventory_round_id, &policies, &500);
    let parties = [
        (participants[0].clone(), participants[1].clone()),
        (participants[1].clone(), participants[2].clone()),
        (participants[2].clone(), participants[0].clone()),
        (participants[0].clone(), participants[1].clone()),
    ];
    for (index, (debtor, creditor)) in parties.iter().enumerate() {
        let id = small_scalar(&env, (index + 1) as u8);
        inventory_client.mock_all_auths().register_obligation(
            &inventory_round_id,
            &id,
            debtor,
            creditor,
            &public_inputs.get(5 + index as u32).unwrap(),
            &repeated(&env, (40 + index) as u8),
        );
        inventory_client
            .mock_all_auths()
            .accept_obligation(&inventory_round_id, &id, &1);
    }
    let roots = inventory_client.preview_roots(&inventory_round_id);
    inventory_client.mock_all_auths().seal_round(
        &inventory_round_id,
        &roots.inventory_root,
        &roots.accepted_root,
    );
    let accepted_records = inventory_client.get_inventory_page(&inventory_round_id, &0, &4);
    for record in accepted_records.iter() {
        inventory_client.mock_all_auths().attest_accepted_opening(
            &inventory_round_id,
            &record.id,
            &record.version,
            &record.commitment,
            &record.ciphertext_hash,
        );
    }
    inventory_client
        .mock_all_auths()
        .seal_opening_v2_bounded4(&inventory_round_id, &roots.inventory_root);
    let domain = gate_client
        .mock_all_auths()
        .open_bounded_output_round(&gate_round_id, &inventory_round_id);
    assert_eq!(domain, public_inputs.get(0).unwrap());

    let proof = load_proof(&env);
    let mut altered = public_inputs.clone();
    altered.set(17, small_scalar(&env, 16));
    assert_eq!(
        gate_client
            .mock_all_auths()
            .try_verify_bounded_output_round(&gate_round_id, &proof, &altered)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        clearing_confidential_proof_gate::Error::InvalidProof
    );
    assert_eq!(
        gate_client.get_bounded_output_round(&gate_round_id).state,
        BoundedOutputState::Open
    );

    let malformed_proof = Bn254Groth16Proof {
        a: BytesN::from_array(&env, &[0xff; 64]),
        b: proof.b.clone(),
        c: proof.c.clone(),
    };
    assert_eq!(
        gate_client
            .mock_all_auths()
            .try_verify_bounded_output_round(&gate_round_id, &malformed_proof, &public_inputs)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        clearing_confidential_proof_gate::Error::InvalidProof
    );
    assert_eq!(
        gate_client.get_bounded_output_round(&gate_round_id).state,
        BoundedOutputState::Open
    );

    let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
    let memory_before = env.cost_estimate().budget().memory_bytes_cost();
    gate_client.mock_all_auths().verify_bounded_output_round(
        &gate_round_id,
        &proof,
        &public_inputs,
    );
    let cpu = env.cost_estimate().budget().cpu_instruction_cost() - cpu_before;
    let memory = env.cost_estimate().budget().memory_bytes_cost() - memory_before;
    assert_eq!(
        gate_client.get_bounded_output_round(&gate_round_id).state,
        BoundedOutputState::Verified
    );
    assert_eq!(
        gate_client
            .mock_all_auths()
            .try_verify_bounded_output_round(&gate_round_id, &proof, &public_inputs)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        clearing_confidential_proof_gate::Error::RoundNotOpen
    );
    std::println!("TEST-ONLY bounded 18-input BN254 proof through stateful gate: {cpu} CPU instructions, {memory} memory-cost units");
}
