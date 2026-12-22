#![no_std]

//! Confidential inventory lifecycle for Clearing Confidential.
//!
//! This contract records participant identities, versioned policy commitments,
//! obligation commitments and ciphertext digests. It deliberately does not
//! accept plaintext amounts, verify clearing optimality, or transfer assets.
//! The inventory roots are complete only relative to obligations declared to
//! this contract in the named round.

#[cfg(test)]
extern crate std;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, xdr::ToXdr, Address, Bytes, BytesN, Env,
    Vec,
};

const BUMP_DAYS_LEDGERS: u32 = 17_280;
const EXTEND_TO_DAYS: u32 = 60;
const MAX_PARTICIPANTS: u32 = 64;
const MAX_OBLIGATIONS: u32 = 512;
const MAX_INVENTORY_PAGE_SIZE: u32 = 32;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    BadLimit = 2,
    RoundExists = 3,
    RoundMissing = 4,
    RoundNotOpen = 5,
    RoundExpired = 6,
    BadParticipants = 7,
    NotParticipant = 8,
    SelfObligation = 9,
    ObligationExists = 10,
    ObligationMissing = 11,
    StaleVersion = 12,
    BadState = 13,
    TooManyObligations = 14,
    UnresolvedObligations = 15,
    RootMismatch = 16,
    OpeningAttestationMissing = 17,
    OpeningAttestationMismatch = 18,
    OpeningRootAlreadySealed = 19,
    ProofBoundedLimit = 20,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RoundState {
    Open = 0,
    Sealed = 1,
    Cancelled = 2,
    Expired = 3,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ObligationState {
    Proposed = 0,
    Accepted = 1,
    Rejected = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParticipantPolicy {
    pub address: Address,
    pub version: u32,
    pub commitment: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub id: BytesN<32>,
    pub state: RoundState,
    pub participants: Vec<ParticipantPolicy>,
    pub policy_root: BytesN<32>,
    pub expires_ledger: u32,
    pub inventory_root: Option<BytesN<32>>,
    pub accepted_root: Option<BytesN<32>>,
    pub declared_count: u32,
    pub accepted_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ObligationCommitment {
    pub id: BytesN<32>,
    pub debtor: Address,
    pub creditor: Address,
    pub commitment: BytesN<32>,
    pub ciphertext_hash: BytesN<32>,
    pub version: u32,
    pub state: ObligationState,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InventoryRoots {
    pub inventory_root: BytesN<32>,
    pub accepted_root: BytesN<32>,
    pub declared_count: u32,
    pub accepted_count: u32,
    pub unresolved_count: u32,
}

/// Public metadata-only participant assertion that one creditor accepted the
/// exact sealed commitment and ciphertext digest at one mutable record version.
/// No plaintext opening, key, or signature bytes are stored by the contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OpeningAttestation {
    pub round_id: BytesN<32>,
    pub id: BytesN<32>,
    pub creditor: Address,
    pub record_version: u32,
    pub commitment: BytesN<32>,
    pub ciphertext_hash: BytesN<32>,
    pub digest: BytesN<32>,
}

/// Aggregate of all accepted-record attestations, explicitly bound to the
/// exact sealed inventory roots and counts.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OpeningAttestationRoot {
    pub round_id: BytesN<32>,
    pub policy_root: BytesN<32>,
    pub inventory_root: BytesN<32>,
    pub accepted_root: BytesN<32>,
    pub attestation_root: BytesN<32>,
    pub expires_ledger: u32,
    pub declared_count: u32,
    pub accepted_count: u32,
}

/// Versioned compact commitment for the four-record proof research profile.
/// The accepted root derives from the full stateful inventory root, whose
/// record encoding includes every obligation state. The attestation root uses
/// four fixed digest slots, with all rejected/unoccupied slots set to zero.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BoundedOpeningAttestationRootV2 {
    pub encoding_version: u32,
    pub max_records: u32,
    pub round_id: BytesN<32>,
    pub policy_root: BytesN<32>,
    pub inventory_root: BytesN<32>,
    pub accepted_root: BytesN<32>,
    pub attestation_root: BytesN<32>,
    pub expires_ledger: u32,
    pub declared_count: u32,
    pub accepted_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    MaxObligations,
    Round(BytesN<32>),
    Inventory(BytesN<32>),
    Obligation(BytesN<32>, BytesN<32>),
    OpeningAttestation(BytesN<32>, BytesN<32>),
    OpeningAttestationRoot(BytesN<32>),
    OpeningAttestationRootV2(BytesN<32>),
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

fn load_round(env: &Env, id: &BytesN<32>) -> Result<Round, Error> {
    let key = DataKey::Round(id.clone());
    let value = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::RoundMissing)?;
    bump(env, &key);
    Ok(value)
}

fn save_round(env: &Env, round: &Round) {
    let key = DataKey::Round(round.id.clone());
    env.storage().persistent().set(&key, round);
    bump(env, &key);
}

fn load_obligation(
    env: &Env,
    round_id: &BytesN<32>,
    id: &BytesN<32>,
) -> Result<ObligationCommitment, Error> {
    let key = DataKey::Obligation(round_id.clone(), id.clone());
    let value = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::ObligationMissing)?;
    bump(env, &key);
    Ok(value)
}

