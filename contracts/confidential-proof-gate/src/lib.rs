#![no_std]
//! Settles one private three-party round.
//!
//! Money moves only with a valid proof and every signature, exactly as proven,
//! once. The caller supplies a proof and its public inputs, never a transfer
//! list: inputs are compared with chain state, and payments are derived from
//! the net positions the proof establishes.

#[cfg(test)]
extern crate std;

use confidential_round_types::{DebtState, Round};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, xdr::ToXdr, Address,
    Bytes, BytesN, Env, IntoVal, Symbol, Val, Vec,
};

mod confidential_round_types;

const LEDGERS_PER_DAY: u32 = 17_280;
const KEEP_DAYS: u32 = 60;
const PUBLIC_INPUTS: u32 = 16;
const MAX_AMOUNT: i64 = 1_000_000;
const NET_OFFSET: i64 = 1 << 20;
const MAX_DECIMALS: u32 = 18;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    RoundUnavailable = 1,
    AlreadySettled = 2,
    RoundExpired = 3,
    NotReady = 4,
    BadPublicInputs = 5,
    WrongDomain = 6,
    RecordMismatch = 7,
    CommitmentMismatch = 8,
    InvalidProof = 9,
    BadNets = 10,
    BadToken = 11,
}

/// Wire-compatible with the verifier's `Groth16Proof`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub from: Address,
    pub to: Address,
    /// In the token's smallest unit, as transferred.
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settlement {
    pub ledger: u32,
    pub token: Address,
    pub payments: Vec<Payment>,
    pub residual_commitments: Vec<BytesN<32>>,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Verifier,
    Inventory,
    Settlement(BytesN<32>),
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub round_id: BytesN<32>,
    pub residual_commitments: Vec<BytesN<32>>,
}

fn configured(env: &Env, key: &Key) -> Result<Address, Error> {
    let store = env.storage().instance();
    let keep = (KEEP_DAYS * LEDGERS_PER_DAY).min(env.storage().max_ttl());
    store.extend_ttl(keep / 2, keep);
    store.get(key).ok_or(Error::RoundUnavailable)
}

fn load_round(env: &Env, inventory: &Address, round_id: &BytesN<32>) -> Result<Round, Error> {
    let args: Vec<Val> = Vec::from_array(env, [round_id.into_val(env)]);
    match env.try_invoke_contract::<Round, soroban_sdk::Error>(
        inventory,
        &Symbol::new(env, "get_round"),
        args,
    ) {
        Ok(Ok(round))
            if round.id == *round_id && round.parties.len() == 3 && round.debts.len() == 3 =>
        {
            Ok(round)
        }
        _ => Err(Error::RoundUnavailable),
    }
}

/// Binds a proof to this network, gate, verifier, inventory, token, round,
/// expiry and ordered parties. `H` is defined in spec/INTERFACE.md.
fn domain(env: &Env, verifier: &Address, inventory: &Address, round: &Round) -> BytesN<32> {
    let mut bytes = Bytes::from_slice(env, b"CC-PRIVATE-ROUND-DOMAIN-V1");
    bytes.extend_from_array(&env.ledger().network_id().to_array());
    bytes.append(&env.current_contract_address().to_xdr(env));
    bytes.append(&verifier.to_xdr(env));
    bytes.append(&inventory.to_xdr(env));
    bytes.append(&round.token.clone().to_xdr(env));
    bytes.extend_from_array(&round.id.to_array());
    bytes.extend_from_array(&round.expires_ledger.to_be_bytes());
    for party in round.parties.iter() {
        bytes.append(&party.address.to_xdr(env));
    }
    let mut digest = env.crypto().sha256(&bytes).to_array();
    digest[0] &= 0x1f;
    BytesN::from_array(env, &digest)
}

/// Reads `net + NET_OFFSET`. The proof already bounds it; anything outside the
/// range is refused here too rather than trusted.
fn decode_net(encoded: &BytesN<32>) -> Result<i64, Error> {
    let bytes = encoded.to_array();
    let (high, low) = bytes.split_at(28);
    if high.iter().any(|b| *b != 0) {
        return Err(Error::BadNets);
    }
    let raw = low.iter().fold(0i64, |n, b| (n << 8) | i64::from(*b));
    let net = raw - NET_OFFSET;
    if !(-MAX_AMOUNT..=MAX_AMOUNT).contains(&net) {
        return Err(Error::BadNets);
    }
    Ok(net)
}

