#![no_std]

//! Experimental stateful envelope around a separately deployed Groth16 verifier.
//!
//! Participants approve a context-bound public statement, and this contract
//! invokes a verifier selected at construction. The bounded four-record path
//! checks current accepted records, policy commitments, and a sealed V2 root of
//! creditor assertions before and after proof verification. The circuit proves
//! openings of accepted commitment values, but the creditor assertion does not
//! prove ciphertext decryption or encrypted-plaintext consistency. The gate
//! does not transfer assets and remains an experimental authorization and
//! replay-control component, not a complete confidential clearing protocol.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, Bytes,
    BytesN, Env, IntoVal, Symbol, Val, Vec,
};

const MAX_PARTICIPANTS: u32 = 64;
const MAX_OBLIGATIONS: u32 = 512;
const BUMP_DAYS_LEDGERS: u32 = 17_280;
const EXTEND_TO_DAYS: u32 = 60;

const BLS12_381_FR_MODULUS: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];
const BN254_FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    RoundExists = 2,
    RoundMissing = 3,
    BadParticipants = 4,
    RoundNotOpen = 5,
    RoundExpired = 6,
    BadPublicInputs = 7,
    WrongDomainTag = 8,
    Replay = 9,
    InvalidProof = 10,
    BadState = 11,
    DomainDerivationFailed = 12,
    BadInventoryState = 13,
    UnsupportedBoundedInventory = 14,
    BoundedRecordMismatch = 15,
    OpeningAttestationMissing = 16,
    OpeningAttestationMismatch = 17,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RoundState {
    Open = 0,
    Verified = 1,
    Cancelled = 2,
    Expired = 3,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum InventoryRoundState {
    Open = 0,
    Sealed = 1,
    Cancelled = 2,
    Expired = 3,
}

/// XDR-compatible view of `confidential-round::ParticipantPolicy`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InventoryParticipantPolicy {
    pub address: Address,
    pub version: u32,
    pub commitment: BytesN<32>,
}

/// XDR-compatible view of `confidential-round::Round`. Duplicated locally so
/// this contract can call the inventory module without linking its code.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InventoryRoundSnapshot {
    pub id: BytesN<32>,
    pub state: InventoryRoundState,
    pub participants: Vec<InventoryParticipantPolicy>,
    pub policy_root: BytesN<32>,
    pub expires_ledger: u32,
    pub inventory_root: Option<BytesN<32>>,
    pub accepted_root: Option<BytesN<32>>,
    pub declared_count: u32,
    pub accepted_count: u32,
}

/// XDR-compatible with `Groth16Proof` in the BLS12-381 candidate verifier.
/// Keeping this wire type local prevents the state contract from linking a
/// candidate verification key into its own WASM.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Groth16Proof {
    pub a: BytesN<96>,
    pub b: BytesN<192>,
    pub c: BytesN<96>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub id: BytesN<32>,
    pub state: RoundState,
    pub participants: Vec<Address>,
    pub inventory_contract: Address,
    pub inventory_round_id: BytesN<32>,
    pub inventory_root: BytesN<32>,
    pub accepted_root: BytesN<32>,
    pub policy_root: BytesN<32>,
    pub declared_count: u32,
    pub accepted_count: u32,
    pub expires_ledger: u32,
    pub domain_tag: BytesN<32>,
    pub statement_hash: Option<BytesN<32>>,
    pub nullifier: Option<BytesN<32>>,
}

/// Provisional state for a fixed four-record commitment-to-output proof.
/// This is deliberately a separate versioned surface from the older five-field
/// authorization gate; it has no asset movement entrypoint.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum BoundedOutputState {
    Open = 0,
    Verified = 1,
    Cancelled = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BoundedOutputRound {
    pub id: BytesN<32>,
    pub state: BoundedOutputState,
    pub participants: Vec<Address>,
    pub inventory_contract: Address,
    pub inventory_round_id: BytesN<32>,
    pub inventory_root: BytesN<32>,
    pub accepted_root: BytesN<32>,
    pub policy_root: BytesN<32>,
    pub opening_accepted_root: BytesN<32>,
    pub opening_attestation_root: BytesN<32>,
    pub expires_ledger: u32,
    pub domain_tag: BytesN<32>,
    pub statement_hash: Option<BytesN<32>>,
    pub nullifier: Option<BytesN<32>>,
}

/// Wire layout for the 18-public-input BN254 experimental verifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bn254Groth16Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
enum InventoryObligationState {
    Proposed = 0,
    Accepted = 1,
    Rejected = 2,
}

/// XDR-compatible public record returned by confidential-round V1.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct InventoryObligation {
    id: BytesN<32>,
    debtor: Address,
    creditor: Address,
    commitment: BytesN<32>,
    ciphertext_hash: BytesN<32>,
    version: u32,
    state: InventoryObligationState,
}