fn save_obligation(env: &Env, round_id: &BytesN<32>, item: &ObligationCommitment) {
    let key = DataKey::Obligation(round_id.clone(), item.id.clone());
    env.storage().persistent().set(&key, item);
    bump(env, &key);
}

fn put_u32(bytes: &mut Bytes, value: u32) {
    bytes.extend_from_array(&value.to_be_bytes());
}

fn is_participant(participants: &Vec<ParticipantPolicy>, address: &Address) -> bool {
    participants
        .iter()
        .any(|participant| participant.address == *address)
}

fn policy_root(env: &Env, id: &BytesN<32>, participants: &Vec<ParticipantPolicy>) -> BytesN<32> {
    let mut bytes = Bytes::new(env);
    bytes.extend_from_array(b"CC-POLICY-ROOT-V1");
    bytes.extend_from_array(&env.ledger().network_id().to_array());
    bytes.append(&env.current_contract_address().to_xdr(env));
    bytes.extend_from_array(&id.to_array());
    put_u32(&mut bytes, participants.len());
    for participant in participants.iter() {
        bytes.append(&participant.address.to_xdr(env));
        put_u32(&mut bytes, participant.version);
        bytes.extend_from_array(&participant.commitment.to_array());
    }
    env.crypto().sha256(&bytes).into()
}

fn record_bytes(env: &Env, item: &ObligationCommitment) -> Bytes {
    let mut bytes = Bytes::new(env);
    bytes.extend_from_array(&item.id.to_array());
    bytes.append(&item.debtor.clone().to_xdr(env));
    bytes.append(&item.creditor.clone().to_xdr(env));
    bytes.extend_from_array(&item.commitment.to_array());
    bytes.extend_from_array(&item.ciphertext_hash.to_array());
    put_u32(&mut bytes, item.version);
    bytes.extend_from_array(&(item.state as u32).to_be_bytes());
    bytes
}

fn opening_attestation_digest(
    env: &Env,
    round_id: &BytesN<32>,
    item: &ObligationCommitment,
) -> BytesN<32> {
    let mut bytes = Bytes::new(env);
    bytes.extend_from_array(b"CC-RECIPIENT-OPENING-ATTESTATION-V2");
    bytes.extend_from_array(&env.ledger().network_id().to_array());
    bytes.append(&env.current_contract_address().to_xdr(env));
    bytes.extend_from_array(&round_id.to_array());
    bytes.extend_from_array(&item.id.to_array());
    bytes.append(&item.creditor.clone().to_xdr(env));
    put_u32(&mut bytes, item.version);
    bytes.extend_from_array(&item.commitment.to_array());
    bytes.extend_from_array(&item.ciphertext_hash.to_array());
    env.crypto().sha256(&bytes).into()
}

