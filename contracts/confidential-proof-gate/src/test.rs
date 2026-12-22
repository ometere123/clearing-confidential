use super::*;
use clearing_confidential_round::{ConfidentialRound, ParticipantPolicy};
use soroban_sdk::{
    contract, contracterror, contractimpl,
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal, Vec as SVec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
enum MockError {
    Rejected = 1,
}

#[contract]
struct MockVerifier;

#[contractimpl]
impl MockVerifier {
    pub fn require_valid(
        _env: Env,
        proof: Groth16Proof,
        inputs: Vec<BytesN<32>>,
    ) -> Result<(), MockError> {
        if proof.a.get(0).unwrap_or(0) == 1 && inputs.len() == 5 {
            Ok(())
        } else {
            Err(MockError::Rejected)
        }
    }
}

#[contract]
struct MockBoundedVerifier;

#[contractimpl]
impl MockBoundedVerifier {
    pub fn require_valid(
        _env: Env,
        proof: Bn254Groth16Proof,
        inputs: Vec<BytesN<32>>,
    ) -> Result<(), MockError> {
        if proof.a.get(0).unwrap_or(0) == 1 && inputs.len() == 18 {
            Ok(())
        } else {
            Err(MockError::Rejected)
        }
    }
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
enum InventoryError {
    Missing = 1,
}

#[contract]
struct MockInventory;

#[contracttype]
#[derive(Clone)]
enum MockInventoryKey {
    Round(BytesN<32>),
    Records(BytesN<32>),
    OpeningRootV2(BytesN<32>),
}

#[contractimpl]
impl MockInventory {
    pub fn set_round(env: Env, round: InventoryRoundSnapshot) {
        env.storage()
            .persistent()
            .set(&MockInventoryKey::Round(round.id.clone()), &round);
    }

    pub fn set_records(env: Env, id: BytesN<32>, records: Vec<InventoryObligation>) {
        env.storage()
            .persistent()
            .set(&MockInventoryKey::Records(id), &records);
    }

    pub fn set_opening_root_v2(env: Env, root: InventoryOpeningAttestationRootV2) {
        env.storage().persistent().set(
            &MockInventoryKey::OpeningRootV2(root.round_id.clone()),
            &root,
        );
    }

    pub fn clear_opening_root_v2(env: Env, id: BytesN<32>) {
        env.storage()
            .persistent()
            .remove(&MockInventoryKey::OpeningRootV2(id));
    }

    pub fn get_opening_root_v2_bounded4(
        env: Env,
        id: BytesN<32>,
    ) -> Option<InventoryOpeningAttestationRootV2> {
        env.storage()
            .persistent()
            .get(&MockInventoryKey::OpeningRootV2(id))
    }

    pub fn get_round(env: Env, id: BytesN<32>) -> Result<InventoryRoundSnapshot, InventoryError> {
        env.storage()
            .persistent()
            .get(&MockInventoryKey::Round(id))
            .ok_or(InventoryError::Missing)
    }

    pub fn get_inventory_page(
        env: Env,
        id: BytesN<32>,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<InventoryObligation>, InventoryError> {
        let records: Vec<InventoryObligation> = env
            .storage()
            .persistent()
            .get(&MockInventoryKey::Records(id))
            .ok_or(InventoryError::Missing)?;
        let end = offset.saturating_add(limit).min(records.len());
        let mut page = Vec::new(&env);
        for index in offset..end {
            page.push_back(records.get(index).ok_or(InventoryError::Missing)?);
        }
        Ok(page)
    }
}

struct Context {
    env: Env,
    client: ConfidentialProofGateClient<'static>,
    inventory_client: MockInventoryClient<'static>,
    contract: Address,
    participants: [Address; 3],
    id: BytesN<32>,
    inventory_round_id: BytesN<32>,
    accepted_root: BytesN<32>,
    policy_root: BytesN<32>,
}

fn h(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

#[test]
fn bounded_output_context_and_record_id_match_the_typescript_codec_vector() {
    let env = Env::default();
    let gate = Address::from_str(
        &env,
        "CDGDQ47CLFVMFHUPZSSVOQPZOULT5U6TU3ZSM26SKHDJ7QXZ5SFUCBAT",
    );
    let verifier = Address::from_str(
        &env,
        "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR",
    );
    let inventory = Address::from_str(
        &env,
        "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J",
    );
    let addresses = [
        Address::from_str(
            &env,
            "GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H",
        ),
        Address::from_str(
            &env,
            "GABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEJXA",
        ),
        Address::from_str(
            &env,
            "GABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQHGPC",
        ),
    ];
    let mut participants = SVec::new(&env);
    for (index, address) in addresses.iter().enumerate() {
        participants.push_back(InventoryParticipantPolicy {
            address: address.clone(),
            version: (index + 1) as u32,
            commitment: h(&env, (index + 1) as u8),
        });
    }
    let snapshot = InventoryRoundSnapshot {
        id: h(&env, 0xcd),
        state: InventoryRoundState::Sealed,
        participants,
        policy_root: h(&env, 0x12),
        expires_ledger: 500,
        inventory_root: None,
        accepted_root: None,
        declared_count: 0,
        accepted_count: 0,
    };
    let network = h(&env, 0);
    let inventory_round_id = h(&env, 0xcd);
    let gate_round_id = h(&env, 0xab);
    let tag = derive_bounded_output_domain_tag_for_gate(
        &env,
        BoundedDomainBinding {
            gate_contract: &gate,
            network_id: &network,
            verifier: &verifier,
            inventory_contract: &inventory,
            inventory_round_id: &inventory_round_id,
            round_id: &gate_round_id,
            snapshot: &snapshot,
        },
    )
    .unwrap();
    assert_eq!(
        tag,
        BytesN::from_array(
            &env,
            &[
                0x2d, 0x2d, 0x2e, 0xbb, 0xdc, 0xf3, 0x66, 0xe8, 0x47, 0x0d, 0x2b, 0xc3, 0xbe, 0xb7,
                0xf1, 0xc3, 0x12, 0xd5, 0x97, 0xa7, 0xf8, 0xf8, 0x82, 0xd8, 0xfa, 0x3b, 0xf2, 0xaf,
                0xc9, 0x41, 0x07, 0x8f,
            ],
        )
    );
    assert_eq!(
        bounded_record_id_scalar(&env, &tag, &h(&env, 1)).unwrap(),
        BytesN::from_array(
            &env,
            &[
                0x1a, 0x0f, 0xe6, 0x09, 0xff, 0xf9, 0x7a, 0x79, 0x8a, 0x45, 0x40, 0xfd, 0x82, 0xcb,
                0x50, 0x2a, 0x84, 0x39, 0xf1, 0x1e, 0xc1, 0x08, 0x50, 0xee, 0x59, 0x1e, 0x85, 0xd4,
                0xdc, 0x09, 0x5b, 0x21,
            ],
        )
    );
}

fn context() -> Context {
    let env = Env::default();
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number = 100;
        ledger.min_persistent_entry_ttl = 100;
        ledger.max_entry_ttl = 6_000_000;
    });
    let verifier = env.register(MockVerifier, ());
    let inventory_contract = env.register(MockInventory, ());
    let contract = env.register(
        ConfidentialProofGate,
        (verifier, inventory_contract.clone()),
    );
    let mut participants = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    participants.sort();
    Context {
        id: h(&env, 9),
        inventory_round_id: h(&env, 8),
        accepted_root: h(&env, 11),
        policy_root: h(&env, 12),
        client: ConfidentialProofGateClient::new(&env, &contract),
        inventory_client: MockInventoryClient::new(&env, &inventory_contract),
        contract,
        env,
        participants,
    }
}

fn snapshot(
    ctx: &Context,
    state: InventoryRoundState,
    expires_ledger: u32,
) -> InventoryRoundSnapshot {
    let mut policies = SVec::new(&ctx.env);
    for (index, address) in ctx.participants.iter().enumerate() {
        policies.push_back(InventoryParticipantPolicy {
            address: address.clone(),
            version: 1,
            commitment: h(&ctx.env, (index + 1) as u8),
        });
    }
    InventoryRoundSnapshot {
        id: ctx.inventory_round_id.clone(),
        state,
        participants: policies,
        policy_root: ctx.policy_root.clone(),
        expires_ledger,
        inventory_root: Some(h(&ctx.env, 10)),
        accepted_root: Some(ctx.accepted_root.clone()),
        declared_count: 2,
        accepted_count: 2,
    }
}

fn install_inventory(ctx: &Context, state: InventoryRoundState, expires_ledger: u32) {
    ctx.inventory_client
        .set_round(&snapshot(ctx, state, expires_ledger));
}

fn open(ctx: &Context) -> BytesN<32> {
    install_inventory(ctx, InventoryRoundState::Sealed, 500);
    ctx.client
        .mock_all_auths()
        .open_round(&ctx.id, &ctx.inventory_round_id)
}

fn proof(env: &Env, a_byte: u8) -> Groth16Proof {
    Groth16Proof {
        a: BytesN::from_array(env, &[a_byte; 96]),
        b: BytesN::from_array(env, &[1; 192]),
        c: BytesN::from_array(env, &[1; 96]),
    }
}

fn inputs(env: &Env, domain_tag: BytesN<32>) -> SVec<BytesN<32>> {
    SVec::from_array(
        env,
        [domain_tag, h(env, 21), h(env, 22), h(env, 0), h(env, 1)],
    )
}

#[test]
fn opens_from_sealed_inventory_and_only_records_a_verified_statement() {
    let ctx = context();
    let domain_tag = open(&ctx);
    assert!(less_than_modulus(&domain_tag.to_array()));
    let round = ctx.client.get_round(&ctx.id);
    assert_eq!(round.domain_tag, domain_tag);
    assert_eq!(round.inventory_root, h(&ctx.env, 10));
    assert_eq!(round.accepted_root, ctx.accepted_root);
    assert_eq!(round.policy_root, ctx.policy_root);
    assert_eq!(round.declared_count, 2);
    assert_eq!(round.accepted_count, 2);
    assert_eq!(round.state, RoundState::Open);

    let result = ctx.client.mock_all_auths().verify_round(
        &ctx.id,
        &proof(&ctx.env, 1),
        &inputs(&ctx.env, domain_tag),
    );
    let verified = ctx.client.get_round(&ctx.id);
    assert_eq!(verified.state, RoundState::Verified);
    assert!(verified.statement_hash.is_some());
    assert_eq!(verified.nullifier, Some(result));
}

#[test]
fn links_to_the_real_confidential_inventory_contract() {
    let env = Env::default();
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number = 100;
        ledger.min_persistent_entry_ttl = 100;
        ledger.max_entry_ttl = 6_000_000;
    });
    let mut participants = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    participants.sort();
    let inventory_address = env.register(ConfidentialRound, (16u32,));
    let inventory =
        clearing_confidential_round::ConfidentialRoundClient::new(&env, &inventory_address);
    let inventory_id = h(&env, 18);
    let gate_id = h(&env, 19);
    let mut policies = SVec::new(&env);
    for (index, address) in participants.iter().enumerate() {
        policies.push_back(ParticipantPolicy {
            address: address.clone(),
            version: 1,
            commitment: h(&env, (index + 1) as u8),
        });
    }
    inventory
        .mock_all_auths()
        .open_round(&inventory_id, &policies, &500);
    let obligation_id = h(&env, 20);
    inventory.mock_all_auths().register_obligation(
        &inventory_id,
        &obligation_id,
        &participants[0],
        &participants[1],
        &h(&env, 21),
        &h(&env, 22),
    );
    inventory
        .mock_all_auths()
        .accept_obligation(&inventory_id, &obligation_id, &1);
    let roots = inventory.preview_roots(&inventory_id);
    inventory.mock_all_auths().seal_round(
        &inventory_id,
        &roots.inventory_root,
        &roots.accepted_root,
    );

    let verifier = env.register(MockVerifier, ());
    let gate_address = env.register(ConfidentialProofGate, (verifier, inventory_address.clone()));
    let gate = ConfidentialProofGateClient::new(&env, &gate_address);
    let tag = gate.mock_all_auths().open_round(&gate_id, &inventory_id);
    let accepted =
        gate.mock_all_auths()
            .verify_round(&gate_id, &proof(&env, 1), &inputs(&env, tag));
    let round = gate.get_round(&gate_id);
    assert_eq!(round.accepted_root, roots.accepted_root);
    assert_eq!(
        round.policy_root,
        inventory.get_round(&inventory_id).policy_root
    );
    assert_eq!(round.inventory_contract, inventory_address);
    assert_eq!(round.state, RoundState::Verified);
    assert_eq!(round.nullifier, Some(accepted));
}

