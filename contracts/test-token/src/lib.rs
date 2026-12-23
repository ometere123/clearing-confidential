#![no_std]
//! TEST TOKEN. Worthless by design: anyone can mint it. It exists so a judge can
//! run a round on Testnet without a wallet, a trustline or a faucet account.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenInterface, Address, Env, MuxedAddress, String,
};

const DECIMALS: u32 = 7;
const MAX_MINT: i128 = 1_000_000 * 10_000_000;
const KEEP_LEDGERS: u32 = 60 * 17_280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum TokenError {
    InsufficientBalance = 1,
    BadAmount = 2,
    InsufficientAllowance = 3,
    BadExpiry = 4,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Balance(Address),
    Allowance(Address, Address),
}

#[contracttype]
#[derive(Clone)]
struct Allowance {
    amount: i128,
    expires_ledger: u32,
}

#[contractevent]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub expires_ledger: u32,
}

fn read(env: &Env, id: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&Key::Balance(id.clone()))
        .unwrap_or(0)
}

fn write(env: &Env, id: &Address, amount: i128) {
    let key = Key::Balance(id.clone());
    let keep = KEEP_LEDGERS.min(env.storage().max_ttl());
    env.storage().persistent().set(&key, &amount);
    env.storage().persistent().extend_ttl(&key, keep / 2, keep);
}

fn debit(env: &Env, from: &Address, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, TokenError::BadAmount);
    }
    let balance = read(env, from);
    if balance < amount {
        panic_with_error!(env, TokenError::InsufficientBalance);
    }
    write(env, from, balance - amount);
}

fn spend(env: &Env, from: &Address, spender: &Address, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, TokenError::BadAmount);
    }
    let key = Key::Allowance(from.clone(), spender.clone());
    let left: Option<Allowance> = env.storage().temporary().get(&key);
    match left {
        Some(a) if a.expires_ledger >= env.ledger().sequence() && a.amount >= amount => {
            env.storage().temporary().set(
                &key,
                &Allowance {
                    amount: a.amount - amount,
                    expires_ledger: a.expires_ledger,
                },
            );
        }
        _ => panic_with_error!(env, TokenError::InsufficientAllowance),
    }
}

#[contract]
pub struct ClearingTestToken;

#[contractimpl]
impl ClearingTestToken {
    /// Anyone may mint, up to one million units a call.
    pub fn mint(env: Env, to: Address, amount: i128) {
        if !(1..=MAX_MINT).contains(&amount) {
            panic_with_error!(&env, TokenError::BadAmount);
        }
        write(&env, &to, read(&env, &to) + amount);
        Mint { to, amount }.publish(&env);
    }
}

#[contractimpl]
impl TokenInterface for ClearingTestToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        let a: Option<Allowance> = env
            .storage()
            .temporary()
            .get(&Key::Allowance(from, spender));
        a.filter(|a| a.expires_ledger >= env.ledger().sequence())
            .map_or(0, |a| a.amount)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        if amount < 0 {
            panic_with_error!(&env, TokenError::BadAmount);
        }
        let now = env.ledger().sequence();
        if amount > 0 && live_until_ledger < now {
            panic_with_error!(&env, TokenError::BadExpiry);
        }
        let key = Key::Allowance(from.clone(), spender.clone());
        env.storage().temporary().set(
            &key,
            &Allowance {
                amount,
                expires_ledger: live_until_ledger,
            },
        );
        if amount > 0 {
            let live = live_until_ledger - now;
            env.storage().temporary().extend_ttl(&key, live, live);
        }
        Approve {
            from,
            spender,
            amount,
            expires_ledger: live_until_ledger,
        }
        .publish(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        read(&env, &id)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        let to = to.address();
        debit(&env, &from, amount);
        write(&env, &to, read(&env, &to) + amount);
        Transfer { from, to, amount }.publish(&env);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        spend(&env, &from, &spender, amount);
        debit(&env, &from, amount);
        write(&env, &to, read(&env, &to) + amount);
        Transfer { from, to, amount }.publish(&env);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        debit(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        spend(&env, &from, &spender, amount);
        debit(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    fn name(env: Env) -> String {
        String::from_str(&env, "Clearing Test Token (no value)")
    }

    fn symbol(env: Env) -> String {
        String::from_str(&env, "CLRTEST")
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn moves_only_what_exists_and_never_a_negative_amount() {
        let env = Env::default();
        env.mock_all_auths();
        let token = ClearingTestTokenClient::new(&env, &env.register(ClearingTestToken, ()));
        let (a, b, c) = (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        );
        token.mint(&a, &100);
        token.transfer(&a, &b, &40);
        assert_eq!((token.balance(&a), token.balance(&b)), (60, 40));
        assert!(token.try_transfer(&a, &b, &61).is_err());
        assert!(token.try_transfer(&a, &b, &-1).is_err());
        assert!(token.try_mint(&a, &(MAX_MINT + 1)).is_err());
        token.approve(&a, &c, &10, &50);
        assert!(token.try_transfer_from(&c, &a, &b, &11).is_err());
        token.transfer_from(&c, &a, &b, &10);
        assert_eq!(token.allowance(&a, &c), 0);
        assert!(token.try_transfer_from(&c, &a, &b, &1).is_err());
        token.transfer(&b, &b, &5);
        assert_eq!((token.balance(&a), token.balance(&b)), (50, 50));
    }

    #[test]
    #[should_panic(expected = "Auth")]
    fn transfer_needs_the_owner() {
        let env = Env::default();
        let token = ClearingTestTokenClient::new(&env, &env.register(ClearingTestToken, ()));
        let a = Address::generate(&env);
        token.mint(&a, &100);
        let b = Address::generate(&env);
        token.transfer(&a, &b, &1);
    }
}