fn calculate_opening_attestation_root(
    env: &Env,
    round: &Round,
    ids: &Vec<BytesN<32>>,
    expected_inventory_root: &BytesN<32>,
    expected_accepted_root: &BytesN<32>,
) -> Result<BytesN<32>, Error> {
    let mut inventory_header = Bytes::new(env);
    inventory_header.extend_from_array(b"CC-ROUND-INVENTORY-V1");
    inventory_header.extend_from_array(&env.ledger().network_id().to_array());
    inventory_header.append(&env.current_contract_address().to_xdr(env));
    inventory_header.append(&round.id.clone().to_xdr(env));
    inventory_header.extend_from_array(&round.policy_root.to_array());
    inventory_header.extend_from_array(&round.expires_ledger.to_be_bytes());
    put_u32(&mut inventory_header, ids.len());
    let mut inventory_bytes = inventory_header.clone();
    let mut accepted_bytes = inventory_header;
    accepted_bytes.extend_from_array(b"ACCEPTED");

    let mut bytes = Bytes::new(env);
    bytes.extend_from_array(b"CC-OPENING-ATTESTATION-ROOT-V1");
    bytes.extend_from_array(&env.ledger().network_id().to_array());
    bytes.append(&env.current_contract_address().to_xdr(env));
    bytes.extend_from_array(&round.id.to_array());
    bytes.extend_from_array(&round.policy_root.to_array());
    bytes.extend_from_array(&expected_inventory_root.to_array());
    bytes.extend_from_array(&expected_accepted_root.to_array());
    put_u32(&mut bytes, round.expires_ledger);
    put_u32(&mut bytes, round.declared_count);
    put_u32(&mut bytes, round.accepted_count);

    let mut accepted_count = 0u32;
    for id in ids.iter() {
        let item = load_obligation(env, &round.id, &id)?;
        let encoded_record = record_bytes(env, &item);
        inventory_bytes.append(&encoded_record);
        match item.state {
            ObligationState::Accepted => {
                accepted_count = accepted_count.checked_add(1).ok_or(Error::BadState)?;
                accepted_bytes.append(&encoded_record);
                let key = DataKey::OpeningAttestation(round.id.clone(), item.id.clone());
                let attestation: OpeningAttestation = env
                    .storage()
                    .persistent()
                    .get(&key)
                    .ok_or(Error::OpeningAttestationMissing)?;
                bump(env, &key);
                let expected_digest = opening_attestation_digest(env, &round.id, &item);
                if attestation.round_id != round.id
                    || attestation.id != item.id
                    || attestation.creditor != item.creditor
                    || attestation.record_version != item.version
                    || attestation.commitment != item.commitment
                    || attestation.ciphertext_hash != item.ciphertext_hash
                    || attestation.digest != expected_digest
                {
                    return Err(Error::OpeningAttestationMismatch);
                }
                bytes.extend_from_array(&item.id.to_array());
                put_u32(&mut bytes, item.version);
                bytes.append(&item.creditor.to_xdr(env));
                bytes.extend_from_array(&item.commitment.to_array());
                bytes.extend_from_array(&item.ciphertext_hash.to_array());
                bytes.extend_from_array(&attestation.digest.to_array());
            }
            ObligationState::Rejected => {}
            ObligationState::Proposed => return Err(Error::UnresolvedObligations),
        }
    }
    if ids.len() != round.declared_count || accepted_count != round.accepted_count {
        return Err(Error::RootMismatch);
    }
    let calculated_inventory_root: BytesN<32> = env.crypto().sha256(&inventory_bytes).into();
    let calculated_accepted_root: BytesN<32> = env.crypto().sha256(&accepted_bytes).into();
    if calculated_inventory_root != round.inventory_root.clone().ok_or(Error::RootMismatch)?
        || calculated_accepted_root != round.accepted_root.clone().ok_or(Error::RootMismatch)?
        || round.inventory_root.as_ref() != Some(expected_inventory_root)
        || round.accepted_root.as_ref() != Some(expected_accepted_root)
    {
        return Err(Error::RootMismatch);
    }
    Ok(env.crypto().sha256(&bytes).into())
}