#[test]
fn bounded_output_gate_reads_complete_sealed_inventory_from_real_contract() {
    let env = Env::default();
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number = 100;
        ledger.min_persistent_entry_ttl = 100;
        ledger.max_entry_ttl = 6_000_000;
    });
    let mut participants = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    participants.sort();
    let inventory_address = env.register(ConfidentialRound, (4u32,));
    let inventory =
        clearing_confidential_round::ConfidentialRoundClient::new(&env, &inventory_address);
    let inventory_id = h(&env, 131);
    let gate_id = h(&env, 132);
    let mut policies = SVec::new(&env);
    for (index, address) in participants.iter().enumerate() {
        policies.push_back(ParticipantPolicy {
            address: address.clone(),
            version: 7,
            commitment: field(&env, (1 + index) as u8),
        });
    }
    inventory
        .mock_all_auths()
        .open_round(&inventory_id, &policies, &500);
    let parties = [
        (participants[0].clone(), participants[1].clone()),
        (participants[1].clone(), participants[2].clone()),
        (participants[2].clone(), participants[0].clone()),
        (participants[0].clone(), participants[1].clone()),
    ];
    for (index, (debtor, creditor)) in parties.iter().enumerate() {
        let record_id = h(&env, (140 + index) as u8);
        inventory.mock_all_auths().register_obligation(
            &inventory_id,
            &record_id,
            debtor,
            creditor,
            &field(&env, (10 + index) as u8),
            &h(&env, (20 + index) as u8),
        );
        inventory
            .mock_all_auths()
            .accept_obligation(&inventory_id, &record_id, &1);
    }
    let roots = inventory.preview_roots(&inventory_id);
    inventory.mock_all_auths().seal_round(
        &inventory_id,
        &roots.inventory_root,
        &roots.accepted_root,
    );
    let accepted_records = inventory.get_inventory_page(&inventory_id, &0, &4);
    for record in accepted_records.iter() {
        inventory.mock_all_auths().attest_accepted_opening(
            &inventory_id,
            &record.id,
            &record.version,
            &record.commitment,
            &record.ciphertext_hash,
        );
    }
    inventory
        .mock_all_auths()
        .seal_opening_v2_bounded4(&inventory_id, &roots.inventory_root);

    let verifier = env.register(MockBoundedVerifier, ());
    let gate_address = env.register(ConfidentialProofGate, (verifier, inventory_address));
    let gate = ConfidentialProofGateClient::new(&env, &gate_address);
    let tag = gate
        .mock_all_auths()
        .open_bounded_output_round(&gate_id, &inventory_id);
    let records = inventory.get_inventory_page(&inventory_id, &0, &4);
    let mut inputs = SVec::new(&env);
    inputs.push_back(tag.clone());
    for record in records.iter() {
        inputs.push_back(bounded_record_id_scalar(&env, &tag, &record.id).unwrap());
    }
    for record in records.iter() {
        inputs.push_back(record.commitment);
    }
    for policy in policies.iter() {
        inputs.push_back(policy.commitment);
    }
    for value in [19, 10, 3, 19, 14, 15] {
        inputs.push_back(field(&env, value));
    }
    gate.mock_all_auths()
        .verify_bounded_output_round(&gate_id, &bounded_proof(&env, 1), &inputs);
    assert_eq!(
        gate.get_bounded_output_round(&gate_id).state,
        BoundedOutputState::Verified
    );
}

