use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal, Vec as SVec,
};

struct Context {
    env: Env,
    id: BytesN<32>,
    client: ConfidentialRoundClient<'static>,
    contract: Address,
    parties: [Address; 3],
}

fn h(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

fn context() -> Context {
    let env = Env::default();
    env.ledger().with_mut(|l| {
        l.sequence_number = 100;
        l.min_persistent_entry_ttl = 100;
        l.min_temp_entry_ttl = 100;
        l.max_entry_ttl = 6_000_000;
    });
    let contract = env.register(ConfidentialRound, (16u32,));
    let client = ConfidentialRoundClient::new(&env, &contract);
    let mut parties = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    parties.sort();
    Context {
        id: h(&env, 9),
        env,
        client,
        contract,
        parties,
    }
}

fn participant_set(ctx: &Context) -> SVec<ParticipantPolicy> {
    let mut out = SVec::new(&ctx.env);
    for (index, address) in ctx.parties.iter().enumerate() {
        out.push_back(ParticipantPolicy {
            address: address.clone(),
            version: 1,
            commitment: h(&ctx.env, (index + 1) as u8),
        });
    }
    out
}

fn open(ctx: &Context) {
    ctx.client
        .mock_all_auths()
        .open_round(&ctx.id, &participant_set(ctx), &500);
}

#[test]
fn bilateral_acceptance_and_sealed_roots_bind_all_declared_records() {
    let ctx = context();
    open(&ctx);
    let debtor = ctx.parties[0].clone();
    let creditor = ctx.parties[1].clone();
    let id_accepted = h(&ctx.env, 21);
    let id_rejected = h(&ctx.env, 22);
    ctx.client.mock_all_auths().register_obligation(
        &ctx.id,
        &id_accepted,
        &debtor,
        &creditor,
        &h(&ctx.env, 31),
        &h(&ctx.env, 41),
    );
    ctx.client.mock_all_auths().register_obligation(
        &ctx.id,
        &id_rejected,
        &debtor,
        &ctx.parties[2],
        &h(&ctx.env, 32),
        &h(&ctx.env, 42),
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .accept_obligation(&ctx.id, &id_accepted, &1),
        2
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .reject_obligation(&ctx.id, &id_rejected, &1),
        2
    );

    let before_seal = ctx.client.preview_roots(&ctx.id);
    assert_eq!(before_seal.declared_count, 2);
    assert_eq!(before_seal.accepted_count, 1);
    assert_eq!(before_seal.unresolved_count, 0);
    ctx.client.mock_all_auths().seal_round(
        &ctx.id,
        &before_seal.inventory_root,
        &before_seal.accepted_root,
    );
    let round = ctx.client.get_round(&ctx.id);
    assert_eq!(round.state, RoundState::Sealed);
    assert_eq!(
        round.inventory_root,
        Some(before_seal.inventory_root.clone())
    );
    assert_eq!(round.accepted_root, Some(before_seal.accepted_root.clone()));
    assert_eq!(round.declared_count, 2);
    assert_eq!(round.accepted_count, 1);

    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_seal_opening_attestations(
                &ctx.id,
                &before_seal.inventory_root,
                &before_seal.accepted_root
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningAttestationMissing
    );
    let digest = ctx.client.mock_all_auths().attest_accepted_opening(
        &ctx.id,
        &id_accepted,
        &2,
        &h(&ctx.env, 31),
        &h(&ctx.env, 41),
    );
    let attestation = ctx.client.get_opening_attestation(&ctx.id, &id_accepted);
    assert_eq!(attestation.creditor, creditor);
    assert_eq!(attestation.record_version, 2);
    assert_eq!(attestation.digest, digest);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_attest_accepted_opening(
                &ctx.id,
                &id_accepted,
                &1,
                &h(&ctx.env, 31),
                &h(&ctx.env, 41)
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningAttestationMismatch
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_seal_opening_attestations(&ctx.id, &h(&ctx.env, 88), &before_seal.accepted_root)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RootMismatch
    );
    let attestation_root = ctx.client.mock_all_auths().seal_opening_attestations(
        &ctx.id,
        &before_seal.inventory_root,
        &before_seal.accepted_root,
    );
    assert_eq!(attestation_root.declared_count, 2);
    assert_eq!(attestation_root.accepted_count, 1);
    assert_eq!(
        ctx.client.get_opening_attestation_root(&ctx.id),
        attestation_root
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_attest_accepted_opening(
                &ctx.id,
                &id_accepted,
                &2,
                &h(&ctx.env, 31),
                &h(&ctx.env, 41)
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningRootAlreadySealed
    );
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_seal_opening_attestations(
                &ctx.id,
                &before_seal.inventory_root,
                &before_seal.accepted_root
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningRootAlreadySealed
    );

    let first_page = ctx.client.get_inventory_page(&ctx.id, &0, &1);
    let second_page = ctx.client.get_inventory_page(&ctx.id, &1, &1);
    assert_eq!(first_page.len(), 1);
    assert_eq!(first_page.get(0).unwrap().id, id_accepted);
    assert_eq!(second_page.len(), 1);
    assert_eq!(second_page.get(0).unwrap().id, id_rejected);
    assert_eq!(
        ctx.client.try_get_inventory_page(&ctx.id, &0, &33),
        Err(Ok(Error::BadLimit))
    );
    assert_eq!(
        ctx.client.try_get_inventory_page(&ctx.id, &3, &1),
        Err(Ok(Error::BadLimit))
    );

    let record = ctx.client.get_obligation(&ctx.id, &id_accepted);
    assert_eq!(record.commitment, h(&ctx.env, 31));
    assert_eq!(record.ciphertext_hash, h(&ctx.env, 41));
    assert_eq!(record.state, ObligationState::Accepted);
    assert_eq!(record.version, 2);
    // The on-chain record type has no invoice amount or ciphertext field.
}

#[test]
fn empty_accepted_set_has_a_context_bound_attestation_root() {
    let ctx = context();
    open(&ctx);
    let roots = ctx.client.preview_roots(&ctx.id);
    assert_eq!(roots.declared_count, 0);
    assert_eq!(roots.accepted_count, 0);
    ctx.client
        .mock_all_auths()
        .seal_round(&ctx.id, &roots.inventory_root, &roots.accepted_root);
    let attestation_root = ctx.client.mock_all_auths().seal_opening_attestations(
        &ctx.id,
        &roots.inventory_root,
        &roots.accepted_root,
    );
    assert_eq!(attestation_root.declared_count, 0);
    assert_eq!(attestation_root.accepted_count, 0);
    assert_ne!(attestation_root.attestation_root, h(&ctx.env, 0));
}

#[test]
fn bounded_v2_opening_root_uses_fixed_slots_and_seals_exact_inventory() {
    let ctx = context();
    open(&ctx);
    let debtor = ctx.parties[0].clone();
    let accepted_id = h(&ctx.env, 61);
    let rejected_id = h(&ctx.env, 62);
    ctx.client.mock_all_auths().register_obligation(
        &ctx.id,
        &accepted_id,
        &debtor,
        &ctx.parties[1],
        &h(&ctx.env, 71),
        &h(&ctx.env, 81),
    );
    ctx.client.mock_all_auths().register_obligation(
        &ctx.id,
        &rejected_id,
        &debtor,
        &ctx.parties[2],
        &h(&ctx.env, 72),
        &h(&ctx.env, 82),
    );
    ctx.client
        .mock_all_auths()
        .accept_obligation(&ctx.id, &accepted_id, &1);
    ctx.client
        .mock_all_auths()
        .reject_obligation(&ctx.id, &rejected_id, &1);
    let preview = ctx.client.preview_roots(&ctx.id);
    ctx.client.mock_all_auths().seal_round(
        &ctx.id,
        &preview.inventory_root,
        &preview.accepted_root,
    );
    let accepted_digest = ctx.client.mock_all_auths().attest_accepted_opening(
        &ctx.id,
        &accepted_id,
        &2,
        &h(&ctx.env, 71),
        &h(&ctx.env, 81),
    );

    let root = ctx
        .client
        .mock_all_auths()
        .seal_opening_v2_bounded4(&ctx.id, &preview.inventory_root);
    assert_eq!(root.encoding_version, 2);
    assert_eq!(root.max_records, 4);
    assert_eq!(root.declared_count, 2);
    assert_eq!(root.accepted_count, 1);
    assert_ne!(root.accepted_root, preview.accepted_root);
    assert_ne!(root.attestation_root, h(&ctx.env, 0));
    assert_eq!(
        ctx.client.get_opening_root_v2_bounded4(&ctx.id),
        Some(root.clone())
    );
    assert!(root.attestation_root != accepted_digest);
    assert_eq!(
        ctx.client
            .try_seal_opening_v2_bounded4(&ctx.id, &preview.inventory_root)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningRootAlreadySealed
    );
}

#[test]
fn bounded_v2_opening_root_rejects_more_than_four_records() {
    let ctx = context();
    open(&ctx);
    for index in 0..5u8 {
        let id = h(&ctx.env, 90 + index);
        ctx.client.mock_all_auths().register_obligation(
            &ctx.id,
            &id,
            &ctx.parties[0],
            &ctx.parties[1],
            &h(&ctx.env, 100 + index),
            &h(&ctx.env, 110 + index),
        );
        ctx.client
            .mock_all_auths()
            .accept_obligation(&ctx.id, &id, &1);
    }
    let preview = ctx.client.preview_roots(&ctx.id);
    ctx.client.mock_all_auths().seal_round(
        &ctx.id,
        &preview.inventory_root,
        &preview.accepted_root,
    );
    assert_eq!(
        ctx.client
            .try_seal_opening_v2_bounded4(&ctx.id, &preview.inventory_root)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::ProofBoundedLimit
    );
}

#[test]
fn bounded_v2_opening_root_four_record_host_cost() {
    let ctx = context();
    open(&ctx);
    for index in 0..4u8 {
        let id = h(&ctx.env, 130 + index);
        let debtor = ctx.parties[index as usize % ctx.parties.len()].clone();
        let creditor = ctx.parties[(index as usize + 1) % ctx.parties.len()].clone();
        ctx.client.mock_all_auths().register_obligation(
            &ctx.id,
            &id,
            &debtor,
            &creditor,
            &h(&ctx.env, 140 + index),
            &h(&ctx.env, 150 + index),
        );
        ctx.client
            .mock_all_auths()
            .accept_obligation(&ctx.id, &id, &1);
    }
    let preview = ctx.client.preview_roots(&ctx.id);
    ctx.client.mock_all_auths().seal_round(
        &ctx.id,
        &preview.inventory_root,
        &preview.accepted_root,
    );
    for index in 0..4u8 {
        ctx.client.mock_all_auths().attest_accepted_opening(
            &ctx.id,
            &h(&ctx.env, 130 + index),
            &2,
            &h(&ctx.env, 140 + index),
            &h(&ctx.env, 150 + index),
        );
    }
    let cpu_before = ctx.env.cost_estimate().budget().cpu_instruction_cost();
    let memory_before = ctx.env.cost_estimate().budget().memory_bytes_cost();
    let root = ctx
        .client
        .mock_all_auths()
        .seal_opening_v2_bounded4(&ctx.id, &preview.inventory_root);
    let cpu = ctx.env.cost_estimate().budget().cpu_instruction_cost() - cpu_before;
    let memory = ctx.env.cost_estimate().budget().memory_bytes_cost() - memory_before;
    assert_eq!(root.declared_count, 4);
    assert_eq!(root.accepted_count, 4);
    std::println!(
        "Bounded V2 four-record opening-root Soroban host-model cost: {cpu} CPU instructions, {memory} memory bytes"
    );
}

#[test]
fn unresolved_stale_duplicate_and_tampered_inventory_are_rejected() {
    let ctx = context();
    open(&ctx);
    let debtor = ctx.parties[0].clone();
    let creditor = ctx.parties[1].clone();
    let id = h(&ctx.env, 51);
    let client = ctx.client.mock_all_auths();
    client.register_obligation(
        &ctx.id,
        &id,
        &debtor,
        &creditor,
        &h(&ctx.env, 61),
        &h(&ctx.env, 71),
    );
    assert_eq!(
        client
            .try_register_obligation(
                &ctx.id,
                &id,
                &debtor,
                &creditor,
                &h(&ctx.env, 62),
                &h(&ctx.env, 72)
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::ObligationExists
    );
    assert_eq!(
        client
            .try_accept_obligation(&ctx.id, &id, &2)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::StaleVersion
    );
    let roots = client.preview_roots(&ctx.id);
    assert_eq!(
        client
            .try_seal_round(&ctx.id, &roots.inventory_root, &roots.accepted_root)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::UnresolvedObligations
    );
    client.accept_obligation(&ctx.id, &id, &1);
    let roots = client.preview_roots(&ctx.id);
    assert_eq!(
        client
            .try_seal_round(&ctx.id, &h(&ctx.env, 99), &roots.accepted_root)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RootMismatch
    );
    client.seal_round(&ctx.id, &roots.inventory_root, &roots.accepted_root);
    assert_eq!(
        client
            .try_seal_round(&ctx.id, &roots.inventory_root, &roots.accepted_root)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RoundNotOpen
    );
}

#[test]
fn debtor_and_every_round_participant_must_authorize_their_action() {
    let ctx = context();
    open(&ctx);
    let debtor = ctx.parties[0].clone();
    let creditor = ctx.parties[1].clone();
    let id = h(&ctx.env, 81);
    let args = (
        &ctx.id,
        &id,
        &debtor,
        &creditor,
        &h(&ctx.env, 82),
        &h(&ctx.env, 83),
    )
        .into_val(&ctx.env);
    let invoke = MockAuthInvoke {
        contract: &ctx.contract,
        fn_name: "register_obligation",
        args,
        sub_invokes: &[],
    };
    ctx.env.mock_auths(&[MockAuth {
        address: &creditor,
        invoke: &invoke,
    }]);
    assert!(ctx
        .client
        .try_register_obligation(
            &ctx.id,
            &id,
            &debtor,
            &creditor,
            &h(&ctx.env, 82),
            &h(&ctx.env, 83)
        )
        .is_err());
    assert!(ctx.client.try_get_obligation(&ctx.id, &id).is_err());

    ctx.client.mock_all_auths().register_obligation(
        &ctx.id,
        &id,
        &debtor,
        &creditor,
        &h(&ctx.env, 82),
        &h(&ctx.env, 83),
    );
    ctx.client
        .mock_all_auths()
        .accept_obligation(&ctx.id, &id, &1);
    let roots = ctx.client.preview_roots(&ctx.id);
    let seal_args = (&ctx.id, &roots.inventory_root, &roots.accepted_root).into_val(&ctx.env);
    let seal = MockAuthInvoke {
        contract: &ctx.contract,
        fn_name: "seal_round",
        args: seal_args,
        sub_invokes: &[],
    };
    let one_participant = [MockAuth {
        address: &ctx.parties[0],
        invoke: &seal,
    }];
    ctx.env.mock_auths(&one_participant);
    assert!(ctx
        .client
        .try_seal_round(&ctx.id, &roots.inventory_root, &roots.accepted_root)
        .is_err());
    assert_eq!(ctx.client.get_round(&ctx.id).state, RoundState::Open);
}

#[test]
fn opening_attestation_requires_the_accepted_creditor_and_exact_sealed_record() {
    let ctx = context();
    open(&ctx);
    let debtor = ctx.parties[0].clone();
    let creditor = ctx.parties[1].clone();
    let id = h(&ctx.env, 111);
    ctx.client.mock_all_auths().register_obligation(
        &ctx.id,
        &id,
        &debtor,
        &creditor,
        &h(&ctx.env, 112),
        &h(&ctx.env, 113),
    );
    ctx.client
        .mock_all_auths()
        .accept_obligation(&ctx.id, &id, &1);
    let roots = ctx.client.preview_roots(&ctx.id);
    ctx.client
        .mock_all_auths()
        .seal_round(&ctx.id, &roots.inventory_root, &roots.accepted_root);

    let args = (&ctx.id, &id, &2u32, &h(&ctx.env, 112), &h(&ctx.env, 113)).into_val(&ctx.env);
    let invoke = MockAuthInvoke {
        contract: &ctx.contract,
        fn_name: "attest_accepted_opening",
        args,
        sub_invokes: &[],
    };
    ctx.env.mock_auths(&[MockAuth {
        address: &debtor,
        invoke: &invoke,
    }]);
    assert!(ctx
        .client
        .try_attest_accepted_opening(&ctx.id, &id, &2, &h(&ctx.env, 112), &h(&ctx.env, 113))
        .is_err());
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_attest_accepted_opening(&ctx.id, &id, &2, &h(&ctx.env, 199), &h(&ctx.env, 113))
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningAttestationMismatch
    );
    assert_eq!(
        ctx.client
            .try_get_opening_attestation(&ctx.id, &id)
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::OpeningAttestationMissing
    );
}

#[test]
fn context_roots_are_domain_separated_and_round_expiry_is_fail_closed() {
    let ctx = context();
    let participants = participant_set(&ctx);
    let root_a = ctx
        .client
        .mock_all_auths()
        .open_round(&h(&ctx.env, 91), &participants, &101);
    let other_contract = ctx.env.register(ConfidentialRound, (16u32,));
    let other = ConfidentialRoundClient::new(&ctx.env, &other_contract);
    let root_b = other
        .mock_all_auths()
        .open_round(&h(&ctx.env, 91), &participants, &101);
    assert_ne!(root_a, root_b);
    ctx.env.ledger().with_mut(|l| l.sequence_number = 102);
    assert_eq!(
        ctx.client
            .mock_all_auths()
            .try_register_obligation(
                &h(&ctx.env, 91),
                &h(&ctx.env, 92),
                &ctx.parties[0],
                &ctx.parties[1],
                &h(&ctx.env, 93),
                &h(&ctx.env, 94)
            )
            .err()
            .unwrap()
            .ok()
            .unwrap(),
        Error::RoundExpired
    );
    ctx.client.expire_round(&h(&ctx.env, 91));
    assert_eq!(
        ctx.client.get_round(&h(&ctx.env, 91)).state,
        RoundState::Expired
    );
}