/// Compute the bounded V2 roots without enumerating all 2^n accepted subsets.
/// Inventory V1 already commits every ordered record including its state, so
/// the accepted-set root can safely bind that inventory plus the accepted
/// count. The four fixed attestation slots keep Noir circuit shape independent
/// of the accepted mask while preserving exact record order.
fn calculate_bounded_opening_roots_v2(
    env: &Env,
    round: &Round,
    ids: &Vec<BytesN<32>>,
    expected_inventory_root: &BytesN<32>,
) -> Result<(BytesN<32>, BytesN<32>), Error> {
    if ids.len() > 4 {
        return Err(Error::ProofBoundedLimit);
    }

    let mut inventory_header = Bytes::new(env);
    inventory_header.extend_from_array(b"CC-ROUND-INVENTORY-V1");
    inventory_header.extend_from_array(&env.ledger().network_id().to_array());
    inventory_header.append(&env.current_contract_address().to_xdr(env));
    inventory_header.append(&round.id.clone().to_xdr(env));
    inventory_header.extend_from_array(&round.policy_root.to_array());
    inventory_header.extend_from_array(&round.expires_ledger.to_be_bytes());
    put_u32(&mut inventory_header, ids.len());
    let mut inventory_bytes = inventory_header.clone();
    let mut accepted_bytes = inventory_header;
    accepted_bytes.extend_from_array(b"ACCEPTED");

    let mut accepted_count = 0u32;
    let mut slots = Bytes::new(env);
    for id in ids.iter() {
        let item = load_obligation(env, &round.id, &id)?;
        let encoded_record = record_bytes(env, &item);
        inventory_bytes.append(&encoded_record);
        match item.state {
            ObligationState::Accepted => {
                accepted_count = accepted_count.checked_add(1).ok_or(Error::BadState)?;
                accepted_bytes.append(&encoded_record);
                let key = DataKey::OpeningAttestation(round.id.clone(), item.id.clone());
                let attestation: OpeningAttestation = env
                    .storage()
                    .persistent()
                    .get(&key)
                    .ok_or(Error::OpeningAttestationMissing)?;
                bump(env, &key);
                let expected_digest = opening_attestation_digest(env, &round.id, &item);
                if attestation.round_id != round.id
                    || attestation.id != item.id
                    || attestation.creditor != item.creditor
                    || attestation.record_version != item.version
                    || attestation.commitment != item.commitment
                    || attestation.ciphertext_hash != item.ciphertext_hash
                    || attestation.digest != expected_digest
                {
                    return Err(Error::OpeningAttestationMismatch);
                }
                slots.extend_from_array(&expected_digest.to_array());
            }
            ObligationState::Rejected => slots.extend_from_array(&[0u8; 32]),
            ObligationState::Proposed => return Err(Error::UnresolvedObligations),
        }
    }
    let calculated_inventory_root: BytesN<32> = env.crypto().sha256(&inventory_bytes).into();
    let calculated_accepted_root: BytesN<32> = env.crypto().sha256(&accepted_bytes).into();
    if ids.len() != round.declared_count
        || accepted_count != round.accepted_count
        || calculated_inventory_root != expected_inventory_root.clone()
        || round.accepted_root.as_ref() != Some(&calculated_accepted_root)
    {
        return Err(Error::RootMismatch);
    }
    while slots.len() < 4 * 32 {
        slots.extend_from_array(&[0u8; 32]);
    }

    let mut accepted_bytes = Bytes::new(env);
    accepted_bytes.extend_from_array(b"CC-ROUND-ACCEPTED-SET-V2-BOUNDED4");
    accepted_bytes.extend_from_array(&env.ledger().network_id().to_array());
    accepted_bytes.append(&env.current_contract_address().to_xdr(env));
    accepted_bytes.extend_from_array(&round.id.to_array());
    accepted_bytes.extend_from_array(&round.policy_root.to_array());
    accepted_bytes.extend_from_array(&expected_inventory_root.to_array());
    accepted_bytes.extend_from_array(&round.expires_ledger.to_be_bytes());
    put_u32(&mut accepted_bytes, round.declared_count);
    put_u32(&mut accepted_bytes, accepted_count);
    let accepted_root: BytesN<32> = env.crypto().sha256(&accepted_bytes).into();

    let mut opening_bytes = Bytes::new(env);
    opening_bytes.extend_from_array(b"CC-OPENING-ATTESTATION-ROOT-V2-BOUNDED4");
    opening_bytes.extend_from_array(&env.ledger().network_id().to_array());
    opening_bytes.append(&env.current_contract_address().to_xdr(env));
    opening_bytes.extend_from_array(&round.id.to_array());
    opening_bytes.extend_from_array(&round.policy_root.to_array());
    opening_bytes.extend_from_array(&expected_inventory_root.to_array());
    opening_bytes.extend_from_array(&accepted_root.to_array());
    opening_bytes.extend_from_array(&round.expires_ledger.to_be_bytes());
    put_u32(&mut opening_bytes, round.declared_count);
    put_u32(&mut opening_bytes, accepted_count);
    opening_bytes.append(&slots);
    let opening_root: BytesN<32> = env.crypto().sha256(&opening_bytes).into();
    Ok((accepted_root, opening_root))
}

