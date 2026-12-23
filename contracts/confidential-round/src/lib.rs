#![no_std]
//! Inventory for one private three-party round.
//!
//! Party `i` owes party `(i + 1) % 3` in slot `i`. The contract records who
//! takes part, commitments to each debt and to each party's limits, and the
//! encrypted openings addressed to the people allowed to read them. It never
//! receives an amount, and it never moves money.

#[cfg(test)]
extern crate std;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, Bytes,
    BytesN, Env, Vec,
};

const LEDGERS_PER_DAY: u32 = 17_280;
const KEEP_DAYS: u32 = 60;
/// A round must finish within a week, so old encrypted terms cannot linger.
const MAX_ROUND_LEDGERS: u32 = 7 * LEDGERS_PER_DAY;
/// Fixed ciphertext lengths: a ciphertext's size reveals nothing.
const DEBT_ENVELOPE_BYTES: u32 = 125;
const POLICY_ENVELOPE_BYTES: u32 = 221;

const BN254_FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    RoundExists = 1,
    RoundMissing = 2,
    BadParticipants = 3,
    BadExpiry = 4,
    RoundExpired = 5,
    NotParticipant = 6,
    AlreadyJoined = 7,
    NotAllJoined = 8,
    BadSlot = 9,
    DebtNotOpen = 10,
    DebtMissing = 11,
    CommitmentMismatch = 12,
    BadCommitment = 13,
    BadEnvelope = 14,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DebtState {
    Empty = 0,
    Proposed = 1,
    Accepted = 2,
    Rejected = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Debt {
    pub state: DebtState,
    /// Rises with each proposal, so a rejected record id is never used again.
    pub version: u32,
    pub record_id: BytesN<32>,
    pub commitment: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Party {
    pub address: Address,
    /// X25519 public key; `None` until the party joins.
    pub encryption_key: Option<BytesN<32>>,
    pub policy: Option<BytesN<32>>,
    pub policy_version: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub id: BytesN<32>,
    pub coordinator: Address,
    pub coordinator_key: BytesN<32>,
    pub token: Address,
    pub expires_ledger: u32,
    pub parties: Vec<Party>,
    pub debts: Vec<Debt>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DebtEnvelopes {
    pub to_creditor: Bytes,
    pub to_coordinator: Bytes,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Envelopes {
    pub debts: Vec<Option<DebtEnvelopes>>,
    pub policies: Vec<Option<Bytes>>,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Round(BytesN<32>),
    Debt(BytesN<32>, u32),
    Policy(BytesN<32>, u32),
}

#[contractevent]
pub struct RoundChanged {
    #[topic]
    pub round_id: BytesN<32>,
}

fn store<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    let keep = (KEEP_DAYS * LEDGERS_PER_DAY).min(env.storage().max_ttl());
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(key, keep / 2, keep);
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Round, Error> {
    env.storage()
        .persistent()
        .get(&Key::Round(id.clone()))
        .ok_or(Error::RoundMissing)
}

fn load_live(env: &Env, id: &BytesN<32>) -> Result<Round, Error> {
    let round = load(env, id)?;
    if env.ledger().sequence() > round.expires_ledger {
        return Err(Error::RoundExpired);
    }
    Ok(round)
}

fn save(env: &Env, round: &Round) {
    store(env, &Key::Round(round.id.clone()), round);
    RoundChanged {
        round_id: round.id.clone(),
    }
    .publish(env);
}

fn check_scalar(value: &BytesN<32>) -> Result<(), Error> {
    // Arrays compare lexicographically, which is numeric order in big-endian.
    if value.to_array() < BN254_FR_MODULUS {
        Ok(())
    } else {
        Err(Error::BadCommitment)
    }
}

fn check_len(envelope: &Bytes, expected: u32) -> Result<(), Error> {
    if envelope.len() == expected {
        Ok(())
    } else {
        Err(Error::BadEnvelope)
    }
}

fn joined(round: &Round) -> Result<(), Error> {
    if round.parties.iter().all(|p| p.encryption_key.is_some()) {
        Ok(())
    } else {
        Err(Error::NotAllJoined)
    }
}

fn party_index(round: &Round, address: &Address) -> Result<u32, Error> {
    round
        .parties
        .iter()
        .position(|p| p.address == *address)
        .map(|i| i as u32)
        .ok_or(Error::NotParticipant)
}

fn debt_at(round: &Round, slot: u32) -> Result<Debt, Error> {
    round.debts.get(slot).ok_or(Error::BadSlot)
}

fn debtor(round: &Round, slot: u32) -> Result<Address, Error> {
    Ok(round.parties.get(slot).ok_or(Error::BadSlot)?.address)
}

fn creditor(round: &Round, slot: u32) -> Result<Address, Error> {
    let index = if slot == 2 { 0 } else { slot + 1 };
    Ok(round.parties.get(index).ok_or(Error::BadSlot)?.address)
}

/// `H` from spec/INTERFACE.md: SHA-256 with the top three bits cleared.
fn record_id(env: &Env, round: &Round, slot: u32, version: u32) -> Result<BytesN<32>, Error> {
    let mut bytes = Bytes::from_slice(env, b"CC-PRIVATE-ROUND-RECORD-V1");
    bytes.extend_from_array(&env.ledger().network_id().to_array());
    bytes.append(&env.current_contract_address().to_xdr(env));
    bytes.extend_from_array(&round.id.to_array());
    bytes.extend_from_array(&slot.to_be_bytes());
    bytes.extend_from_array(&version.to_be_bytes());
    bytes.append(&debtor(round, slot)?.to_xdr(env));
    bytes.append(&creditor(round, slot)?.to_xdr(env));
    let mut digest = env.crypto().sha256(&bytes).to_array();
    digest[0] &= 0x1f;
    Ok(BytesN::from_array(env, &digest))
}

#[contract]
pub struct ConfidentialRound;

#[contractimpl]
impl ConfidentialRound {
    /// Fixes the three parties, the token and the expiry. The coordinator reads
    /// every amount and makes the proof, but cannot move anyone's money.
    pub fn open_round(
        env: Env,
        coordinator: Address,
        coordinator_key: BytesN<32>,
        round_id: BytesN<32>,
        token: Address,
        participants: Vec<Address>,
        expires_ledger: u32,
    ) -> Result<(), Error> {
        coordinator.require_auth();
        if env
            .storage()
            .persistent()
            .has(&Key::Round(round_id.clone()))
        {
            return Err(Error::RoundExists);
        }
        if participants.len() != 3 {
            return Err(Error::BadParticipants);
        }
        let now = env.ledger().sequence();
        if expires_ledger <= now || expires_ledger - now > MAX_ROUND_LEDGERS {
            return Err(Error::BadExpiry);
        }
        let mut parties = Vec::new(&env);
        let mut debts = Vec::new(&env);
        let zero = BytesN::from_array(&env, &[0; 32]);
        for address in participants.iter() {
            if parties.iter().any(|p: Party| p.address == address) {
                return Err(Error::BadParticipants);
            }
            parties.push_back(Party {
                address,
                encryption_key: None,
                policy: None,
                policy_version: 0,
            });
            debts.push_back(Debt {
                state: DebtState::Empty,
                version: 0,
                record_id: zero.clone(),
                commitment: zero.clone(),
            });
        }
        save(
            &env,
            &Round {
                id: round_id,
                coordinator,
                coordinator_key,
                token,
                expires_ledger,
                parties,
                debts,
            },
        );
        Ok(())
    }

    /// A named party consents to take part and publishes its encryption key.
    pub fn join_round(
        env: Env,
        round_id: BytesN<32>,
        party: Address,
        encryption_key: BytesN<32>,
    ) -> Result<(), Error> {
        party.require_auth();
        let mut round = load_live(&env, &round_id)?;
        let index = party_index(&round, &party)?;
        let mut entry = round.parties.get(index).ok_or(Error::NotParticipant)?;
        if entry.encryption_key.is_some() {
            return Err(Error::AlreadyJoined);
        }
        entry.encryption_key = Some(encryption_key);
        round.parties.set(index, entry);
        save(&env, &round);
        Ok(())
    }

    /// The debtor commits to an amount and sends its opening, encrypted, to the
    /// creditor and the coordinator. Allowed once, and again after a rejection.
    pub fn propose_debt(
        env: Env,
        round_id: BytesN<32>,
        slot: u32,
        commitment: BytesN<32>,
        to_creditor: Bytes,
        to_coordinator: Bytes,
    ) -> Result<(), Error> {
        let mut round = load_live(&env, &round_id)?;
        debtor(&round, slot)?.require_auth();
        joined(&round)?;
        let previous = debt_at(&round, slot)?;
        if !matches!(previous.state, DebtState::Empty | DebtState::Rejected) {
            return Err(Error::DebtNotOpen);
        }
        check_scalar(&commitment)?;
        check_len(&to_creditor, DEBT_ENVELOPE_BYTES)?;
        check_len(&to_coordinator, DEBT_ENVELOPE_BYTES)?;
        let version = previous.version + 1;
        let debt = Debt {
            state: DebtState::Proposed,
            version,
            record_id: record_id(&env, &round, slot, version)?,
            commitment,
        };
        round.debts.set(slot, debt);
        store(
            &env,
            &Key::Debt(round_id, slot),
            &DebtEnvelopes {
                to_creditor,
                to_coordinator,
            },
        );
        save(&env, &round);
        Ok(())
    }

    /// The creditor accepts this exact commitment. Acceptance is final.
    pub fn accept_debt(
        env: Env,
        round_id: BytesN<32>,
        slot: u32,
        commitment: BytesN<32>,
    ) -> Result<(), Error> {
        Self::answer(&env, round_id, slot, Some(commitment))
    }

    pub fn reject_debt(env: Env, round_id: BytesN<32>, slot: u32) -> Result<(), Error> {
        Self::answer(&env, round_id, slot, None)
    }

    /// Commits to a party's private limits. Replacing them makes any proof
    /// built on the old limits fail.
    pub fn set_policy(
        env: Env,
        round_id: BytesN<32>,
        party: Address,
        commitment: BytesN<32>,
        to_coordinator: Bytes,
    ) -> Result<(), Error> {
        party.require_auth();
        let mut round = load_live(&env, &round_id)?;
        let index = party_index(&round, &party)?;
        joined(&round)?;
        check_scalar(&commitment)?;
        check_len(&to_coordinator, POLICY_ENVELOPE_BYTES)?;
        let mut entry = round.parties.get(index).ok_or(Error::NotParticipant)?;
        entry.policy = Some(commitment);
        entry.policy_version += 1;
        round.parties.set(index, entry);
        store(&env, &Key::Policy(round_id, index), &to_coordinator);
        save(&env, &round);
        Ok(())
    }

    pub fn get_round(env: Env, round_id: BytesN<32>) -> Result<Round, Error> {
        load(&env, &round_id)
    }

    pub fn get_envelopes(env: Env, round_id: BytesN<32>) -> Result<Envelopes, Error> {
        load(&env, &round_id)?;
        let mut debts = Vec::new(&env);
        let mut policies = Vec::new(&env);
        for index in 0..3 {
            let store = env.storage().persistent();
            debts.push_back(store.get(&Key::Debt(round_id.clone(), index)));
            policies.push_back(store.get(&Key::Policy(round_id.clone(), index)));
        }
        Ok(Envelopes { debts, policies })
    }

    /// The id the next proposal in this slot will receive. A debtor needs it to
    /// build the commitment.
    pub fn next_record_id(env: Env, round_id: BytesN<32>, slot: u32) -> Result<BytesN<32>, Error> {
        let round = load(&env, &round_id)?;
        record_id(&env, &round, slot, debt_at(&round, slot)?.version + 1)
    }
}

impl ConfidentialRound {
    fn answer(
        env: &Env,
        round_id: BytesN<32>,
        slot: u32,
        accept: Option<BytesN<32>>,
    ) -> Result<(), Error> {
        let mut round = load_live(env, &round_id)?;
        creditor(&round, slot)?.require_auth();
        let mut debt = debt_at(&round, slot)?;
        if debt.state != DebtState::Proposed {
            return Err(Error::DebtMissing);
        }
        debt.state = match accept {
            Some(commitment) if commitment != debt.commitment => {
                return Err(Error::CommitmentMismatch)
            }
            Some(_) => DebtState::Accepted,
            None => DebtState::Rejected,
        };
        round.debts.set(slot, debt);
        save(env, &round);
        Ok(())
    }
}

#[cfg(test)]
mod test;
