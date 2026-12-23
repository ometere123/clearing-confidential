//! Wire-compatible copies of the inventory's types. Linking the inventory crate
//! would export its functions from this contract too. A test checks that both
//! stay identical.
use soroban_sdk::{contracttype, Address, BytesN, Vec};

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
    pub version: u32,
    pub record_id: BytesN<32>,
    pub commitment: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Party {
    pub address: Address,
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
