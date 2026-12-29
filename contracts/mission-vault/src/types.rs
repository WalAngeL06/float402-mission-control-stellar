use soroban_sdk::{contracttype, Address, BytesN, Symbol};

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MissionStatus {
    Created = 0,
    Active = 1,
    Closed = 2,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GrantStatus {
    Active = 0,
    Revoked = 1,
    Expired = 2,
    Exhausted = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ApprovedPair {
    pub agent: Address,
    pub vendor: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MissionState {
    pub owner: Address,
    pub manager: Address,
    pub asset: Address,
    pub mission_expiry: u64,
    pub status: MissionStatus,
    pub funded: i128,
    pub spent: i128,
    pub unlocked: i128,
    pub active_allocated: i128,
    pub refunded: i128,
    pub grant_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MissionSummary {
    pub owner: Address,
    pub manager: Address,
    pub asset: Address,
    pub mission_expiry: u64,
    pub status: MissionStatus,
    pub funded: i128,
    pub spent: i128,
    pub unlocked: i128,
    pub active_allocated: i128,
    pub refunded: i128,
    pub grant_count: u32,
    pub actual_token_balance: i128,
    pub untracked_surplus: i128,
    pub expired: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Grant {
    pub grant_id: Symbol,
    pub agent: Address,
    pub vendor: Address,
    pub cap: i128,
    pub spent: i128,
    pub max_per_payment: i128,
    pub expiry: u64,
    pub revoked: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GrantView {
    pub grant_id: Symbol,
    pub agent: Address,
    pub vendor: Address,
    pub cap: i128,
    pub spent: i128,
    pub remaining: i128,
    pub max_per_payment: i128,
    pub expiry: u64,
    pub revoked: bool,
    pub computed_status: GrantStatus,
    pub pair_approved: bool,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Mission,
    GrantIds,
    Grant(Symbol),
    Invoice(BytesN<32>),
    ApprovedPair(Address, Address),
    ApprovedPairs,
}