/// XDR-compatible view of the bounded V2 root sealed by confidential-round.
/// That contract derives the root from every accepted creditor assertion and
/// binds the assertions to the exact inventory record commitment and ciphertext
/// digest. This gate does not claim that the assertion proves decryption.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct InventoryOpeningAttestationRootV2 {
    encoding_version: u32,
    max_records: u32,
    round_id: BytesN<32>,
    policy_root: BytesN<32>,
    inventory_root: BytesN<32>,
    accepted_root: BytesN<32>,
    attestation_root: BytesN<32>,
    expires_ledger: u32,
    declared_count: u32,
    accepted_count: u32,
}

#[contractevent]
pub struct ProofAuthorized {
    pub id: BytesN<32>,
    pub nullifier: BytesN<32>,
    pub statement_hash: BytesN<32>,
}

#[contractevent]
pub struct BoundedOutputAuthorized {
    pub id: BytesN<32>,
    pub nullifier: BytesN<32>,
    pub statement_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Verifier,
    InventoryContract,
    Round(BytesN<32>),
    Nullifier(BytesN<32>),
    BoundedOutputRound(BytesN<32>),
    BoundedOutputNullifier(BytesN<32>),
}

fn ttl(env: &Env) -> (u32, u32) {
    let max = env.storage().max_ttl();
    let extend = (EXTEND_TO_DAYS * BUMP_DAYS_LEDGERS).min(max);
    let threshold = (30 * BUMP_DAYS_LEDGERS).min(extend / 2);
    (threshold, extend)
}

fn bump<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
    let (threshold, extend) = ttl(env);
    env.storage()
        .persistent()
        .extend_ttl(key, threshold, extend);
}

fn put_u32(bytes: &mut Bytes, value: u32) {
    bytes.extend_from_array(&value.to_be_bytes());
}

fn less_than_modulus(value: &[u8; 32]) -> bool {
    for (candidate, modulus) in value.iter().zip(BLS12_381_FR_MODULUS.iter()) {
        if candidate < modulus {
            return true;
        }
        if candidate > modulus {
            return false;
        }
    }
    false
}

fn less_than_bn254_modulus(value: &[u8; 32]) -> bool {
    for (candidate, modulus) in value.iter().zip(BN254_FR_MODULUS.iter()) {
        if candidate < modulus {
            return true;
        }
        if candidate > modulus {
            return false;
        }
    }
    false
}

fn hash_bn254_scalar(env: &Env, label: &[u8], context: &Bytes) -> Result<BytesN<32>, Error> {
    let mut preimage = Bytes::new(env);
    preimage.extend_from_slice(label);
    preimage.append(context);
    let mut digest = env.crypto().sha256(&preimage).to_array();
    if less_than_bn254_modulus(&digest) {
        return Ok(BytesN::from_array(env, &digest));
    }
    for counter in 1u32..=32 {
        let mut retry = Bytes::new(env);
        retry.extend_from_array(b"CC-BN254-FR-RETRY-V1");
        retry.extend_from_array(&digest);
        put_u32(&mut retry, counter);
        digest = env.crypto().sha256(&retry).to_array();
        if less_than_bn254_modulus(&digest) {
            return Ok(BytesN::from_array(env, &digest));
        }
    }
    Err(Error::DomainDerivationFailed)
}

fn derive_bounded_output_domain_tag(
    env: &Env,
    verifier: &Address,
    inventory_contract: &Address,
    inventory_round_id: &BytesN<32>,
    round_id: &BytesN<32>,
    snapshot: &InventoryRoundSnapshot,
) -> Result<BytesN<32>, Error> {
    let gate_contract = env.current_contract_address();
    let network_id = env.ledger().network_id();
    derive_bounded_output_domain_tag_for_gate(
        env,
        BoundedDomainBinding {
            gate_contract: &gate_contract,
            network_id: &network_id,
            verifier,
            inventory_contract,
            inventory_round_id,
            round_id,
            snapshot,
        },
    )
}

struct BoundedDomainBinding<'a> {
    gate_contract: &'a Address,
    network_id: &'a BytesN<32>,
    verifier: &'a Address,
    inventory_contract: &'a Address,
    inventory_round_id: &'a BytesN<32>,
    round_id: &'a BytesN<32>,
    snapshot: &'a InventoryRoundSnapshot,
}

