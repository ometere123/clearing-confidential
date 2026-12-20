use crate::types::State;
use soroban_sdk::{contractevent, Address, BytesN};

#[contractevent]
pub struct Registered {
    pub id: BytesN<32>,
    pub creditor: Address,
    pub debtor: Address,
    pub amount: i128,
    pub version: u32,
}
#[contractevent]
pub struct StateChanged {
    pub id: BytesN<32>,
    pub state: State,
    pub version: u32,
    pub remaining: i128,
}
#[contractevent]
pub struct Cancelled {
    pub id: BytesN<32>,
    pub cancelled_residual: i128,
    pub version: u32,
}
#[contractevent]
pub struct DirectPayment {
    pub id: BytesN<32>,
    pub amount: i128,
    pub remaining: i128,
    pub version: u32,
}
#[contractevent]
pub struct PolicySet {
    pub owner: Address,
    pub version: u32,
    pub max_debit: i128,
    pub min_balance: i128,
    pub min_receipt: i128,
    pub valid_until_ledger: u32,
    pub period_budget: i128,
    pub period_ledgers: u32,
}
#[contractevent]
pub struct PolicyRevoked {
    pub owner: Address,
    pub version: u32,
}
#[contractevent]
pub struct Discharged {
    pub batch_id: BytesN<32>,
    pub id: BytesN<32>,
    pub amount: i128,
    pub remaining: i128,
    pub version: u32,
}
#[contractevent]
pub struct NetPayment {
    pub batch_id: BytesN<32>,
    pub from: Address,
    pub to: Address,
    pub amount: i128,
}
#[contractevent]
pub struct BatchSettled {
    pub batch_id: BytesN<32>,
    pub gross_discharge: i128,
    pub cash_moved: i128,
    pub snapshot_hash: BytesN<32>,
    pub cert_hash: BytesN<32>,
}
#[contractevent]
pub struct DelegateGranted {
    pub owner: Address,
    pub delegate: Address,
    pub scope: u32,
    pub expires_ledger: u32,
    pub version: u32,
}
#[contractevent]
pub struct DelegateRevoked {
    pub owner: Address,
    pub delegate: Address,
    pub version: u32,
}
