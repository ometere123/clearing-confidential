#![no_std]
//! A minimal Soroban smart account used to show that Clearing works with contract accounts, not only G… keys.
//!
//! * One ed25519 signer authorizes anything on the account's behalf (`__check_auth`).
//! * A **spend-limit policy**: any `transfer` of the settlement token out of this account inside the authorized
//!   invocation tree may not exceed `limit` per authorization. That is account-level protection enforced even if the
//!   signer key signs a larger transfer, and it composes with Clearing's own per-settlement cap / cumulative budget.
//!
//!
//! **Scope of the claim (deliberately narrow).** The limit is *per `transfer` call*, not an aggregate budget: two
//! transfers of `limit` in one authorization tree each pass. `transfer_from`, allowances, other token functions and
//! other contracts are not inspected beyond what `__check_auth` is handed. This is a minimal single-signer Testnet
//! demonstration that Clearing settles with a contract-account participant. It is NOT a production financial
//! firewall and must not be described as one. Aggregate limits, signer rotation, multi-signer policy and
//! storage-lifetime management are not implemented. Not audited.
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    symbol_short, BytesN, Env, Symbol, TryFromVal, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInit = 1,
    NotInit = 2,
    SpendLimitExceeded = 3,
    BadSignature = 4,
}

#[contracttype]
enum Key {
    Signer,
    Limit,
}

#[contract]
pub struct SmartAccount;

#[contractimpl]
impl SmartAccount {
    pub fn __constructor(env: Env, signer: BytesN<32>, per_transfer_limit: i128) {
        env.storage().instance().set(&Key::Signer, &signer);
        env.storage()
            .instance()
            .set(&Key::Limit, &per_transfer_limit);
    }
    pub fn signer(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::Signer).unwrap()
    }
    pub fn limit(env: Env) -> i128 {
        env.storage().instance().get(&Key::Limit).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for SmartAccount {
    type Signature = BytesN<64>;
    type Error = Error;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<64>,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let signer: BytesN<32> = env
            .storage()
            .instance()
            .get(&Key::Signer)
            .ok_or(Error::NotInit)?;
        let limit: i128 = env
            .storage()
            .instance()
            .get(&Key::Limit)
            .ok_or(Error::NotInit)?;
        env.crypto()
            .ed25519_verify(&signer, &signature_payload.into(), &signature);
        let transfer: Symbol = symbol_short!("transfer");
        for ctx in auth_contexts.iter() {
            if let Context::Contract(c) = ctx {
                if c.fn_name == transfer {
                    // transfer(from, to, amount): the amount is the third argument
                    let amount =
                        i128::try_from_val(&env, &c.args.get(2).ok_or(Error::BadSignature)?)
                            .map_err(|_| Error::BadSignature)?;
                    if amount > limit {
                        return Err(Error::SpendLimitExceeded);
                    }
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::{auth::ContractContext, testutils::Address as _, vec, Address, IntoVal, Val};

    fn setup(limit: i128) -> (Env, Address, SigningKey) {
        let env = Env::default();
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let pk = BytesN::from_array(&env, sk.verifying_key().as_bytes());
        let id = env.register(SmartAccount, (pk, limit));
        (env, id, sk)
    }
    fn ctx(env: &Env, amount: i128) -> Vec<Context> {
        let token = Address::generate(env);
        let args: Vec<Val> = vec![
            env,
            Address::generate(env).into_val(env),
            Address::generate(env).into_val(env),
            amount.into_val(env),
        ];
        vec![
            env,
            Context::Contract(ContractContext {
                contract: token,
                fn_name: symbol_short!("transfer"),
                args,
            }),
        ]
    }
    fn check(env: &Env, id: &Address, payload: [u8; 32], sig: [u8; 64], amount: i128) -> bool {
        let p = BytesN::from_array(env, &payload);
        let s: Val = BytesN::<64>::from_array(env, &sig).into_val(env);
        env.try_invoke_contract_check_auth::<Error>(id, &p, s, &ctx(env, amount))
            .is_ok()
    }

    #[test]
    fn signer_within_limit_is_accepted() {
        let (env, id, sk) = setup(100);
        let payload = [9u8; 32];
        assert!(check(&env, &id, payload, sk.sign(&payload).to_bytes(), 100));
    }
    #[test]
    fn transfer_above_the_account_limit_is_refused_even_with_a_valid_signature() {
        let (env, id, sk) = setup(100);
        let payload = [9u8; 32];
        assert!(!check(
            &env,
            &id,
            payload,
            sk.sign(&payload).to_bytes(),
            101
        ));
    }
    #[test]
    fn wrong_key_or_wrong_payload_is_refused() {
        let (env, id, sk) = setup(100);
        let other = SigningKey::from_bytes(&[8u8; 32]);
        let payload = [9u8; 32];
        assert!(!check(
            &env,
            &id,
            payload,
            other.sign(&payload).to_bytes(),
            1
        ));
        assert!(!check(
            &env,
            &id,
            [1u8; 32],
            sk.sign(&payload).to_bytes(),
            1
        ));
    }
}
