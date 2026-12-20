#![no_std]
// `register` mirrors the specified public ABI (9 arguments). The remaining allows keep the audited source byte-for-byte
// equivalent to the build deployed on Testnet (contract v2, WASM sha256 1f2f963a...; v1 was f4f038b5...), so lint-only refactors are deliberately not applied.
#![allow(
    clippy::too_many_arguments,
    clippy::type_complexity,
    clippy::manual_range_contains,
    clippy::manual_find
)]
//! Clearing: obligation registry, per-participant settlement policies and exact-plan atomic
//! settlement on a single fixed Stellar asset contract. No admin, no upgrade path, no pooled funds:
//! settlement moves tokens directly from net payers to net receivers under each participant's own
//! authorization of the exact plan. See docs/spec/03_SOROBAN_PROTOCOL.md.
//!
//! The contract enforces *feasibility* (states, versions, policies, live balances, conservation,
//! deterministic transfers). It commits to a snapshot/certificate hash but does NOT verify
//! optimality on-chain; optimality is checked off-chain by an independent verifier.

mod events;
mod types;

use events::*;
use soroban_sdk::{contract, contractimpl, token, xdr::ToXdr, Address, Bytes, BytesN, Env, Vec};
pub use types::*;

const BUMP_DAYS_LEDGERS: u32 = 17_280; // 1 day at ~5 s/ledger
const EXTEND_TO_DAYS: u32 = 60;
const THRESHOLD_DAYS: u32 = 30;
const MAX_I128_BOUND: i128 = i128::MAX / 4;
const MAX_KEEP_ALIVE: u32 = 24;
/// ~1 year of 5-second ledgers
const MAX_BUDGET_PERIOD_LEDGERS: u32 = 6_307_200;

fn extend_to(env: &Env) -> u32 {
    let want = EXTEND_TO_DAYS * BUMP_DAYS_LEDGERS;
    let max = env.storage().max_ttl();
    if want > max {
        max
    } else {
        want
    }
}
fn threshold(env: &Env) -> u32 {
    let t = THRESHOLD_DAYS * BUMP_DAYS_LEDGERS;
    let e = extend_to(env);
    if t > e {
        e / 2
    } else {
        t
    }
}
fn bump<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
    env.storage()
        .persistent()
        .extend_ttl(key, threshold(env), extend_to(env));
}
fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(threshold(env), extend_to(env));
}

fn config(env: &Env) -> Result<Config, Error> {
    bump_instance(env);
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)
}

fn load_obligation(env: &Env, id: &BytesN<32>) -> Result<Obligation, Error> {
    let key = DataKey::Obligation(id.clone());
    let o: Obligation = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::ObligationNotFound)?;
    bump(env, &key);
    Ok(o)
}
fn save_obligation(env: &Env, o: &Obligation) {
    let key = DataKey::Obligation(o.id.clone());
    env.storage().persistent().set(&key, o);
    bump(env, &key);
}

/// Delegable lifecycle scopes. Spending authority (settle, pay_direct, policies, cancel, resolve) is NEVER delegable.
pub const SCOPE_REGISTER: u32 = 1;
pub const SCOPE_ACCEPT: u32 = 2;
pub const SCOPE_DISPUTE: u32 = 4;
pub const SCOPE_ALL: u32 = 7;
const MAX_DELEGATION_LEDGERS: u32 = 6_307_200;

/// The acting address must authorize; if it is not the party itself it must hold a live delegation covering `bit`.
fn authorize_actor(env: &Env, party: &Address, actor: &Address, bit: u32) -> Result<(), Error> {
    actor.require_auth();
    if actor == party {
        return Ok(());
    }
    let key = DataKey::Delegation(party.clone(), actor.clone());
    let d: Delegation = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NotDelegated)?;
    bump(env, &key);
    if d.scope & bit == 0 {
        return Err(Error::NotDelegated);
    }
    if d.expires_ledger < env.ledger().sequence() {
        return Err(Error::DelegationExpired);
    }
    Ok(())
}

fn check_version(o: &Obligation, expected: u32) -> Result<(), Error> {
    if o.version != expected {
        return Err(Error::StaleVersion);
    }
    Ok(())
}

// ---------- canonical byte encodings (must match docs/spec/CERTIFICATE_FORMAT.md and the TS/Rust SDKs) ----------