fn derive_bounded_output_domain_tag_for_gate(
    env: &Env,
    binding: BoundedDomainBinding<'_>,
) -> Result<BytesN<32>, Error> {
    // The domain is available before the amount/policy commitments are made:
    // it intentionally excludes inventory and policy roots, avoiding a
    // commitment/root fixed-point. The later verify call checks those roots
    // against live inventory state and all individually committed records.
    let mut context = Bytes::new(env);
    context.extend_from_array(b"CC-BOUNDED-OUTPUT-CONTEXT-V1");
    context.extend_from_array(&binding.network_id.to_array());
    context.append(&binding.gate_contract.clone().to_xdr(env));
    context.append(&binding.verifier.clone().to_xdr(env));
    context.append(&binding.inventory_contract.clone().to_xdr(env));
    context.extend_from_array(&binding.inventory_round_id.to_array());
    context.extend_from_array(&binding.round_id.to_array());
    put_u32(&mut context, binding.snapshot.expires_ledger);
    put_u32(&mut context, binding.snapshot.participants.len());
    for participant in binding.snapshot.participants.iter() {
        context.append(&participant.address.to_xdr(env));
        put_u32(&mut context, participant.version);
    }
    hash_bn254_scalar(env, b"CC-BOUNDED-OUTPUT-DOMAIN-V1", &context)
}

fn bounded_record_id_scalar(
    env: &Env,
    domain_tag: &BytesN<32>,
    record_id: &BytesN<32>,
) -> Result<BytesN<32>, Error> {
    let mut context = Bytes::new(env);
    context.extend_from_array(&domain_tag.to_array());
    context.extend_from_array(&record_id.to_array());
    hash_bn254_scalar(env, b"CC-BOUNDED-OUTPUT-RECORD-ID-V1", &context)
}

struct DomainBinding<'a> {
    verifier: &'a Address,
    inventory_contract: &'a Address,
    inventory_round_id: &'a BytesN<32>,
    id: &'a BytesN<32>,
    participants: &'a Vec<Address>,
    inventory_root: &'a BytesN<32>,
    accepted_root: &'a BytesN<32>,
    policy_root: &'a BytesN<32>,
    declared_count: u32,
    accepted_count: u32,
    expires_ledger: u32,
}

fn derive_domain_tag(env: &Env, binding: DomainBinding<'_>) -> Result<BytesN<32>, Error> {
    let mut context = Bytes::new(env);
    context.extend_from_array(b"CC-BLS381-ROUND-DOMAIN-V2");
    context.extend_from_array(&env.ledger().network_id().to_array());
    context.append(&env.current_contract_address().to_xdr(env));
    context.append(&binding.verifier.clone().to_xdr(env));
    context.append(&binding.inventory_contract.clone().to_xdr(env));
    context.extend_from_array(&binding.inventory_round_id.to_array());
    context.extend_from_array(&binding.id.to_array());
    context.extend_from_array(&binding.inventory_root.to_array());
    context.extend_from_array(&binding.accepted_root.to_array());
    context.extend_from_array(&binding.policy_root.to_array());
    put_u32(&mut context, binding.declared_count);
    put_u32(&mut context, binding.accepted_count);
    put_u32(&mut context, binding.expires_ledger);
    put_u32(&mut context, binding.participants.len());
    for participant in binding.participants.iter() {
        context.append(&participant.to_xdr(env));
    }

    let mut digest = env.crypto().sha256(&context).to_array();
    if less_than_modulus(&digest) {
        return Ok(BytesN::from_array(env, &digest));
    }
    // Rejection sampling avoids reducing modulo Fr (which would bias the
    // resulting scalar). The counter is included in a disjoint retry domain.
    for counter in 1u32..=32 {
        let mut retry = Bytes::new(env);
        retry.extend_from_array(b"CC-BLS381-FR-RETRY-V1");
        retry.extend_from_array(&digest);
        put_u32(&mut retry, counter);
        digest = env.crypto().sha256(&retry).to_array();
        if less_than_modulus(&digest) {
            return Ok(BytesN::from_array(env, &digest));
        }
    }
    Err(Error::DomainDerivationFailed)
}

fn statement_hash(env: &Env, proof: &Groth16Proof, inputs: &Vec<BytesN<32>>) -> BytesN<32> {
    let mut bytes = Bytes::new(env);
    bytes.extend_from_array(b"CC-BLS381-STATEMENT-V2");
    bytes.append(&proof.to_xdr(env));
    bytes.append(&inputs.to_xdr(env));
    env.crypto().sha256(&bytes).into()
}

fn nullifier(
    env: &Env,
    inventory_root: &BytesN<32>,
    accepted_root: &BytesN<32>,
    policy_root: &BytesN<32>,
) -> BytesN<32> {
    let mut bytes = Bytes::new(env);
    bytes.extend_from_array(b"CC-BLS381-SETTLEMENT-NULLIFIER-V2");
    bytes.extend_from_array(&inventory_root.to_array());
    bytes.extend_from_array(&accepted_root.to_array());
    bytes.extend_from_array(&policy_root.to_array());
    env.crypto().sha256(&bytes).into()
}

