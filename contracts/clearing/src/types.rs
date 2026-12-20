use soroban_sdk::{contracterror, contracttype, Address, BytesN, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    BadConfig = 2,
    ObligationNotFound = 3,
    PolicyNotFound = 4,
    ReceiptNotFound = 5,
    InvalidAmount = 6,
    SelfObligation = 7,
    InvalidPriority = 8,
    DuplicateReference = 9,
    StaleVersion = 10,
    InvalidState = 11,
    NotAParty = 12,
    PartialNotAllowed = 13,
    InvalidPolicy = 14,
    Overflow = 15,
    BadPlan = 16,
    WrongToken = 17,
    PlanExpired = 18,
    LimitExceeded = 19,
    DuplicateBatch = 20,
    BadBatchId = 21,
    NotCanonical = 22,
    ParticipantMissing = 23,
    PolicyRevoked = 24,
    PolicyExpired = 25,
    NetMismatch = 26,
    UnusedParticipant = 27,
    SpendCapExceeded = 28,
    ReserveViolation = 29,
    ReceiptFloorMissed = 30,
    TransferMismatch = 31,
    ConservationViolated = 32,
    BudgetExceeded = 33,
    NotDelegated = 34,
    DelegationExpired = 35,
    InvalidDelegation = 36,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum State {
    Proposed = 0,
    Accepted = 1,
    Disputed = 2,
    Rejected = 3,
    Cancelled = 4,
    Settled = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub token: Address,
    pub config_version: u32,
    pub max_clearings: u32,
    pub max_participants: u32,
    pub decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Obligation {
    pub id: BytesN<32>,
    pub version: u32,
    pub debtor: Address,
    pub creditor: Address,
    pub original_amount: i128,
    pub remaining: i128,
    pub state: State,
    pub due: u64,
    pub partial_allowed: bool,
    pub priority: u32,
    pub doc_commitment: BytesN<32>,
    pub created_ledger: u32,
    pub updated_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub owner: Address,
    pub version: u32,
    pub max_debit: i128,
    pub min_balance: i128,
    pub min_receipt: i128,
    pub valid_until_ledger: u32,
    pub enabled: bool,
    /// cumulative net-payment budget per window (0 = none)
    pub period_budget: i128,
    pub period_ledgers: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendWindow {
    pub start: u32,
    pub spent: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BudgetStatus {
    pub window_start: u32,
    pub window_end: u32,
    pub spent: i128,
    pub remaining: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Clearing {
    pub id: BytesN<32>,
    pub expected_version: u32,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Participant {
    pub address: Address,
    pub expected_policy_version: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub version: u32,
    pub batch_id: BytesN<32>,
    pub token: Address,
    pub expires_ledger: u32,
    pub snapshot_hash: BytesN<32>,
    pub objective_version: u32,
    pub cert_hash: BytesN<32>,
    pub clearings: Vec<Clearing>,
    pub participants: Vec<Participant>,
    pub expected_net: Vec<i128>,
    pub expected_transfers_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClearingRecord {
    pub id: BytesN<32>,
    pub amount: i128,
    pub remaining_after: i128,
    pub version_after: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchReceipt {
    pub batch_id: BytesN<32>,
    pub token: Address,
    pub snapshot_hash: BytesN<32>,
    pub cert_hash: BytesN<32>,
    pub transfers_hash: BytesN<32>,
    pub gross_discharge: i128,
    pub cash_moved: i128,
    pub participants: Vec<Address>,
    pub net: Vec<i128>,
    pub clearings: Vec<ClearingRecord>,
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    Obligation(BytesN<32>),
    RefKey(Address, BytesN<32>),
    Policy(Address),
    Receipt(BytesN<32>),
    Spend(Address),
    Delegation(Address, Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Delegation {
    pub owner: Address,
    pub delegate: Address,
    pub scope: u32,
    pub expires_ledger: u32,
    pub version: u32,
}