fn put_u32(b: &mut Bytes, v: u32) {
    b.extend_from_array(&v.to_be_bytes());
}
fn put_i128(b: &mut Bytes, v: i128) {
    b.extend_from_array(&v.to_be_bytes());
}
fn put_str(b: &mut Bytes, s: &[u8]) {
    put_u32(b, s.len() as u32);
    b.extend_from_slice(s);
}
fn put_dec(b: &mut Bytes, v: i128) {
    // canonical base-10 of a positive i128 (never negative here)
    let mut buf = [0u8; 40];
    let mut i = buf.len();
    let mut n = v as u128;
    if n == 0 {
        i -= 1;
        buf[i] = b'0';
    }
    while n > 0 {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
    }
    put_str(b, &buf[i..]);
}
fn put_addr_str(env: &Env, b: &mut Bytes, a: &Address) {
    let s = a.to_string();
    let len = s.len() as usize;
    let mut buf = [0u8; 64];
    s.copy_into_slice(&mut buf[..len]);
    put_str(b, &buf[..len]);
    let _ = env;
}

/// Deterministic batch identifier (and plan hash): domain-separated hash of the contract address and
/// every signed field of the plan except the id itself.
pub fn compute_plan_id(env: &Env, plan: &Plan) -> BytesN<32> {
    let mut b = Bytes::new(env);
    put_str(&mut b, b"CLEARING-BATCH-V1");
    b.append(&env.current_contract_address().to_xdr(env));
    put_u32(&mut b, plan.version);
    b.append(&plan.token.clone().to_xdr(env));
    put_u32(&mut b, plan.expires_ledger);
    b.extend_from_array(&plan.snapshot_hash.to_array());
    put_u32(&mut b, plan.objective_version);
    b.extend_from_array(&plan.cert_hash.to_array());
    b.extend_from_array(&plan.expected_transfers_hash.to_array());
    put_u32(&mut b, plan.clearings.len());
    for c in plan.clearings.iter() {
        b.extend_from_array(&c.id.to_array());
        put_u32(&mut b, c.expected_version);
        put_i128(&mut b, c.amount);
    }
    put_u32(&mut b, plan.participants.len());
    for p in plan.participants.iter() {
        b.append(&p.address.clone().to_xdr(env));
        put_u32(&mut b, p.expected_policy_version);
    }
    for n in plan.expected_net.iter() {
        put_i128(&mut b, n);
    }
    env.crypto().sha256(&b).into()
}

/// Deterministic two-pointer matching; `participants` and `net` are in canonical (ascending) order.
fn derive_transfers(
    env: &Env,
    participants: &Vec<Participant>,
    net: &Vec<i128>,
) -> Result<(Vec<(Address, Address, i128)>, BytesN<32>), Error> {
    let mut payers: Vec<(Address, i128)> = Vec::new(env);
    let mut receivers: Vec<(Address, i128)> = Vec::new(env);
    for i in 0..participants.len() {
        let v = net.get(i).ok_or(Error::BadPlan)?;
        let a = participants.get(i).ok_or(Error::BadPlan)?.address;
        if v > 0 {
            payers.push_back((a, v));
        } else if v < 0 {
            receivers.push_back((a, v.checked_neg().ok_or(Error::Overflow)?));
        }
    }
    let mut out: Vec<(Address, Address, i128)> = Vec::new(env);
    let (mut i, mut j) = (0u32, 0u32);
    let mut pr = payers.get(0);
    let mut rc = receivers.get(0);
    let mut hbuf = Bytes::new(env);
    let mut count: u32 = 0;
    let mut body = Bytes::new(env);
    while let (Some(p), Some(r)) = (pr.clone(), rc.clone()) {
        let m = if p.1 < r.1 { p.1 } else { r.1 };
        put_addr_str(env, &mut body, &p.0);
        put_addr_str(env, &mut body, &r.0);
        put_dec(&mut body, m);
        out.push_back((p.0.clone(), r.0.clone(), m));
        count += 1;
        let (pa, ra) = (p.1 - m, r.1 - m);
        pr = if pa == 0 {
            i += 1;
            payers.get(i)
        } else {
            Some((p.0, pa))
        };
        rc = if ra == 0 {
            j += 1;
            receivers.get(j)
        } else {
            Some((r.0, ra))
        };
    }
    put_str(&mut hbuf, b"CLEARING-TRANSFERS-V1");
    put_u32(&mut hbuf, count);
    hbuf.append(&body);
    Ok((out, env.crypto().sha256(&hbuf).into()))
}

#[contract]
pub struct ClearingContract;