fn load_inventory(
    env: &Env,
    inventory_contract: &Address,
    inventory_round_id: &BytesN<32>,
) -> Result<InventoryRoundSnapshot, Error> {
    let args: Vec<Val> = Vec::from_array(env, [inventory_round_id.clone().into_val(env)]);
    match env.try_invoke_contract::<InventoryRoundSnapshot, soroban_sdk::Error>(
        inventory_contract,
        &Symbol::new(env, "get_round"),
        args,
    ) {
        Ok(Ok(snapshot)) => Ok(snapshot),
        _ => Err(Error::BadInventoryState),
    }
}

fn participants_from_snapshot(
    env: &Env,
    snapshot: &InventoryRoundSnapshot,
) -> Result<Vec<Address>, Error> {
    if snapshot.participants.len() < 2 || snapshot.participants.len() > MAX_PARTICIPANTS {
        return Err(Error::BadInventoryState);
    }
    let mut participants = Vec::new(env);
    for index in 0..snapshot.participants.len() {
        let participant = snapshot
            .participants
            .get(index)
            .ok_or(Error::BadInventoryState)?;
        if index > 0
            && snapshot
                .participants
                .get(index - 1)
                .ok_or(Error::BadInventoryState)?
                .address
                >= participant.address
        {
            return Err(Error::BadInventoryState);
        }
        participants.push_back(participant.address);
    }
    Ok(participants)
}

fn ensure_inventory_unchanged(env: &Env, round: &Round) -> Result<(), Error> {
    let snapshot = load_inventory(env, &round.inventory_contract, &round.inventory_round_id)?;
    if snapshot.id != round.inventory_round_id
        || snapshot.state != InventoryRoundState::Sealed
        || snapshot.inventory_root != Some(round.inventory_root.clone())
        || snapshot.accepted_root != Some(round.accepted_root.clone())
        || snapshot.policy_root != round.policy_root
        || snapshot.declared_count != round.declared_count
        || snapshot.accepted_count != round.accepted_count
        || snapshot.expires_ledger != round.expires_ledger
        || participants_from_snapshot(env, &snapshot)? != round.participants
    {
        return Err(Error::BadInventoryState);
    }
    Ok(())
}

fn load_bounded_inventory_page(
    env: &Env,
    inventory_contract: &Address,
    inventory_round_id: &BytesN<32>,
) -> Result<Vec<InventoryObligation>, Error> {
    let args: Vec<Val> = Vec::from_array(
        env,
        [
            inventory_round_id.clone().into_val(env),
            0u32.into_val(env),
            4u32.into_val(env),
        ],
    );
    match env.try_invoke_contract::<Vec<InventoryObligation>, soroban_sdk::Error>(
        inventory_contract,
        &Symbol::new(env, "get_inventory_page"),
        args,
    ) {
        Ok(Ok(records)) => Ok(records),
        _ => Err(Error::BadInventoryState),
    }
}

fn load_bounded_opening_root_v2(
    env: &Env,
    inventory_contract: &Address,
    inventory_round_id: &BytesN<32>,
) -> Result<InventoryOpeningAttestationRootV2, Error> {
    let args: Vec<Val> = Vec::from_array(env, [inventory_round_id.clone().into_val(env)]);
    match env.try_invoke_contract::<Option<InventoryOpeningAttestationRootV2>, soroban_sdk::Error>(
        inventory_contract,
        &Symbol::new(env, "get_opening_root_v2_bounded4"),
        args,
    ) {
        Ok(Ok(Some(root))) => Ok(root),
        _ => Err(Error::OpeningAttestationMissing),
    }
}

fn validate_bounded_opening_root_v2(
    root: &InventoryOpeningAttestationRootV2,
    snapshot: &InventoryRoundSnapshot,
    inventory_round_id: &BytesN<32>,
) -> Result<(), Error> {
    if root.encoding_version != 2
        || root.max_records != 4
        || root.round_id != *inventory_round_id
        || root.policy_root != snapshot.policy_root
        || snapshot.inventory_root.as_ref() != Some(&root.inventory_root)
        || root.expires_ledger != snapshot.expires_ledger
        || root.declared_count != 4
        || root.accepted_count != 4
    {
        return Err(Error::OpeningAttestationMismatch);
    }
    Ok(())
}

struct BoundedInventoryBinding<'a> {
    inventory_contract: &'a Address,
    inventory_round_id: &'a BytesN<32>,
    expected_inventory_root: &'a BytesN<32>,
    expected_accepted_root: &'a BytesN<32>,
    expected_policy_root: &'a BytesN<32>,
    expected_expires_ledger: u32,
    expected_participants: &'a Vec<Address>,
}

