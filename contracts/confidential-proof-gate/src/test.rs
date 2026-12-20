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

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
enum InventoryError {
    Missing = 1,
}

#[contract]
struct MockInventory;

#[contractimpl]
impl MockInventory {
    pub fn set_round(env: Env, round: InventoryRoundSnapshot) {
        env.storage().persistent().set(&round.id, &round);
    }

    pub fn get_round(env: Env, id: BytesN<32>) -> Result<InventoryRoundSnapshot, InventoryError> {
        env.storage()
            .persistent()
            .get(&id)
            .ok_or(InventoryError::Missing)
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
    let mut changed = snapshot(&ctx, InventoryRoundState::Sealed, 500);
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