#[contractimpl]
impl ClearingContract {
    /// Immutable configuration. `token` is the only asset this deployment can ever move.
    pub fn __constructor(
        env: Env,
        token: Address,
        config_version: u32,
        max_clearings: u32,
        max_participants: u32,
    ) {
        if max_clearings == 0
            || max_clearings > 256
            || max_participants < 2
            || max_participants > 128
            || config_version == 0
        {
            soroban_sdk::panic_with_error!(&env, Error::BadConfig);
        }
        // Metadata read doubles as a liveness check that `token` answers the SEP-41 interface.
        let decimals = token::TokenClient::new(&env, &token).decimals();
        let cfg = Config {
            token,
            config_version,
            max_clearings,
            max_participants,
            decimals,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        bump_instance(&env);
    }

    // ------------------------------------------------------------------ obligations

    #[allow(clippy::too_many_arguments)]
    pub fn register(
        env: Env,
        creditor: Address,
        debtor: Address,
        ref_hash: BytesN<32>,
        amount: i128,
        due: u64,
        partial_allowed: bool,
        priority: u32,
        doc_commitment: BytesN<32>,
    ) -> Result<BytesN<32>, Error> {
        Self::register_as(
            env,
            creditor.clone(),
            creditor,
            debtor,
            ref_hash,
            amount,
            due,
            partial_allowed,
            priority,
            doc_commitment,
        )
    }

    /// Register on behalf of `creditor`; `actor` is the creditor itself or a delegate holding SCOPE_REGISTER.
    #[allow(clippy::too_many_arguments)]
    pub fn register_as(
        env: Env,
        actor: Address,
        creditor: Address,
        debtor: Address,
        ref_hash: BytesN<32>,
        amount: i128,
        due: u64,
        partial_allowed: bool,
        priority: u32,
        doc_commitment: BytesN<32>,
    ) -> Result<BytesN<32>, Error> {
        config(&env)?;
        authorize_actor(&env, &creditor, &actor, SCOPE_REGISTER)?;
        if amount <= 0 || amount > MAX_I128_BOUND {
            return Err(Error::InvalidAmount);
        }
        if creditor == debtor {
            return Err(Error::SelfObligation);
        }
        if priority > 1_000_000 {
            return Err(Error::InvalidPriority);
        }
        let rk = DataKey::RefKey(creditor.clone(), ref_hash.clone());
        if env.storage().persistent().has(&rk) {
            return Err(Error::DuplicateReference);
        }
        let mut pre = Bytes::new(&env);
        put_str(&mut pre, b"CLEARING-OBLIGATION-V1");
        pre.append(&env.current_contract_address().to_xdr(&env));
        pre.append(&creditor.clone().to_xdr(&env));
        pre.extend_from_array(&ref_hash.to_array());
        let id: BytesN<32> = env.crypto().sha256(&pre).into();
        let ledger = env.ledger().sequence();
        let o = Obligation {
            id: id.clone(),
            version: 1,
            debtor: debtor.clone(),
            creditor: creditor.clone(),
            original_amount: amount,
            remaining: amount,
            state: State::Proposed,
            due,
            partial_allowed,
            priority,
            doc_commitment,
            created_ledger: ledger,
            updated_ledger: ledger,
        };
        // Persistent tombstone-style reference key: never temporary, never removed.
        env.storage().persistent().set(&rk, &id);
        bump(&env, &rk);
        save_obligation(&env, &o);
        Registered {
            id: id.clone(),
            creditor,
            debtor,
            amount,
            version: 1,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn accept(env: Env, id: BytesN<32>, expected_version: u32) -> Result<(), Error> {
        let o = load_obligation(&env, &id)?;
        Self::accept_as(env, o.debtor, id, expected_version)
    }

    /// `actor` is the debtor itself or a delegate holding SCOPE_ACCEPT.
    pub fn accept_as(
        env: Env,
        actor: Address,
        id: BytesN<32>,
        expected_version: u32,
    ) -> Result<(), Error> {
        config(&env)?;
        let mut o = load_obligation(&env, &id)?;
        authorize_actor(&env, &o.debtor, &actor, SCOPE_ACCEPT)?;
        check_version(&o, expected_version)?;
        if o.state != State::Proposed {
            return Err(Error::InvalidState);
        }
        Self::transition(&env, &mut o, State::Accepted)?;
        StateChanged {
            id,
            state: State::Accepted,
            version: o.version,
            remaining: o.remaining,
        }
        .publish(&env);
        Ok(())
    }

    pub fn reject(env: Env, id: BytesN<32>, expected_version: u32) -> Result<(), Error> {
        let o = load_obligation(&env, &id)?;
        Self::reject_as(env, o.debtor, id, expected_version)
    }

    /// `actor` is the debtor itself or a delegate holding SCOPE_ACCEPT.
    pub fn reject_as(
        env: Env,
        actor: Address,
        id: BytesN<32>,
        expected_version: u32,
    ) -> Result<(), Error> {
        config(&env)?;
        let mut o = load_obligation(&env, &id)?;
        authorize_actor(&env, &o.debtor, &actor, SCOPE_ACCEPT)?;
        check_version(&o, expected_version)?;
        if o.state != State::Proposed {
            return Err(Error::InvalidState);
        }
        Self::transition(&env, &mut o, State::Rejected)?;
        StateChanged {
            id,
            state: State::Rejected,
            version: o.version,
            remaining: o.remaining,
        }
        .publish(&env);
        Ok(())
    }

    /// Either party may freeze an accepted obligation. A frozen obligation cannot be settled.
    pub fn dispute(
        env: Env,
        id: BytesN<32>,
        expected_version: u32,
        caller: Address,
    ) -> Result<(), Error> {
        Self::dispute_as(env, caller.clone(), id, expected_version, caller)
    }

    /// `actor` is the party itself or its delegate holding SCOPE_DISPUTE; `caller` names which party disputes.
    pub fn dispute_as(
        env: Env,
        actor: Address,
        id: BytesN<32>,
        expected_version: u32,
        caller: Address,
    ) -> Result<(), Error> {
        config(&env)?;
        let mut o = load_obligation(&env, &id)?;
        if caller != o.debtor && caller != o.creditor {
            return Err(Error::NotAParty);
        }
        authorize_actor(&env, &caller, &actor, SCOPE_DISPUTE)?;
        check_version(&o, expected_version)?;
        if o.state != State::Accepted {
            return Err(Error::InvalidState);
        }
        Self::transition(&env, &mut o, State::Disputed)?;
        StateChanged {
            id,
            state: State::Disputed,
            version: o.version,
            remaining: o.remaining,
        }
        .publish(&env);
        Ok(())
    }

    /// Unfreezing requires BOTH parties.
    pub fn resolve_dispute(env: Env, id: BytesN<32>, expected_version: u32) -> Result<(), Error> {
        config(&env)?;
        let mut o = load_obligation(&env, &id)?;
        o.debtor.require_auth();
        o.creditor.require_auth();
        check_version(&o, expected_version)?;
        if o.state != State::Disputed {
            return Err(Error::InvalidState);
        }
        Self::transition(&env, &mut o, State::Accepted)?;
        StateChanged {
            id,
            state: State::Accepted,
            version: o.version,
            remaining: o.remaining,
        }
        .publish(&env);
        Ok(())
    }

    /// Proposed: creditor alone. Accepted/Disputed: both parties. Records the cancelled residual; not payment.
    pub fn cancel(env: Env, id: BytesN<32>, expected_version: u32) -> Result<(), Error> {
        config(&env)?;
        let mut o = load_obligation(&env, &id)?;
        check_version(&o, expected_version)?;
        match o.state {
            State::Proposed => o.creditor.require_auth(),
            State::Accepted | State::Disputed => {
                o.creditor.require_auth();
                o.debtor.require_auth();
            }
            _ => return Err(Error::InvalidState),
        }
        let residual = o.remaining;
        Self::transition(&env, &mut o, State::Cancelled)?;
        Cancelled {
            id,
            cancelled_residual: residual,
            version: o.version,
        }
        .publish(&env);
        Ok(())
    }

    /// Direct payment by the debtor to the creditor, independent of any batch policy.
    pub fn pay_direct(
        env: Env,
        id: BytesN<32>,
        expected_version: u32,
        amount: i128,
    ) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut o = load_obligation(&env, &id)?;
        o.debtor.require_auth();
        check_version(&o, expected_version)?;
        if o.state != State::Accepted {
            return Err(Error::InvalidState);
        }
        if amount <= 0 || amount > o.remaining {
            return Err(Error::InvalidAmount);
        }
        if !o.partial_allowed && amount != o.remaining {
            return Err(Error::PartialNotAllowed);
        }
        o.remaining -= amount;
        o.version = o.version.checked_add(1).ok_or(Error::Overflow)?;
        o.updated_ledger = env.ledger().sequence();
        if o.remaining == 0 {
            o.state = State::Settled;
        }
        save_obligation(&env, &o);
        token::TokenClient::new(&env, &cfg.token).transfer(&o.debtor, &o.creditor, &amount);
        DirectPayment {
            id,
            amount,
            remaining: o.remaining,
            version: o.version,
        }
        .publish(&env);
        Ok(())
    }

    // ------------------------------------------------------------------ delegation

    /// Grant `delegate` a limited, expiring right to act for `owner` in the obligation lifecycle (see SCOPE_*).
    /// Never confers spending authority: settle, pay_direct, policies, cancel and resolve_dispute stay owner-only.
    pub fn grant_delegate(
        env: Env,
        owner: Address,
        delegate: Address,
        scope: u32,
        expires_ledger: u32,
    ) -> Result<u32, Error> {
        config(&env)?;
        owner.require_auth();
        let ledger = env.ledger().sequence();
        if owner == delegate
            || scope == 0
            || scope & !SCOPE_ALL != 0
            || expires_ledger <= ledger
            || expires_ledger > ledger.saturating_add(MAX_DELEGATION_LEDGERS)
        {
            return Err(Error::InvalidDelegation);
        }
        let key = DataKey::Delegation(owner.clone(), delegate.clone());
        let prev: Option<Delegation> = env.storage().persistent().get(&key);
        let version = prev
            .map(|d| d.version)
            .unwrap_or(0)
            .checked_add(1)
            .ok_or(Error::Overflow)?;
        env.storage().persistent().set(
            &key,
            &Delegation {
                owner: owner.clone(),
                delegate: delegate.clone(),
                scope,
                expires_ledger,
                version,
            },
        );
        bump(&env, &key);
        DelegateGranted {
            owner,
            delegate,
            scope,
            expires_ledger,
            version,
        }
        .publish(&env);
        Ok(version)
    }

    /// Immediately removes all of the delegate's rights (the record is kept with scope 0 and a higher version).
    pub fn revoke_delegate(env: Env, owner: Address, delegate: Address) -> Result<(), Error> {
        config(&env)?;
        owner.require_auth();
        let key = DataKey::Delegation(owner.clone(), delegate.clone());
        let mut d: Delegation = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::NotDelegated)?;
        d.scope = 0;
        d.version = d.version.checked_add(1).ok_or(Error::Overflow)?;
        env.storage().persistent().set(&key, &d);
        bump(&env, &key);
        DelegateRevoked {
            owner,
            delegate,
            version: d.version,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get_delegation(env: Env, owner: Address, delegate: Address) -> Option<Delegation> {
        env.storage()
            .persistent()
            .get(&DataKey::Delegation(owner, delegate))
    }

    // ------------------------------------------------------------------ policies

    /// `expected_version` must be 0 for a first policy, otherwise the current version.
    pub fn set_policy(
        env: Env,
        owner: Address,
        expected_version: u32,
        max_debit: i128,
        min_balance: i128,
        min_receipt: i128,
        valid_until_ledger: u32,
    ) -> Result<u32, Error> {
        Self::set_policy_v2(
            env,
            owner,
            expected_version,
            max_debit,
            min_balance,
            min_receipt,
            valid_until_ledger,
            0,
            0,
        )
    }

    /// Like `set_policy`, plus a CUMULATIVE budget: at most `period_budget` of net payments (`settle` only) per
    /// fixed window of `period_ledgers`. `max_debit` stays a per-settlement ceiling. Direct payments (`pay_direct`)
    /// and wallet transactions outside this contract are NOT counted. Re-setting a policy does not reset spending.
    #[allow(clippy::too_many_arguments)]
    pub fn set_policy_v2(
        env: Env,
        owner: Address,
        expected_version: u32,
        max_debit: i128,
        min_balance: i128,
        min_receipt: i128,
        valid_until_ledger: u32,
        period_budget: i128,
        period_ledgers: u32,
    ) -> Result<u32, Error> {
        config(&env)?;
        owner.require_auth();
        if period_budget < 0
            || period_budget > MAX_I128_BOUND
            || (period_budget == 0) != (period_ledgers == 0)
            || period_ledgers > MAX_BUDGET_PERIOD_LEDGERS
        {
            return Err(Error::InvalidPolicy);
        }
        if max_debit < 0
            || min_balance < 0
            || min_receipt < 0
            || max_debit > MAX_I128_BOUND
            || min_balance > MAX_I128_BOUND
            || min_receipt > MAX_I128_BOUND
        {
            return Err(Error::InvalidPolicy);
        }
        if valid_until_ledger <= env.ledger().sequence() {
            return Err(Error::InvalidPolicy);
        }
        let key = DataKey::Policy(owner.clone());
        let cur: Option<Policy> = env.storage().persistent().get(&key);
        let current_version = cur.as_ref().map(|p| p.version).unwrap_or(0);
        if current_version != expected_version {
            return Err(Error::StaleVersion);
        }
        let version = current_version.checked_add(1).ok_or(Error::Overflow)?;
        let p = Policy {
            owner: owner.clone(),
            version,
            max_debit,
            min_balance,
            min_receipt,
            valid_until_ledger,
            enabled: true,
            period_budget,
            period_ledgers,
        };
        env.storage().persistent().set(&key, &p);
        bump(&env, &key);
        PolicySet {
            owner,
            version,
            max_debit,
            min_balance,
            min_receipt,
            valid_until_ledger,
            period_budget,
            period_ledgers,
        }
        .publish(&env);
        Ok(version)
    }

    /// Disables the policy and bumps its version, invalidating every approved plan that references it.
    pub fn revoke_policy(env: Env, owner: Address, expected_version: u32) -> Result<(), Error> {
        config(&env)?;
        owner.require_auth();
        let key = DataKey::Policy(owner.clone());
        let mut p: Policy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::PolicyNotFound)?;
        if p.version != expected_version {
            return Err(Error::StaleVersion);
        }
        p.enabled = false;
        p.version = p.version.checked_add(1).ok_or(Error::Overflow)?;
        env.storage().persistent().set(&key, &p);
        bump(&env, &key);
        PolicyRevoked {
            owner,
            version: p.version,
        }
        .publish(&env);
        Ok(())
    }

    // ------------------------------------------------------------------ settlement

    /// Atomic multilateral settlement of an exact, fully-authorized plan.
    pub fn settle(env: Env, plan: Plan) -> Result<(), Error> {
        let cfg = config(&env)?;
        // 1. shape, limits, replay, expiry, identity
        if plan.version != 1 {
            return Err(Error::BadPlan);
        }
        if plan.token != cfg.token {
            return Err(Error::WrongToken);
        }
        if plan.expires_ledger < env.ledger().sequence() {
            return Err(Error::PlanExpired);
        }
        if plan.clearings.is_empty()
            || plan.clearings.len() > cfg.max_clearings
            || plan.participants.len() < 2
            || plan.participants.len() > cfg.max_participants
        {
            return Err(Error::LimitExceeded);
        }
        if plan.expected_net.len() != plan.participants.len() {
            return Err(Error::BadPlan);
        }
        let rkey = DataKey::Receipt(plan.batch_id.clone());
        if env.storage().persistent().has(&rkey) {
            return Err(Error::DuplicateBatch);
        }
        if compute_plan_id(&env, &plan) != plan.batch_id {
            return Err(Error::BadBatchId);
        }
        // canonical ordering: strictly ascending (rejects duplicates and shuffles)
        for i in 1..plan.participants.len() {
            if plan.participants.get(i - 1).unwrap().address
                >= plan.participants.get(i).unwrap().address
            {
                return Err(Error::NotCanonical);
            }
        }
        for i in 1..plan.clearings.len() {
            if plan.clearings.get(i - 1).unwrap().id >= plan.clearings.get(i).unwrap().id {
                return Err(Error::NotCanonical);
            }
        }

        // 2. recheck every obligation live; accumulate exact net positions
        let np = plan.participants.len();
        let mut net: Vec<i128> = Vec::new(&env);
        let mut used: Vec<bool> = Vec::new(&env);
        for _ in 0..np {
            net.push_back(0);
            used.push_back(false);
        }
        let mut gross: i128 = 0;
        let mut updated: Vec<Obligation> = Vec::new(&env);
        let ledger = env.ledger().sequence();
        for c in plan.clearings.iter() {
            let mut o = load_obligation(&env, &c.id)?;
            if o.state != State::Accepted {
                return Err(Error::InvalidState);
            }
            if o.version != c.expected_version {
                return Err(Error::StaleVersion);
            }
            if c.amount <= 0 || c.amount > o.remaining {
                return Err(Error::InvalidAmount);
            }
            if !o.partial_allowed && c.amount != o.remaining {
                return Err(Error::PartialNotAllowed);
            }
            let di =
                Self::index_of(&plan.participants, &o.debtor).ok_or(Error::ParticipantMissing)?;
            let ci =
                Self::index_of(&plan.participants, &o.creditor).ok_or(Error::ParticipantMissing)?;
            net.set(
                di,
                net.get(di)
                    .unwrap()
                    .checked_add(c.amount)
                    .ok_or(Error::Overflow)?,
            );
            net.set(
                ci,
                net.get(ci)
                    .unwrap()
                    .checked_sub(c.amount)
                    .ok_or(Error::Overflow)?,
            );
            used.set(di, true);
            used.set(ci, true);
            gross = gross.checked_add(c.amount).ok_or(Error::Overflow)?;
            o.remaining -= c.amount;
            o.version = o.version.checked_add(1).ok_or(Error::Overflow)?;
            o.updated_ledger = ledger;
            if o.remaining == 0 {
                o.state = State::Settled;
            }
            updated.push_back(o);
        }

        // 3. policies, balances, signed net positions
        let token = token::TokenClient::new(&env, &cfg.token);
        let mut before: Vec<i128> = Vec::new(&env);
        let mut sum: i128 = 0;
        let mut cash_moved: i128 = 0;
        for i in 0..np {
            let part = plan.participants.get(i).unwrap();
            let p: Policy = env
                .storage()
                .persistent()
                .get(&DataKey::Policy(part.address.clone()))
                .ok_or(Error::PolicyNotFound)?;
            bump(&env, &DataKey::Policy(part.address.clone()));
            if !p.enabled {
                return Err(Error::PolicyRevoked);
            }
            if p.version != part.expected_policy_version {
                return Err(Error::StaleVersion);
            }
            if p.valid_until_ledger < ledger {
                return Err(Error::PolicyExpired);
            }
            let v = net.get(i).unwrap();
            if v != plan.expected_net.get(i).unwrap() {
                return Err(Error::NetMismatch);
            }
            if !used.get(i).unwrap() && p.min_receipt == 0 {
                return Err(Error::UnusedParticipant);
            }
            sum = sum.checked_add(v).ok_or(Error::Overflow)?;
            if v > 0 {
                cash_moved = cash_moved.checked_add(v).ok_or(Error::Overflow)?;
            }
            if v > p.max_debit {
                return Err(Error::SpendCapExceeded);
            }
            if p.period_budget > 0 && v > 0 {
                let skey = DataKey::Spend(part.address.clone());
                let mut w: SpendWindow =
                    env.storage()
                        .persistent()
                        .get(&skey)
                        .unwrap_or(SpendWindow {
                            start: ledger,
                            spent: 0,
                        });
                if ledger >= w.start.saturating_add(p.period_ledgers) {
                    w = SpendWindow {
                        start: ledger,
                        spent: 0,
                    };
                }
                let total = w.spent.checked_add(v).ok_or(Error::Overflow)?;
                if total > p.period_budget {
                    return Err(Error::BudgetExceeded);
                }
                w.spent = total;
                env.storage().persistent().set(&skey, &w);
                bump(&env, &skey);
            }
            let bal = token.balance(&part.address);
            if bal.checked_sub(v).ok_or(Error::Overflow)? < p.min_balance {
                return Err(Error::ReserveViolation);
            }
            if p.min_receipt > 0 && v > -p.min_receipt {
                return Err(Error::ReceiptFloorMissed);
            }
            before.push_back(bal);
            // Every affected participant, including zero-net ones, authorizes this exact plan.
            part.address.require_auth();
        }
        if sum != 0 {
            return Err(Error::NetMismatch);
        }

        // 4. deterministic transfers, hash-bound to the signed plan
        let (transfers, thash) = derive_transfers(&env, &plan.participants, &net)?;
        if thash != plan.expected_transfers_hash {
            return Err(Error::TransferMismatch);
        }

        // 5. commit state, then move tokens directly payer -> receiver
        let mut records: Vec<ClearingRecord> = Vec::new(&env);
        for o in updated.iter() {
            save_obligation(&env, &o);
            let amount = plan.clearings.iter().find(|c| c.id == o.id).unwrap().amount;
            Discharged {
                batch_id: plan.batch_id.clone(),
                id: o.id.clone(),
                amount,
                remaining: o.remaining,
                version: o.version,
            }
            .publish(&env);
            records.push_back(ClearingRecord {
                id: o.id.clone(),
                amount,
                remaining_after: o.remaining,
                version_after: o.version,
            });
        }
        for (from, to, amount) in transfers.iter() {
            token.transfer(&from, &to, &amount);
            NetPayment {
                batch_id: plan.batch_id.clone(),
                from,
                to,
                amount,
            }
            .publish(&env);
        }
        // 6. post-conditions: exact conservation and reserves on live balances
        for i in 0..np {
            let part = plan.participants.get(i).unwrap();
            let after = token.balance(&part.address);
            let expect = before.get(i).unwrap() - net.get(i).unwrap();
            if after != expect {
                return Err(Error::ConservationViolated);
            }
            let p: Policy = env
                .storage()
                .persistent()
                .get(&DataKey::Policy(part.address.clone()))
                .unwrap();
            if after < p.min_balance {
                return Err(Error::ReserveViolation);
            }
        }
        let mut addrs: Vec<Address> = Vec::new(&env);
        for p in plan.participants.iter() {
            addrs.push_back(p.address);
        }
        let receipt = BatchReceipt {
            batch_id: plan.batch_id.clone(),
            token: plan.token.clone(),
            snapshot_hash: plan.snapshot_hash.clone(),
            cert_hash: plan.cert_hash.clone(),
            transfers_hash: plan.expected_transfers_hash.clone(),
            gross_discharge: gross,
            cash_moved,
            participants: addrs,
            net: net.clone(),
            clearings: records,
            ledger,
        };
        env.storage().persistent().set(&rkey, &receipt);
        bump(&env, &rkey);
        BatchSettled {
            batch_id: plan.batch_id,
            gross_discharge: gross,
            cash_moved,
            snapshot_hash: plan.snapshot_hash,
            cert_hash: plan.cert_hash,
        }
        .publish(&env);
        Ok(())
    }

    // ------------------------------------------------------------------ views

    pub fn plan_id(env: Env, plan: Plan) -> BytesN<32> {
        compute_plan_id(&env, &plan)
    }
    pub fn derive_transfers_hash(
        env: Env,
        participants: Vec<Participant>,
        net: Vec<i128>,
    ) -> Result<BytesN<32>, Error> {
        Ok(derive_transfers(&env, &participants, &net)?.1)
    }
    pub fn get_obligation(env: Env, id: BytesN<32>) -> Result<Obligation, Error> {
        load_obligation(&env, &id)
    }
    pub fn obligation_id(env: Env, creditor: Address, ref_hash: BytesN<32>) -> Option<BytesN<32>> {
        env.storage()
            .persistent()
            .get(&DataKey::RefKey(creditor, ref_hash))
    }
    pub fn get_policy(env: Env, owner: Address) -> Result<Policy, Error> {
        let key = DataKey::Policy(owner);
        let p = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::PolicyNotFound)?;
        bump(&env, &key);
        Ok(p)
    }
    pub fn get_receipt(env: Env, batch_id: BytesN<32>) -> Result<BatchReceipt, Error> {
        let key = DataKey::Receipt(batch_id);
        let r = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ReceiptNotFound)?;
        bump(&env, &key);
        Ok(r)
    }
    /// Spent so far in the current budget window and what is left (None when the policy has no budget).
    pub fn get_budget(env: Env, owner: Address) -> Result<Option<BudgetStatus>, Error> {
        let p = Self::get_policy(env.clone(), owner.clone())?;
        if p.period_budget == 0 {
            return Ok(None);
        }
        let ledger = env.ledger().sequence();
        let w: Option<SpendWindow> = env.storage().persistent().get(&DataKey::Spend(owner));
        let (start, spent) = match w {
            Some(w) if ledger < w.start.saturating_add(p.period_ledgers) => (w.start, w.spent),
            _ => (ledger, 0),
        };
        Ok(Some(BudgetStatus {
            window_start: start,
            window_end: start.saturating_add(p.period_ledgers),
            spent,
            remaining: p.period_budget - spent,
        }))
    }
    pub fn get_config(env: Env) -> Result<Config, Error> {
        config(&env)
    }

    /// Permissionless, bounded storage-rent maintenance. Cannot change any value.
    pub fn keep_alive(env: Env, ids: Vec<BytesN<32>>) -> Result<u32, Error> {
        config(&env)?;
        if ids.len() > MAX_KEEP_ALIVE {
            return Err(Error::LimitExceeded);
        }
        let mut n = 0;
        for id in ids.iter() {
            let k = DataKey::Obligation(id);
            if env.storage().persistent().has(&k) {
                bump(&env, &k);
                n += 1;
            }
        }
        Ok(n)
    }
}

impl ClearingContract {
    fn transition(env: &Env, o: &mut Obligation, to: State) -> Result<(), Error> {
        o.state = to;
        o.version = o.version.checked_add(1).ok_or(Error::Overflow)?;
        o.updated_ledger = env.ledger().sequence();
        save_obligation(env, o);
        Ok(())
    }
    fn index_of(parts: &Vec<Participant>, a: &Address) -> Option<u32> {
        for i in 0..parts.len() {
            if &parts.get(i).unwrap().address == a {
                return Some(i);
            }
        }
        None
    }
}

#[cfg(test)]
mod test;