fn validate_bounded_inventory(
    env: &Env,
    binding: BoundedInventoryBinding<'_>,
) -> Result<(InventoryRoundSnapshot, Vec<InventoryObligation>), Error> {
    let snapshot = load_inventory(env, binding.inventory_contract, binding.inventory_round_id)?;
    if snapshot.id != *binding.inventory_round_id
        || snapshot.state != InventoryRoundState::Sealed
        || snapshot.inventory_root.as_ref() != Some(binding.expected_inventory_root)
        || snapshot.accepted_root.as_ref() != Some(binding.expected_accepted_root)
        || snapshot.policy_root != *binding.expected_policy_root
        || snapshot.declared_count != 4
        || snapshot.accepted_count != 4
        || snapshot.expires_ledger != binding.expected_expires_ledger
        || participants_from_snapshot(env, &snapshot)? != binding.expected_participants.clone()
        || snapshot.participants.len() != 3
    {
        return Err(Error::UnsupportedBoundedInventory);
    }
    let records =
        load_bounded_inventory_page(env, binding.inventory_contract, binding.inventory_round_id)?;
    if records.len() != 4 {
        return Err(Error::UnsupportedBoundedInventory);
    }
    let p0 = binding
        .expected_participants
        .get(0)
        .ok_or(Error::BadInventoryState)?;
    let p1 = binding
        .expected_participants
        .get(1)
        .ok_or(Error::BadInventoryState)?;
    let p2 = binding
        .expected_participants
        .get(2)
        .ok_or(Error::BadInventoryState)?;
    let expected_parties = [
        (p0.clone(), p1.clone()),
        (p1.clone(), p2.clone()),
        (p2.clone(), p0.clone()),
        (p0, p1),
    ];
    for index in 0..4 {
        let record = records.get(index).ok_or(Error::BadInventoryState)?;
        let (debtor, creditor) = &expected_parties[index as usize];
        if record.state != InventoryObligationState::Accepted
            // Clearing's canonical edge order is the bytewise obligation-ID
            // order. This fixed-slot circuit assigns topology by slot, so do
            // not accept a registration-order permutation that could make a
            // proof's edge index mean something different from the optimizer.
            || (index > 0
                && records
                    .get(index - 1)
                    .ok_or(Error::BadInventoryState)?
                    .id
                    >= record.id)
            || record.debtor != debtor.clone()
            || record.creditor != creditor.clone()
            || !less_than_bn254_modulus(&record.commitment.to_array())
        {
            return Err(Error::BoundedRecordMismatch);
        }
        for previous in 0..index {
            if records.get(previous).ok_or(Error::BadInventoryState)?.id == record.id {
                return Err(Error::BoundedRecordMismatch);
            }
        }
    }
    for policy in snapshot.participants.iter() {
        if !less_than_bn254_modulus(&policy.commitment.to_array()) {
            return Err(Error::BoundedRecordMismatch);
        }
    }
    Ok((snapshot, records))
}

#[contract]
pub struct ConfidentialProofGate;

#[contractimpl]
impl ConfidentialProofGate {
    pub fn __constructor(
        env: Env,
        verifier: Address,
        inventory_contract: Address,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Verifier) {
            return Err(Error::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Verifier, &verifier);
        env.storage()
            .instance()
            .set(&DataKey::InventoryContract, &inventory_contract);
        let (threshold, extend) = ttl(&env);
        env.storage().instance().extend_ttl(threshold, extend);
        Ok(())
    }

    /// Every participant authorizes a sealed round in the configured inventory
    /// contract. Roots, participants and expiry are read from that contract,
    /// not accepted as caller-supplied values. The returned domain tag is the
    /// candidate circuit's public input zero.
    pub fn open_round(
        env: Env,
        id: BytesN<32>,
        inventory_round_id: BytesN<32>,
    ) -> Result<BytesN<32>, Error> {
        let round_key = DataKey::Round(id.clone());
        if env.storage().persistent().has(&round_key) {
            return Err(Error::RoundExists);
        }
        let inventory_contract: Address = env
            .storage()
            .instance()
            .get(&DataKey::InventoryContract)
            .ok_or(Error::BadState)?;
        let snapshot = load_inventory(&env, &inventory_contract, &inventory_round_id)?;
        if snapshot.id != inventory_round_id
            || snapshot.state != InventoryRoundState::Sealed
            || snapshot.expires_ledger <= env.ledger().sequence()
            || snapshot.declared_count > MAX_OBLIGATIONS
            || snapshot.accepted_count > snapshot.declared_count
        {
            return Err(Error::BadInventoryState);
        }
        let participants = participants_from_snapshot(&env, &snapshot)?;
        let inventory_root = snapshot
            .inventory_root
            .clone()
            .ok_or(Error::BadInventoryState)?;
        let accepted_root = snapshot
            .accepted_root
            .clone()
            .ok_or(Error::BadInventoryState)?;
        let policy_root = snapshot.policy_root.clone();
        let expires_ledger = snapshot.expires_ledger;
        for participant in participants.iter() {
            participant.require_auth();
        }
        let verifier: Address = env
            .storage()
            .instance()
            .get(&DataKey::Verifier)
            .ok_or(Error::BadState)?;
        let domain_tag = derive_domain_tag(
            &env,
            DomainBinding {
                verifier: &verifier,
                inventory_contract: &inventory_contract,
                inventory_round_id: &inventory_round_id,
                id: &id,
                participants: &participants,
                inventory_root: &inventory_root,
                accepted_root: &accepted_root,
                policy_root: &policy_root,
                declared_count: snapshot.declared_count,
                accepted_count: snapshot.accepted_count,
                expires_ledger,
            },
        )?;
        let round = Round {
            id,
            state: RoundState::Open,
            participants,
            inventory_contract,
            inventory_round_id,
            inventory_root,
            accepted_root,
            policy_root,
            declared_count: snapshot.declared_count,
            accepted_count: snapshot.accepted_count,
            expires_ledger,
            domain_tag: domain_tag.clone(),
            statement_hash: None,
            nullifier: None,
        };
        env.storage().persistent().set(&round_key, &round);
        bump(&env, &round_key);
        Ok(domain_tag)
    }