/// The only way a payment is created: walk payers, then receivers, in party
/// order. With three parties the result is unique.
fn payments(env: &Env, round: &Round, nets: [i64; 3], unit: i128) -> Result<Vec<Payment>, Error> {
    if nets.iter().sum::<i64>() != 0 {
        return Err(Error::BadNets);
    }
    let mut left = nets;
    let mut out = Vec::new(env);
    for from in 0..3usize {
        for to in 0..3usize {
            if left[from] > 0 && left[to] < 0 {
                let amount = left[from].min(-left[to]);
                left[from] -= amount;
                left[to] += amount;
                out.push_back(Payment {
                    from: round.parties.get_unchecked(from as u32).address,
                    to: round.parties.get_unchecked(to as u32).address,
                    amount: i128::from(amount) * unit,
                });
            }
        }
    }
    Ok(out)
}

#[contract]
pub struct ConfidentialProofGate;

#[contractimpl]
impl ConfidentialProofGate {
    pub fn __constructor(env: Env, verifier: Address, inventory: Address) {
        env.storage().instance().set(&Key::Verifier, &verifier);
        env.storage().instance().set(&Key::Inventory, &inventory);
    }

    /// Public input 0 for this round. Parties need it to build commitments.
    pub fn domain_tag(env: Env, round_id: BytesN<32>) -> Result<BytesN<32>, Error> {
        let inventory = configured(&env, &Key::Inventory)?;
        let verifier = configured(&env, &Key::Verifier)?;
        let round = load_round(&env, &inventory, &round_id)?;
        Ok(domain(&env, &verifier, &inventory, &round))
    }

    /// Verifies and settles in one atomic transaction. Any failure, including a
    /// party without enough tokens, reverts everything.
    pub fn settle_private(
        env: Env,
        round_id: BytesN<32>,
        proof: Proof,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<Settlement, Error> {
        let inventory = configured(&env, &Key::Inventory)?;
        let verifier = configured(&env, &Key::Verifier)?;
        let used = Key::Settlement(round_id.clone());
        if env.storage().persistent().has(&used) {
            return Err(Error::AlreadySettled);
        }
        let round = load_round(&env, &inventory, &round_id)?;
        let now = env.ledger().sequence();
        if now > round.expires_ledger {
            return Err(Error::RoundExpired);
        }

        // Every input the chain already knows must match the chain.
        if public_inputs.len() != PUBLIC_INPUTS {
            return Err(Error::BadPublicInputs);
        }
        let input = |index: u32| public_inputs.get_unchecked(index);
        if input(0) != domain(&env, &verifier, &inventory, &round) {
            return Err(Error::WrongDomain);
        }
        for index in 0..3 {
            let debt = round.debts.get_unchecked(index);
            let party = round.parties.get_unchecked(index);
            if debt.state != DebtState::Accepted {
                return Err(Error::NotReady);
            }
            if input(1 + index) != debt.record_id {
                return Err(Error::RecordMismatch);
            }
            if input(4 + index) != debt.commitment
                || input(7 + index) != party.policy.ok_or(Error::NotReady)?
            {
                return Err(Error::CommitmentMismatch);
            }
        }

        // Each signature covers this call with these exact arguments, and a
        // payer's signature also covers its exact transfers.
        for party in round.parties.iter() {
            party.address.require_auth();
        }

        let args: Vec<Val> = Vec::from_array(
            &env,
            [proof.into_val(&env), public_inputs.clone().into_val(&env)],
        );
        if !matches!(
            env.try_invoke_contract::<(), soroban_sdk::Error>(
                &verifier,
                &Symbol::new(&env, "require_valid"),
                args,
            ),
            Ok(Ok(()))
        ) {
            return Err(Error::InvalidProof);
        }

        let nets = [
            decode_net(&input(13))?,
            decode_net(&input(14))?,
            decode_net(&input(15))?,
        ];
        let token = token::Client::new(&env, &round.token);
        let decimals = token.decimals();
        if decimals > MAX_DECIMALS {
            return Err(Error::BadToken);
        }
        let settlement = Settlement {
            ledger: now,
            token: round.token.clone(),
            payments: payments(&env, &round, nets, 10i128.pow(decimals))?,
            residual_commitments: public_inputs.slice(10..13),
        };

        // Mark the round used before calling out to the token.
        let keep = (KEEP_DAYS * LEDGERS_PER_DAY).min(env.storage().max_ttl());
        env.storage().persistent().set(&used, &settlement);
        env.storage().persistent().extend_ttl(&used, keep / 2, keep);
        for payment in settlement.payments.iter() {
            token.transfer(&payment.from, &payment.to, &payment.amount);
        }
        Settled {
            round_id,
            residual_commitments: settlement.residual_commitments.clone(),
        }
        .publish(&env);
        Ok(settlement)
    }

    pub fn get_settlement(env: Env, round_id: BytesN<32>) -> Option<Settlement> {
        env.storage().persistent().get(&Key::Settlement(round_id))
    }

    pub fn config(env: Env) -> Result<(Address, Address), Error> {
        Ok((
            configured(&env, &Key::Verifier)?,
            configured(&env, &Key::Inventory)?,
        ))
    }
}

#[cfg(test)]
mod test;