#[test]
fn rejects_unsealed_or_changed_inventory_roots_before_verification() {
    let ctx = context();
    install_inventory(&ctx, InventoryRoundState::Open, 500);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_open_round(&ctx.id, &ctx.inventory_round_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    let mut malformed = snapshot(&ctx, InventoryRoundState::Sealed, 500);
    malformed.inventory_root = None;
    ctx.inventory_client.set_round(&malformed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_open_round(&ctx.id, &ctx.inventory_round_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    let mut malformed = snapshot(&ctx, InventoryRoundState::Sealed, 500);
    malformed.declared_count = 513;
    ctx.inventory_client.set_round(&malformed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_open_round(&ctx.id, &ctx.inventory_round_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    let mut malformed = snapshot(&ctx, InventoryRoundState::Sealed, 500);
    malformed.accepted_count = malformed.declared_count + 1;
    ctx.inventory_client.set_round(&malformed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_open_round(&ctx.id, &ctx.inventory_round_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    let tag = open(&ctx);
    let mut changed = ctx.inventory_client.get_round(&ctx.inventory_round_id);
    changed.accepted_root = Some(h(&ctx.env, 99));
    ctx.inventory_client.set_round(&changed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_round(&ctx.id, &proof(&ctx.env, 1), &inputs(&ctx.env, tag.clone()))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    let mut changed = snapshot(&ctx, InventoryRoundState::Sealed, 500);
    changed.inventory_root = Some(h(&ctx.env, 98));
    ctx.inventory_client.set_round(&changed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_round(&ctx.id, &proof(&ctx.env, 1), &inputs(&ctx.env, tag.clone()))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    let mut changed = snapshot(&ctx, InventoryRoundState::Sealed, 500);
    changed.declared_count = 3;
    ctx.inventory_client.set_round(&changed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_round(&ctx.id, &proof(&ctx.env, 1), &inputs(&ctx.env, tag.clone()))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    let mut changed = snapshot(&ctx, InventoryRoundState::Sealed, 500);
    changed.accepted_count = 1;
    ctx.inventory_client.set_round(&changed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_round(&ctx.id, &proof(&ctx.env, 1), &inputs(&ctx.env, tag.clone()))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    install_inventory(&ctx, InventoryRoundState::Cancelled, 500);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_round(&ctx.id, &proof(&ctx.env, 1), &inputs(&ctx.env, tag))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BadInventoryState
    );
    assert_eq!(ctx.client.get_round(&ctx.id).state, RoundState::Open);
}

#[test]
fn invalid_proof_and_wrong_context_do_not_advance_round_state() {
    let ctx = context();
    let tag = open(&ctx);
    let client = ctx.client.mock_all_auths();
    assert_eq!(
        client
            .try_verify_round(&ctx.id, &proof(&ctx.env, 0), &inputs(&ctx.env, tag.clone()))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidProof
    );
    assert_eq!(
        client
            .try_verify_round(
                &ctx.id,
                &proof(&ctx.env, 1),
                &inputs(&ctx.env, h(&ctx.env, 99))
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::WrongDomainTag
    );
    assert_eq!(ctx.client.get_round(&ctx.id).state, RoundState::Open);
}

#[test]
fn every_participant_must_authorize_the_exact_proof_invocation() {
    let ctx = context();
    let tag = open(&ctx);
    let args = (&ctx.id, &proof(&ctx.env, 1), &inputs(&ctx.env, tag)).into_val(&ctx.env);
    let invocation = MockAuthInvoke {
        contract: &ctx.contract,
        fn_name: "verify_round",
        args,
        sub_invokes: &[],
    };
    ctx.env.mock_auths(&[MockAuth {
        address: &ctx.participants[0],
        invoke: &invocation,
    }]);
    assert!(ctx
        .client
        .try_verify_round(
            &ctx.id,
            &proof(&ctx.env, 1),
            &inputs(&ctx.env, ctx.client.get_round(&ctx.id).domain_tag)
        )
        .is_err());
    assert_eq!(ctx.client.get_round(&ctx.id).state, RoundState::Open);
}

#[test]
fn exact_inventory_roots_have_a_single_proof_authorization() {
    let ctx = context();
    let tag = open(&ctx);
    let client = ctx.client.mock_all_auths();
    let proof = proof(&ctx.env, 1);
    let statement = inputs(&ctx.env, tag);
    client.verify_round(&ctx.id, &proof, &statement);
    assert_eq!(
        client
            .try_verify_round(&ctx.id, &proof, &statement)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RoundNotOpen
    );

    let next_id = h(&ctx.env, 14);
    client.open_round(&next_id, &ctx.inventory_round_id);
    let next_tag = client.get_round(&next_id).domain_tag;
    assert_eq!(
        client
            .try_verify_round(&next_id, &proof, &inputs(&ctx.env, next_tag))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::Replay
    );
    assert_eq!(client.get_round(&next_id).state, RoundState::Open);
}

struct BoundedContext {
    env: Env,
    client: ConfidentialProofGateClient<'static>,
    inventory_client: MockInventoryClient<'static>,
    id: BytesN<32>,
    inventory_round_id: BytesN<32>,
    records: [InventoryObligation; 4],
}

fn bounded_context() -> BoundedContext {
    let env = Env::default();
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number = 100;
        ledger.min_persistent_entry_ttl = 100;
        ledger.max_entry_ttl = 6_000_000;
    });
    let verifier = env.register(MockBoundedVerifier, ());
    let inventory = env.register(MockInventory, ());
    let contract = env.register(ConfidentialProofGate, (verifier.clone(), inventory.clone()));
    let mut participants = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    participants.sort();
    let id = h(&env, 71);
    let inventory_round_id = h(&env, 72);
    let mut policies = SVec::new(&env);
    for (index, address) in participants.iter().enumerate() {
        policies.push_back(InventoryParticipantPolicy {
            address: address.clone(),
            version: 3,
            commitment: field(&env, (80 + index) as u8),
        });
    }
    let snapshot = InventoryRoundSnapshot {
        id: inventory_round_id.clone(),
        state: InventoryRoundState::Sealed,
        participants: policies,
        policy_root: h(&env, 79),
        expires_ledger: 500,
        inventory_root: Some(h(&env, 75)),
        accepted_root: Some(h(&env, 76)),
        declared_count: 4,
        accepted_count: 4,
    };
    let parties = [
        (participants[0].clone(), participants[1].clone()),
        (participants[1].clone(), participants[2].clone()),
        (participants[2].clone(), participants[0].clone()),
        (participants[0].clone(), participants[1].clone()),
    ];
    let records: [InventoryObligation; 4] = core::array::from_fn(|index| InventoryObligation {
        id: h(&env, (90 + index) as u8),
        debtor: parties[index].0.clone(),
        creditor: parties[index].1.clone(),
        commitment: field(&env, (100 + index) as u8),
        ciphertext_hash: h(&env, (110 + index) as u8),
        version: 2,
        state: InventoryObligationState::Accepted,
    });
    let inventory_client = MockInventoryClient::new(&env, &inventory);
    inventory_client.set_round(&snapshot);
    let mut record_vec = SVec::new(&env);
    for record in records.iter() {
        record_vec.push_back(record.clone());
    }
    inventory_client.set_records(&inventory_round_id, &record_vec);
    inventory_client.set_opening_root_v2(&InventoryOpeningAttestationRootV2 {
        encoding_version: 2,
        max_records: 4,
        round_id: inventory_round_id.clone(),
        policy_root: snapshot.policy_root.clone(),
        inventory_root: snapshot.inventory_root.clone().unwrap(),
        accepted_root: h(&env, 77),
        attestation_root: h(&env, 78),
        expires_ledger: snapshot.expires_ledger,
        declared_count: 4,
        accepted_count: 4,
    });
    BoundedContext {
        client: ConfidentialProofGateClient::new(&env, &contract),
        inventory_client,
        id,
        inventory_round_id,
        records,
        env,
    }
}

fn field(env: &Env, value: u8) -> BytesN<32> {
    let mut bytes = [0u8; 32];
    bytes[31] = value;
    BytesN::from_array(env, &bytes)
}

fn bounded_proof(env: &Env, marker: u8) -> Bn254Groth16Proof {
    Bn254Groth16Proof {
        a: BytesN::from_array(env, &[marker; 64]),
        b: BytesN::from_array(env, &[1; 128]),
        c: BytesN::from_array(env, &[1; 64]),
    }
}

fn bounded_inputs(ctx: &BoundedContext, domain_tag: &BytesN<32>) -> Vec<BytesN<32>> {
    let mut inputs = SVec::new(&ctx.env);
    inputs.push_back(domain_tag.clone());
    for record in ctx.records.iter() {
        inputs.push_back(bounded_record_id_scalar(&ctx.env, domain_tag, &record.id).unwrap());
    }
    for record in ctx.records.iter() {
        inputs.push_back(record.commitment.clone());
    }
    for index in 0..3 {
        inputs.push_back(field(&ctx.env, (80 + index) as u8));
    }
    for value in [19, 10, 3, 19, 14, 15] {
        inputs.push_back(field(&ctx.env, value));
    }
    inputs
}

#[test]
fn bounded_output_gate_binds_the_complete_four_record_set_and_policies() {
    let ctx = bounded_context();
    let tag = ctx
        .client
        .mock_all_auths()
        .open_bounded_output_round(&ctx.id, &ctx.inventory_round_id);
    let statement = bounded_inputs(&ctx, &tag);
    let nullifier = ctx.client.mock_all_auths().verify_bounded_output_round(
        &ctx.id,
        &bounded_proof(&ctx.env, 1),
        &statement,
    );
    let stored = ctx.client.get_bounded_output_round(&ctx.id);
    assert_eq!(stored.state, BoundedOutputState::Verified);
    assert_eq!(stored.nullifier, Some(nullifier));
    assert!(stored.statement_hash.is_some());
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_bounded_output_round(&ctx.id, &bounded_proof(&ctx.env, 1), &statement)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RoundNotOpen
    );
}

#[test]
fn bounded_output_gate_rejects_changed_ids_commitments_policies_and_context() {
    for field_index in [1u32, 5, 9, 0] {
        let ctx = bounded_context();
        let tag = ctx
            .client
            .mock_all_auths()
            .open_bounded_output_round(&ctx.id, &ctx.inventory_round_id);
        let mut statement = bounded_inputs(&ctx, &tag);
        let old = statement.get(field_index).unwrap();
        statement.set(
            field_index,
            field(&ctx.env, old.get(31).unwrap().wrapping_add(1)),
        );
        assert_eq!(
            ctx.client
                .mock_all_auths()
                .try_verify_bounded_output_round(&ctx.id, &bounded_proof(&ctx.env, 1), &statement)
                .err()
                .unwrap()
                .ok()
                .unwrap(),
            if field_index == 0 {
                Error::WrongDomainTag
            } else {
                Error::BoundedRecordMismatch
            }
        );
        assert_eq!(
            ctx.client.get_bounded_output_round(&ctx.id).state,
            BoundedOutputState::Open
        );
    }
}

#[test]
fn bounded_output_gate_rejects_changed_live_inventory_and_invalid_proofs() {
    let ctx = bounded_context();
    let tag = ctx
        .client
        .mock_all_auths()
        .open_bounded_output_round(&ctx.id, &ctx.inventory_round_id);
    let statement = bounded_inputs(&ctx, &tag);
    let mut changed = ctx.inventory_client.get_round(&ctx.inventory_round_id);
    changed.policy_root = h(&ctx.env, 120);
    ctx.inventory_client.set_round(&changed);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_bounded_output_round(&ctx.id, &bounded_proof(&ctx.env, 1), &statement)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::UnsupportedBoundedInventory
    );
    assert_eq!(
        ctx.client.get_bounded_output_round(&ctx.id).state,
        BoundedOutputState::Open
    );

    let ctx = bounded_context();
    let tag = ctx
        .client
        .mock_all_auths()
        .open_bounded_output_round(&ctx.id, &ctx.inventory_round_id);
    let statement = bounded_inputs(&ctx, &tag);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_bounded_output_round(&ctx.id, &bounded_proof(&ctx.env, 0), &statement)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::InvalidProof
    );
    assert_eq!(
        ctx.client.get_bounded_output_round(&ctx.id).state,
        BoundedOutputState::Open
    );
}

#[test]
fn real_inventory_gate_rejects_registration_order_that_differs_from_canonical_id_order() {
    let env = Env::default();
    env.ledger().with_mut(|ledger| {
        ledger.sequence_number = 100;
        ledger.min_persistent_entry_ttl = 100;
        ledger.max_entry_ttl = 6_000_000;
    });
    let mut participants = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    participants.sort();
    let inventory_address = env.register(ConfidentialRound, (4u32,));
    let inventory =
        clearing_confidential_round::ConfidentialRoundClient::new(&env, &inventory_address);
    let inventory_id = h(&env, 201);
    let gate_id = h(&env, 202);
    let mut policies = SVec::new(&env);
    for (index, address) in participants.iter().enumerate() {
        policies.push_back(ParticipantPolicy {
            address: address.clone(),
            version: 1,
            commitment: field(&env, (1 + index) as u8),
        });
    }
    inventory
        .mock_all_auths()
        .open_round(&inventory_id, &policies, &500);

    let parties = [
        (participants[0].clone(), participants[1].clone()),
        (participants[1].clone(), participants[2].clone()),
        (participants[2].clone(), participants[0].clone()),
        (participants[0].clone(), participants[1].clone()),
    ];
    // Route slots match the bounded circuit, but the first record ID sorts
    // after the following IDs. The sealed real inventory must fail closed.
    for (index, ((debtor, creditor), record_id)) in parties
        .iter()
        .zip([143u8, 141, 142, 140].iter())
        .enumerate()
    {
        let id = h(&env, *record_id);
        inventory.mock_all_auths().register_obligation(
            &inventory_id,
            &id,
            debtor,
            creditor,
            &field(&env, (10 + index) as u8),
            &h(&env, (20 + index) as u8),
        );
        inventory
            .mock_all_auths()
            .accept_obligation(&inventory_id, &id, &1);
    }
    let roots = inventory.preview_roots(&inventory_id);
    inventory.mock_all_auths().seal_round(
        &inventory_id,
        &roots.inventory_root,
        &roots.accepted_root,
    );
    for record in inventory.get_inventory_page(&inventory_id, &0, &4).iter() {
        inventory.mock_all_auths().attest_accepted_opening(
            &inventory_id,
            &record.id,
            &record.version,
            &record.commitment,
            &record.ciphertext_hash,
        );
    }
    inventory
        .mock_all_auths()
        .seal_opening_v2_bounded4(&inventory_id, &roots.inventory_root);

    let verifier = env.register(MockBoundedVerifier, ());
    let gate_address = env.register(ConfidentialProofGate, (verifier, inventory_address));
    let gate = ConfidentialProofGateClient::new(&env, &gate_address);
    assert_eq!(
        gate.mock_all_auths()
            .try_open_bounded_output_round(&gate_id, &inventory_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BoundedRecordMismatch
    );
}

#[test]
fn bounded_output_gate_requires_and_rechecks_complete_creditor_attestations() {
    let ctx = bounded_context();
    ctx.inventory_client
        .clear_opening_root_v2(&ctx.inventory_round_id);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_open_bounded_output_round(&ctx.id, &ctx.inventory_round_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningAttestationMissing
    );

    let ctx = bounded_context();
    let tag = ctx
        .client
        .mock_all_auths()
        .open_bounded_output_round(&ctx.id, &ctx.inventory_round_id);
    let statement = bounded_inputs(&ctx, &tag);
    let mut root = ctx
        .inventory_client
        .get_opening_root_v2_bounded4(&ctx.inventory_round_id)
        .unwrap();
    root.attestation_root = h(&ctx.env, 99);
    ctx.inventory_client.set_opening_root_v2(&root);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_bounded_output_round(&ctx.id, &bounded_proof(&ctx.env, 1), &statement)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningAttestationMismatch
    );
    assert_eq!(
        ctx.client.get_bounded_output_round(&ctx.id).state,
        BoundedOutputState::Open
    );
}

#[test]
fn bounded_output_gate_rejects_noncanonical_record_id_order() {
    let ctx = bounded_context();
    let mut records = SVec::new(&ctx.env);
    for index in 0..4 {
        let mut record = ctx.records[index].clone();
        if index == 0 {
            // Keep the fixed debtor/creditor topology but make the page order
            // differ from Clearing's bytewise ID order.
            record.id = h(&ctx.env, 99);
        }
        records.push_back(record);
    }
    ctx.inventory_client
        .set_records(&ctx.inventory_round_id, &records);

    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_open_bounded_output_round(&ctx.id, &ctx.inventory_round_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::BoundedRecordMismatch
    );
}

#[test]
fn expiry_cancellation_and_round_id_reuse_fail_closed() {
    let ctx = context();
    open(&ctx);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_open_round(&ctx.id, &ctx.inventory_round_id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RoundExists
    );
    ctx.client.mock_all_auths().cancel_round(&ctx.id);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_verify_round(
                &ctx.id,
                &proof(&ctx.env, 1),
                &inputs(&ctx.env, ctx.client.get_round(&ctx.id).domain_tag),
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RoundNotOpen
    );

    let expired = context();
    install_inventory(&expired, InventoryRoundState::Sealed, 101);
    expired
        .client
        .mock_all_auths()
        .open_round(&expired.id, &expired.inventory_round_id);
    expired
        .env
        .ledger()
        .with_mut(|ledger| ledger.sequence_number = 102);
    expired.client.expire_round(&expired.id);
    assert_eq!(
        expired.client.get_round(&expired.id).state,
        RoundState::Expired
    );
}
