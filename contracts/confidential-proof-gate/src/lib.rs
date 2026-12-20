#![no_std]

//! Experimental stateful envelope around a separately deployed Groth16 verifier.
//!
//! Participants approve a context-bound public statement, and this contract
//! invokes a verifier selected at construction. It does not prove that the
//! candidate circuit's aggregate commitments are derived from the accepted
//! inventory root, does not expose settlement outputs, and does not transfer
//! assets. It is an authorization and replay-control component for experiments,
//! not a complete confidential clearing or settlement protocol.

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

#[contractevent]
pub struct ProofAuthorized {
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