fn calculate_roots(
    env: &Env,
    round: &Round,
    ids: &Vec<BytesN<32>>,
) -> Result<InventoryRoots, Error> {
    let mut header = Bytes::new(env);
    header.extend_from_array(b"CC-ROUND-INVENTORY-V1");
    header.extend_from_array(&env.ledger().network_id().to_array());
    header.append(&env.current_contract_address().to_xdr(env));
    header.append(&round.id.clone().to_xdr(env));
    header.extend_from_array(&round.policy_root.to_array());
    header.extend_from_array(&round.expires_ledger.to_be_bytes());
    put_u32(&mut header, ids.len());

    let mut all = header.clone();
    let mut accepted = header;
    accepted.extend_from_array(b"ACCEPTED");
    let mut accepted_count = 0u32;
    let mut unresolved_count = 0u32;
    for id in ids.iter() {
        let item = load_obligation(env, &round.id, &id)?;
        let bytes = record_bytes(env, &item);
        all.append(&bytes);
        match item.state {
            ObligationState::Accepted => {
                accepted_count += 1;
                accepted.append(&bytes);
            }
            ObligationState::Proposed => unresolved_count += 1,
            ObligationState::Rejected => {}
        }
    }
    Ok(InventoryRoots {
        inventory_root: env.crypto().sha256(&all).into(),
        accepted_root: env.crypto().sha256(&accepted).into(),
        declared_count: ids.len(),
        accepted_count,
        unresolved_count,
    })
}

#[contract]
pub struct ConfidentialRound;