    /// All participants authorize exactly the same proof and five public
    /// inputs. The configured verifier is called fail-closed; a failed nested
    /// invocation aborts this transaction before persistent state is changed.
    pub fn verify_round(
        env: Env,
        id: BytesN<32>,
        proof: Groth16Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<BytesN<32>, Error> {
        let round_key = DataKey::Round(id.clone());
        let mut round: Round = env
            .storage()
            .persistent()
            .get(&round_key)
            .ok_or(Error::RoundMissing)?;
        bump(&env, &round_key);
        if round.state != RoundState::Open {
            return Err(Error::RoundNotOpen);
        }
        if env.ledger().sequence() > round.expires_ledger {
            return Err(Error::RoundExpired);
        }
        if public_inputs.len() != 5 {
            return Err(Error::BadPublicInputs);
        }
        if public_inputs.get(0).ok_or(Error::BadPublicInputs)? != round.domain_tag {
            return Err(Error::WrongDomainTag);
        }
        ensure_inventory_unchanged(&env, &round)?;
        for participant in round.participants.iter() {
            participant.require_auth();
        }
        let nullifier = nullifier(
            &env,
            &round.inventory_root,
            &round.accepted_root,
            &round.policy_root,
        );
        let nullifier_key = DataKey::Nullifier(nullifier.clone());
        if env.storage().persistent().has(&nullifier_key) {
            return Err(Error::Replay);
        }
        let verifier: Address = env
            .storage()
            .instance()
            .get(&DataKey::Verifier)
            .ok_or(Error::BadState)?;
        let args: Vec<Val> = Vec::from_array(
            &env,
            [proof.into_val(&env), public_inputs.clone().into_val(&env)],
        );
        let call = env.try_invoke_contract::<(), soroban_sdk::Error>(
            &verifier,
            &Symbol::new(&env, "require_valid"),
            args,
        );
        if !matches!(call, Ok(Ok(()))) {
            return Err(Error::InvalidProof);
        }
        let digest = statement_hash(&env, &proof, &public_inputs);
        env.storage().persistent().set(&nullifier_key, &id);
        bump(&env, &nullifier_key);
        round.state = RoundState::Verified;
        round.statement_hash = Some(digest.clone());
        round.nullifier = Some(nullifier.clone());
        env.storage().persistent().set(&round_key, &round);
        ProofAuthorized {
            id,
            nullifier: nullifier.clone(),
            statement_hash: digest,
        }
        .publish(&env);
        Ok(nullifier)
    }

    /// Opens the separate fixed four-record BN254 proof path. The domain tag
    /// binds network, contracts, round IDs, expiry, roster and policy versions
    /// while avoiding a circular dependency on commitments included in roots.
    /// This gate has no settlement method and cannot move assets.
    pub fn open_bounded_output_round(
        env: Env,
        id: BytesN<32>,
        inventory_round_id: BytesN<32>,
    ) -> Result<BytesN<32>, Error> {
        let round_key = DataKey::BoundedOutputRound(id.clone());
        if env.storage().persistent().has(&round_key) {
            return Err(Error::RoundExists);
        }
        let inventory_contract: Address = env
            .storage()
            .instance()
            .get(&DataKey::InventoryContract)
            .ok_or(Error::BadState)?;
        let snapshot = load_inventory(&env, &inventory_contract, &inventory_round_id)?;
        if snapshot.state != InventoryRoundState::Sealed
            || snapshot.expires_ledger <= env.ledger().sequence()
        {
            return Err(Error::BadInventoryState);
        }
        let participants = participants_from_snapshot(&env, &snapshot)?;
        if participants.len() != 3 || snapshot.declared_count != 4 || snapshot.accepted_count != 4 {
            return Err(Error::UnsupportedBoundedInventory);
        }
        for participant in participants.iter() {
            participant.require_auth();
        }
        let inventory_root = snapshot
            .inventory_root
            .clone()
            .ok_or(Error::BadInventoryState)?;
        let accepted_root = snapshot
            .accepted_root
            .clone()
            .ok_or(Error::BadInventoryState)?;
        let verifier: Address = env
            .storage()
            .instance()
            .get(&DataKey::Verifier)
            .ok_or(Error::BadState)?;
        let (checked_snapshot, _) = validate_bounded_inventory(
            &env,
            BoundedInventoryBinding {
                inventory_contract: &inventory_contract,
                inventory_round_id: &inventory_round_id,
                expected_inventory_root: &inventory_root,
                expected_accepted_root: &accepted_root,
                expected_policy_root: &snapshot.policy_root,
                expected_expires_ledger: snapshot.expires_ledger,
                expected_participants: &participants,
            },
        )?;
        let opening_root =
            load_bounded_opening_root_v2(&env, &inventory_contract, &inventory_round_id)?;
        validate_bounded_opening_root_v2(&opening_root, &checked_snapshot, &inventory_round_id)?;
        let domain_tag = derive_bounded_output_domain_tag(
            &env,
            &verifier,
            &inventory_contract,
            &inventory_round_id,
            &id,
            &checked_snapshot,
        )?;
        let round = BoundedOutputRound {
            id,
            state: BoundedOutputState::Open,
            participants,
            inventory_contract,
            inventory_round_id,
            inventory_root,
            accepted_root,
            policy_root: snapshot.policy_root,
            opening_accepted_root: opening_root.accepted_root,
            opening_attestation_root: opening_root.attestation_root,
            expires_ledger: snapshot.expires_ledger,
            domain_tag: domain_tag.clone(),
            statement_hash: None,
            nullifier: None,
        };
        env.storage().persistent().set(&round_key, &round);
        bump(&env, &round_key);
        Ok(domain_tag)
    }

    /// Verifies the experimental 18-field output relation against the exact
    /// current sealed four-record inventory, all three policy commitments, and
    /// the immutable V2 root covering all four creditor assertions. Public
    /// participant net outputs and aggregate objectives remain visible. The
    /// creditor assertions do not prove decryption. No financial state or asset
    /// transfer is performed.
    pub fn verify_bounded_output_round(
        env: Env,
        id: BytesN<32>,
        proof: Bn254Groth16Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<BytesN<32>, Error> {
        let round_key = DataKey::BoundedOutputRound(id.clone());
        let mut round: BoundedOutputRound = env
            .storage()
            .persistent()
            .get(&round_key)
            .ok_or(Error::RoundMissing)?;
        bump(&env, &round_key);
        if round.state != BoundedOutputState::Open {
            return Err(Error::RoundNotOpen);
        }
        if env.ledger().sequence() > round.expires_ledger {
            return Err(Error::RoundExpired);
        }
        if public_inputs.len() != 18 {
            return Err(Error::BadPublicInputs);
        }
        if public_inputs.get(0).ok_or(Error::BadPublicInputs)? != round.domain_tag {
            return Err(Error::WrongDomainTag);
        }
        let (snapshot, records) = validate_bounded_inventory(
            &env,
            BoundedInventoryBinding {
                inventory_contract: &round.inventory_contract,
                inventory_round_id: &round.inventory_round_id,
                expected_inventory_root: &round.inventory_root,
                expected_accepted_root: &round.accepted_root,
                expected_policy_root: &round.policy_root,
                expected_expires_ledger: round.expires_ledger,
                expected_participants: &round.participants,
            },
        )?;
        let opening_root = load_bounded_opening_root_v2(
            &env,
            &round.inventory_contract,
            &round.inventory_round_id,
        )?;
        validate_bounded_opening_root_v2(&opening_root, &snapshot, &round.inventory_round_id)?;
        if opening_root.accepted_root != round.opening_accepted_root
            || opening_root.attestation_root != round.opening_attestation_root
        {
            return Err(Error::OpeningAttestationMismatch);
        }
        let verifier: Address = env
            .storage()
            .instance()
            .get(&DataKey::Verifier)
            .ok_or(Error::BadState)?;
        if derive_bounded_output_domain_tag(
            &env,
            &verifier,
            &round.inventory_contract,
            &round.inventory_round_id,
            &round.id,
            &snapshot,
        )? != round.domain_tag
        {
            return Err(Error::BadInventoryState);
        }
        for index in 0..4 {
            let record = records.get(index).ok_or(Error::BadInventoryState)?;
            if public_inputs.get(1 + index).ok_or(Error::BadPublicInputs)?
                != bounded_record_id_scalar(&env, &round.domain_tag, &record.id)?
                || public_inputs.get(5 + index).ok_or(Error::BadPublicInputs)? != record.commitment
            {
                return Err(Error::BoundedRecordMismatch);
            }
        }
        for index in 0..3 {
            let policy = snapshot
                .participants
                .get(index)
                .ok_or(Error::BadInventoryState)?;
            if public_inputs.get(9 + index).ok_or(Error::BadPublicInputs)? != policy.commitment {
                return Err(Error::BoundedRecordMismatch);
            }
        }
        for participant in round.participants.iter() {
            participant.require_auth();
        }
        let mut nullifier_bytes = Bytes::new(&env);
        nullifier_bytes.extend_from_array(b"CC-BOUNDED-OUTPUT-NULLIFIER-V1");
        nullifier_bytes.extend_from_array(&round.inventory_root.to_array());
        nullifier_bytes.extend_from_array(&round.accepted_root.to_array());
        nullifier_bytes.extend_from_array(&round.policy_root.to_array());
        nullifier_bytes.extend_from_array(&round.opening_accepted_root.to_array());
        nullifier_bytes.extend_from_array(&round.opening_attestation_root.to_array());
        let nullifier: BytesN<32> = env.crypto().sha256(&nullifier_bytes).into();
        let nullifier_key = DataKey::BoundedOutputNullifier(nullifier.clone());
        if env.storage().persistent().has(&nullifier_key) {
            return Err(Error::Replay);
        }
        let args: Vec<Val> = Vec::from_array(
            &env,
            [
                proof.clone().into_val(&env),
                public_inputs.clone().into_val(&env),
            ],
        );
        let call = env.try_invoke_contract::<(), soroban_sdk::Error>(
            &verifier,
            &Symbol::new(&env, "require_valid"),
            args,
        );
        if !matches!(call, Ok(Ok(()))) {
            return Err(Error::InvalidProof);
        }
        let mut statement = Bytes::new(&env);
        statement.extend_from_array(b"CC-BOUNDED-OUTPUT-STATEMENT-V1");
        statement.append(&proof.to_xdr(&env));
        statement.append(&public_inputs.to_xdr(&env));
        let statement_hash: BytesN<32> = env.crypto().sha256(&statement).into();
        env.storage().persistent().set(&nullifier_key, &id);
        bump(&env, &nullifier_key);
        round.state = BoundedOutputState::Verified;
        round.statement_hash = Some(statement_hash.clone());
        round.nullifier = Some(nullifier.clone());
        env.storage().persistent().set(&round_key, &round);
        BoundedOutputAuthorized {
            id,
            nullifier: nullifier.clone(),
            statement_hash,
        }
        .publish(&env);
        Ok(nullifier)
    }

    pub fn cancel_bounded_output_round(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let key = DataKey::BoundedOutputRound(id);
        let mut round: BoundedOutputRound = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::RoundMissing)?;
        bump(&env, &key);
        if round.state != BoundedOutputState::Open {
            return Err(Error::BadState);
        }
        for participant in round.participants.iter() {
            participant.require_auth();
        }
        round.state = BoundedOutputState::Cancelled;
        env.storage().persistent().set(&key, &round);
        Ok(())
    }

    pub fn get_bounded_output_round(env: Env, id: BytesN<32>) -> Result<BoundedOutputRound, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::BoundedOutputRound(id))
            .ok_or(Error::RoundMissing)
    }

    pub fn cancel_round(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let key = DataKey::Round(id);
        let mut round: Round = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::RoundMissing)?;
        bump(&env, &key);
        if round.state != RoundState::Open {
            return Err(Error::BadState);
        }
        for participant in round.participants.iter() {
            participant.require_auth();
        }
        round.state = RoundState::Cancelled;
        env.storage().persistent().set(&key, &round);
        Ok(())
    }

    pub fn expire_round(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let key = DataKey::Round(id);
        let mut round: Round = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::RoundMissing)?;
        bump(&env, &key);
        if round.state != RoundState::Open {
            return Err(Error::BadState);
        }
        if env.ledger().sequence() <= round.expires_ledger {
            return Err(Error::RoundExpired);
        }
        round.state = RoundState::Expired;
        env.storage().persistent().set(&key, &round);
        Ok(())
    }

    pub fn get_round(env: Env, id: BytesN<32>) -> Result<Round, Error> {
        let key = DataKey::Round(id);
        let round = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::RoundMissing)?;
        bump(&env, &key);
        Ok(round)
    }

    pub fn verifier(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Verifier)
            .ok_or(Error::BadState)
    }

    pub fn inventory_contract(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::InventoryContract)
            .ok_or(Error::BadState)
    }
}

#[cfg(test)]
mod test;
