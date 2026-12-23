#![no_std]
//! THROWAWAY. Proves only that proof -> signatures -> transfer can happen in
//! one transaction. Uses the old four-debt statement, which publishes totals.
//! It LEAKS and binds nothing to a round: never present it as private.
use soroban_sdk::{contract, contractimpl, token, vec, Address, BytesN, Env, IntoVal, Symbol, Val, Vec};

#[contract]
pub struct Spike;

#[contractimpl]
impl Spike {
    pub fn settle(
        env: Env,
        verifier: Address,
        token: Address,
        parties: Vec<Address>,
        proof: Val,
        public_inputs: Vec<BytesN<32>>,
    ) {
        for party in parties.iter() {
            party.require_auth();
        }
        env.invoke_contract::<()>(
            &verifier,
            &Symbol::new(&env, "require_valid"),
            vec![&env, proof, public_inputs.into_val(&env)],
        );
        let mut net = [0i128; 3];
        for i in 0..3u32 {
            net[i as usize] = i128::from(public_inputs.get_unchecked(15 + i).to_array()[31]) - 16;
        }
        let client = token::Client::new(&env, &token);
        for p in 0..3usize {
            for r in 0..3usize {
                if net[p] > 0 && net[r] < 0 {
                    let amount = net[p].min(-net[r]);
                    client.transfer(
                        &parties.get_unchecked(p as u32),
                        &parties.get_unchecked(r as u32),
                        &(amount * 10_000_000),
                    );
                    net[p] -= amount;
                    net[r] += amount;
                }
            }
        }
    }
}