#[contractimpl]
impl ConfidentialRound {
    pub fn __constructor(env: Env, max_obligations: u32) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::MaxObligations) {
            return Err(Error::AlreadyInitialized);
        }
        if max_obligations == 0 || max_obligations > MAX_OBLIGATIONS {
            return Err(Error::BadLimit);
        }
        env.storage()
            .instance()
            .set(&DataKey::MaxObligations, &max_obligations);
        let (threshold, extend) = ttl(&env);
        env.storage().instance().extend_ttl(threshold, extend);
        Ok(())
    }

    /// All listed participants sign the same round and policy commitments.
    pub fn open_round(
        env: Env,
        id: BytesN<32>,
        participants: Vec<ParticipantPolicy>,
        expires_ledger: u32,
    ) -> Result<BytesN<32>, Error> {
        if env.storage().persistent().has(&DataKey::Round(id.clone())) {
            return Err(Error::RoundExists);
        }
        if participants.len() < 2
            || participants.len() > MAX_PARTICIPANTS
            || expires_ledger <= env.ledger().sequence()
        {
            return Err(Error::BadParticipants);
        }
        for index in 0..participants.len() {
            let participant = participants.get(index).ok_or(Error::BadParticipants)?;
            if index > 0
                && participants
                    .get(index - 1)
                    .ok_or(Error::BadParticipants)?
                    .address
                    >= participant.address
            {
                return Err(Error::BadParticipants);
            }
            participant.address.require_auth();
        }
        let root = policy_root(&env, &id, &participants);
        let inventory_key = DataKey::Inventory(id.clone());
        env.storage()
            .persistent()
            .set(&inventory_key, &Vec::<BytesN<32>>::new(&env));
        bump(&env, &inventory_key);
        save_round(
            &env,
            &Round {
                id,
                state: RoundState::Open,
                participants,
                policy_root: root.clone(),
                expires_ledger,
                inventory_root: None,
                accepted_root: None,
                declared_count: 0,
                accepted_count: 0,
            },
        );
        Ok(root)
    }

    /// Debtor publishes only commitment and ciphertext hash; no amount or ciphertext is stored.
    pub fn register_obligation(
        env: Env,
        round_id: BytesN<32>,
        id: BytesN<32>,
        debtor: Address,
        creditor: Address,
        commitment: BytesN<32>,
        ciphertext_hash: BytesN<32>,
    ) -> Result<u32, Error> {
        let mut round = load_round(&env, &round_id)?;
        if round.state != RoundState::Open {
            return Err(Error::RoundNotOpen);
        }
        if round.expires_ledger < env.ledger().sequence() {
            return Err(Error::RoundExpired);
        }
        if debtor == creditor {
            return Err(Error::SelfObligation);
        }
        if !is_participant(&round.participants, &debtor)
            || !is_participant(&round.participants, &creditor)
        {
            return Err(Error::NotParticipant);
        }
        let max_obligations: u32 = env
            .storage()
            .instance()
            .get(&DataKey::MaxObligations)
            .ok_or(Error::BadLimit)?;
        let inventory_key = DataKey::Inventory(round_id.clone());
        let mut ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&inventory_key)
            .unwrap_or(Vec::new(&env));
        if ids.len() >= max_obligations {
            return Err(Error::TooManyObligations);
        }
        let obligation_key = DataKey::Obligation(round_id.clone(), id.clone());
        if env.storage().persistent().has(&obligation_key) {
            return Err(Error::ObligationExists);
        }
        debtor.require_auth();
        let item = ObligationCommitment {
            id,
            debtor,
            creditor,
            commitment,
            ciphertext_hash,
            version: 1,
            state: ObligationState::Proposed,
        };
        save_obligation(&env, &round_id, &item);
        ids.push_back(item.id.clone());
        env.storage().persistent().set(&inventory_key, &ids);
        bump(&env, &inventory_key);
        round.declared_count = ids.len();
        save_round(&env, &round);
        Ok(item.version)
    }

    pub fn accept_obligation(
        env: Env,
        round_id: BytesN<32>,
        id: BytesN<32>,
        expected_version: u32,
    ) -> Result<u32, Error> {
        let round = load_round(&env, &round_id)?;
        if round.state != RoundState::Open {
            return Err(Error::RoundNotOpen);
        }
        if round.expires_ledger < env.ledger().sequence() {
            return Err(Error::RoundExpired);
        }
        let mut item = load_obligation(&env, &round_id, &id)?;
        if item.version != expected_version {
            return Err(Error::StaleVersion);
        }
        if item.state != ObligationState::Proposed {
            return Err(Error::BadState);
        }
        item.creditor.require_auth();
        item.state = ObligationState::Accepted;
        item.version = item.version.checked_add(1).ok_or(Error::StaleVersion)?;
        save_obligation(&env, &round_id, &item);
        Ok(item.version)
    }

    pub fn reject_obligation(
        env: Env,
        round_id: BytesN<32>,
        id: BytesN<32>,
        expected_version: u32,
    ) -> Result<u32, Error> {
        let round = load_round(&env, &round_id)?;
        if round.state != RoundState::Open {
            return Err(Error::RoundNotOpen);
        }
        if round.expires_ledger < env.ledger().sequence() {
            return Err(Error::RoundExpired);
        }
        let mut item = load_obligation(&env, &round_id, &id)?;
        if item.version != expected_version {
            return Err(Error::StaleVersion);
        }
        if item.state != ObligationState::Proposed {
            return Err(Error::BadState);
        }
        item.creditor.require_auth();
        item.state = ObligationState::Rejected;
        item.version = item.version.checked_add(1).ok_or(Error::StaleVersion)?;
        save_obligation(&env, &round_id, &item);
        Ok(item.version)
    }

    /// Root preview is deterministic and binds declared records plus the accepted subset.
    pub fn preview_roots(env: Env, round_id: BytesN<32>) -> Result<InventoryRoots, Error> {
        let round = load_round(&env, &round_id)?;
        let key = DataKey::Inventory(round_id);
        let ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or(Vec::new(&env));
        bump(&env, &key);
        calculate_roots(&env, &round, &ids)
    }

    /// Every round participant authorizes the exact complete inventory and accepted-set roots.
    pub fn seal_round(
        env: Env,
        round_id: BytesN<32>,
        expected_inventory_root: BytesN<32>,
        expected_accepted_root: BytesN<32>,
    ) -> Result<(), Error> {
        let mut round = load_round(&env, &round_id)?;
        if round.state != RoundState::Open {
            return Err(Error::RoundNotOpen);
        }
        if round.expires_ledger < env.ledger().sequence() {
            return Err(Error::RoundExpired);
        }
        let key = DataKey::Inventory(round_id.clone());
        let ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or(Vec::new(&env));
        let roots = calculate_roots(&env, &round, &ids)?;
        if roots.unresolved_count != 0 {
            return Err(Error::UnresolvedObligations);
        }
        if roots.inventory_root != expected_inventory_root
            || roots.accepted_root != expected_accepted_root
        {
            return Err(Error::RootMismatch);
        }
        for participant in round.participants.iter() {
            participant.address.require_auth();
        }
        round.state = RoundState::Sealed;
        round.inventory_root = Some(roots.inventory_root);
        round.accepted_root = Some(roots.accepted_root);
        round.declared_count = roots.declared_count;
        round.accepted_count = roots.accepted_count;
        save_round(&env, &round);
        Ok(())
    }

    /// A creditor attests to its private opening of one exact accepted record.
    /// The contract stores only the public record metadata and a domain-separated
    /// digest; this does not prove that decryption or commitment opening succeeded.
    pub fn attest_accepted_opening(
        env: Env,
        round_id: BytesN<32>,
        id: BytesN<32>,
        expected_record_version: u32,
        expected_commitment: BytesN<32>,
        expected_ciphertext_hash: BytesN<32>,
    ) -> Result<BytesN<32>, Error> {
        let round = load_round(&env, &round_id)?;
        if round.state != RoundState::Sealed {
            return Err(Error::RoundNotOpen);
        }
        if round.expires_ledger < env.ledger().sequence() {
            return Err(Error::RoundExpired);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::OpeningAttestationRoot(round_id.clone()))
        {
            return Err(Error::OpeningRootAlreadySealed);
        }
        let item = load_obligation(&env, &round_id, &id)?;
        if item.state != ObligationState::Accepted
            || item.version != expected_record_version
            || item.commitment != expected_commitment
            || item.ciphertext_hash != expected_ciphertext_hash
        {
            return Err(Error::OpeningAttestationMismatch);
        }
        item.creditor.require_auth();
        let digest = opening_attestation_digest(&env, &round_id, &item);
        let key = DataKey::OpeningAttestation(round_id.clone(), id.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::OpeningAttestationMismatch);
        }
        env.storage().persistent().set(
            &key,
            &OpeningAttestation {
                round_id,
                id,
                creditor: item.creditor,
                record_version: item.version,
                commitment: item.commitment,
                ciphertext_hash: item.ciphertext_hash,
                digest: digest.clone(),
            },
        );
        bump(&env, &key);
        Ok(digest)
    }

    /// Seal one aggregate root after every accepted record has a creditor
    /// assertion. All participants authorize the root's binding to the sealed
    /// inventory, but it is not evidence that any private opening is valid.
    pub fn seal_opening_attestations(
        env: Env,
        round_id: BytesN<32>,
        expected_inventory_root: BytesN<32>,
        expected_accepted_root: BytesN<32>,
    ) -> Result<OpeningAttestationRoot, Error> {
        let round = load_round(&env, &round_id)?;
        if round.state != RoundState::Sealed {
            return Err(Error::RoundNotOpen);
        }
        if round.expires_ledger < env.ledger().sequence() {
            return Err(Error::RoundExpired);
        }
        if round.inventory_root.as_ref() != Some(&expected_inventory_root)
            || round.accepted_root.as_ref() != Some(&expected_accepted_root)
        {
            return Err(Error::RootMismatch);
        }
        let root_key = DataKey::OpeningAttestationRoot(round_id.clone());
        if env.storage().persistent().has(&root_key) {
            return Err(Error::OpeningRootAlreadySealed);
        }
        let inventory_key = DataKey::Inventory(round_id.clone());
        let ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&inventory_key)
            .unwrap_or(Vec::new(&env));
        bump(&env, &inventory_key);
        let attestation_root = calculate_opening_attestation_root(
            &env,
            &round,
            &ids,
            &expected_inventory_root,
            &expected_accepted_root,
        )?;
        for participant in round.participants.iter() {
            participant.address.require_auth();
        }
        let result = OpeningAttestationRoot {
            round_id: round_id.clone(),
            policy_root: round.policy_root,
            inventory_root: expected_inventory_root,
            accepted_root: expected_accepted_root,
            attestation_root,
            expires_ledger: round.expires_ledger,
            declared_count: round.declared_count,
            accepted_count: round.accepted_count,
        };
        env.storage().persistent().set(&root_key, &result);
        bump(&env, &root_key);
        Ok(result)
    }

    /// Seal the experimental fixed-four-slot root encoding used to reduce
    /// subset-dependent hashes in a bounded proof circuit. This is separate
    /// from V1 and does not authorize a proof or settlement.
    pub fn seal_opening_v2_bounded4(
        env: Env,
        round_id: BytesN<32>,
        expected_inventory_root: BytesN<32>,
    ) -> Result<BoundedOpeningAttestationRootV2, Error> {
        let round = load_round(&env, &round_id)?;
        if round.state != RoundState::Sealed {
            return Err(Error::RoundNotOpen);
        }
        if round.expires_ledger < env.ledger().sequence() {
            return Err(Error::RoundExpired);
        }
        if round.inventory_root.as_ref() != Some(&expected_inventory_root) {
            return Err(Error::RootMismatch);
        }
        let root_key = DataKey::OpeningAttestationRootV2(round_id.clone());
        if env.storage().persistent().has(&root_key) {
            return Err(Error::OpeningRootAlreadySealed);
        }
        let inventory_key = DataKey::Inventory(round_id.clone());
        let ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&inventory_key)
            .unwrap_or(Vec::new(&env));
        bump(&env, &inventory_key);
        let (accepted_root, attestation_root) =
            calculate_bounded_opening_roots_v2(&env, &round, &ids, &expected_inventory_root)?;
        for participant in round.participants.iter() {
            participant.address.require_auth();
        }
        let result = BoundedOpeningAttestationRootV2 {
            encoding_version: 2,
            max_records: 4,
            round_id: round_id.clone(),
            policy_root: round.policy_root,
            inventory_root: expected_inventory_root,
            accepted_root,
            attestation_root,
            expires_ledger: round.expires_ledger,
            declared_count: round.declared_count,
            accepted_count: round.accepted_count,
        };
        env.storage().persistent().set(&root_key, &result);
        bump(&env, &root_key);
        Ok(result)
    }

    pub fn get_opening_root_v2_bounded4(
        env: Env,
        round_id: BytesN<32>,
    ) -> Option<BoundedOpeningAttestationRootV2> {
        let key = DataKey::OpeningAttestationRootV2(round_id);
        let result: Option<BoundedOpeningAttestationRootV2> = env.storage().persistent().get(&key);
        if result.is_some() {
            bump(&env, &key);
        }
        result
    }

    pub fn cancel_round(env: Env, round_id: BytesN<32>) -> Result<(), Error> {
        let mut round = load_round(&env, &round_id)?;
        if round.state != RoundState::Open && round.state != RoundState::Sealed {
            return Err(Error::RoundNotOpen);
        }
        for participant in round.participants.iter() {
            participant.address.require_auth();
        }
        round.state = RoundState::Cancelled;
        save_round(&env, &round);
        Ok(())
    }

    pub fn expire_round(env: Env, round_id: BytesN<32>) -> Result<(), Error> {
        let mut round = load_round(&env, &round_id)?;
        if round.state != RoundState::Open && round.state != RoundState::Sealed {
            return Err(Error::RoundNotOpen);
        }
        if env.ledger().sequence() <= round.expires_ledger {
            return Err(Error::RoundExpired);
        }
        round.state = RoundState::Expired;
        save_round(&env, &round);
        Ok(())
    }

    pub fn get_round(env: Env, round_id: BytesN<32>) -> Result<Round, Error> {
        load_round(&env, &round_id)
    }

    pub fn get_obligation(
        env: Env,
        round_id: BytesN<32>,
        id: BytesN<32>,
    ) -> Result<ObligationCommitment, Error> {
        load_obligation(&env, &round_id, &id)
    }

    pub fn get_opening_attestation(
        env: Env,
        round_id: BytesN<32>,
        id: BytesN<32>,
    ) -> Result<OpeningAttestation, Error> {
        let key = DataKey::OpeningAttestation(round_id, id);
        let value = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::OpeningAttestationMissing)?;
        bump(&env, &key);
        Ok(value)
    }

    pub fn get_opening_attestation_root(
        env: Env,
        round_id: BytesN<32>,
    ) -> Result<OpeningAttestationRoot, Error> {
        let key = DataKey::OpeningAttestationRoot(round_id);
        let value = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::OpeningAttestationMissing)?;
        bump(&env, &key);
        Ok(value)
    }

    /// Read a bounded slice of the exact registration-order inventory. This
    /// exposes record metadata and commitments only; ciphertext and plaintext
    /// remain off chain. A client can enumerate every declared record without
    /// guessing IDs and compare the returned count with the sealed round.
    pub fn get_inventory_page(
        env: Env,
        round_id: BytesN<32>,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<ObligationCommitment>, Error> {
        let round = load_round(&env, &round_id)?;
        if limit == 0 || limit > MAX_INVENTORY_PAGE_SIZE {
            return Err(Error::BadLimit);
        }
        let inventory_key = DataKey::Inventory(round_id.clone());
        let ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&inventory_key)
            .unwrap_or(Vec::new(&env));
        bump(&env, &inventory_key);
        if offset > ids.len() || ids.len() != round.declared_count {
            return Err(Error::BadLimit);
        }
        let end = offset.saturating_add(limit).min(ids.len());
        let mut page = Vec::new(&env);
        for index in offset..end {
            let id = ids.get(index).ok_or(Error::BadState)?;
            page.push_back(load_obligation(&env, &round_id, &id)?);
        }
        Ok(page)
    }
}

#[cfg(test)]
mod test;
