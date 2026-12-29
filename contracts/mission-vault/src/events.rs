use soroban_sdk::{contractevent, Address, BytesN, Symbol};

#[contractevent]
pub struct MissionInitialized {
    pub owner: Address,
    pub manager: Address,
    pub asset: Address,
    pub mission_expiry: u64,
}

#[contractevent]
pub struct PairApproved {
    pub agent: Address,
    pub vendor: Address,
}

#[contractevent]
pub struct PairRevoked {
    pub agent: Address,
    pub vendor: Address,
}

#[contractevent]
pub struct MissionFunded {
    pub owner: Address,
    pub amount: i128,
    pub total_funded: i128,
}

#[contractevent]
pub struct GrantCreated {
    pub grant_id: Symbol,
    pub agent: Address,
    pub vendor: Address,
    pub cap: i128,
    pub max_per_payment: i128,
    pub expiry: u64,
}

#[contractevent]
pub struct PaymentExecuted {
    pub grant_id: Symbol,
    pub invoice_id: BytesN<32>,
    pub agent: Address,
    pub vendor: Address,
    pub amount: i128,
    pub grant_remaining: i128,
}

#[contractevent]
pub struct GrantRevoked {
    pub grant_id: Symbol,
    pub unlocked_returned: i128,
}

#[contractevent]
pub struct MissionClosed {
    pub owner: Address,
    pub refunded: i128,
}
