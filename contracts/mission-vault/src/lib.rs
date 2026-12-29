#![no_std]

mod errors;
mod events;
mod types;

#[cfg(test)]
mod test;

pub use errors::ContractError;
pub use types::{
    ApprovedPair, Grant, GrantStatus, GrantView, MissionState, MissionStatus, MissionSummary,
};

use events::{
    GrantCreated, GrantRevoked, MissionClosed, MissionFunded, MissionInitialized, PairApproved,
    PairRevoked, PaymentExecuted,
};
use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env, Symbol, Vec};
use types::DataKey;

const MAX_GRANTS: u32 = 32;
const MAX_APPROVED_PAIRS: u32 = 64;
const TARGET_TTL_LEDGERS: u32 = 518_400; // ~30 days at 5s/ledger
const TARGET_TTL_THRESHOLD: u32 = 120_960; // ~7 days at 5s/ledger

#[contract]
pub struct MissionVault;

#[contractimpl]
impl MissionVault {
    /// Initializes a single-mission, single-asset corporate treasury vault with Owner-approved worker-vendor allowlist.
    pub fn __constructor(
        env: Env,
        owner: Address,
        manager: Address,
        asset: Address,
        mission_expiry: u64,
    ) -> Result<(), ContractError> {
        let vault = env.current_contract_address();
        if owner == manager
            || owner == vault
            || manager == vault
            || asset == vault
            || owner == asset
            || manager == asset
        {
            return Err(ContractError::InvalidConstructor);
        }
        if mission_expiry <= env.ledger().timestamp() {
            return Err(ContractError::InvalidConstructor);
        }

        let state = MissionState {
            owner: owner.clone(),
            manager: manager.clone(),
            asset: asset.clone(),
            mission_expiry,
            status: MissionStatus::Created,
            funded: 0,
            spent: 0,
            unlocked: 0,
            active_allocated: 0,
            refunded: 0,
            grant_count: 0,
        };
        let grant_ids: Vec<Symbol> = Vec::new(&env);
        let approved_pairs: Vec<ApprovedPair> = Vec::new(&env);

        env.storage().instance().set(&DataKey::Mission, &state);
        env.storage().instance().set(&DataKey::GrantIds, &grant_ids);
        env.storage()
            .instance()
            .set(&DataKey::ApprovedPairs, &approved_pairs);
        extend_instance_ttl(&env);

        MissionInitialized {
            owner,
            manager,
            asset,
            mission_expiry,
        }
        .publish(&env);

        Ok(())
    }

    /// Owner approves an authorized (agent, vendor) pair that the Mission Manager is permitted to fund via grants.
    pub fn approve_pair(
        env: Env,
        agent: Address,
        vendor: Address,
    ) -> Result<(), ContractError> {
        let state = load_state(&env)?;
        state.owner.require_auth();

        if state.status == MissionStatus::Closed {
            return Err(ContractError::MissionClosed);
        }
        if env.ledger().timestamp() >= state.mission_expiry {
            return Err(ContractError::MissionExpired);
        }

        let vault = env.current_contract_address();
        if agent == vault
            || vendor == vault
            || agent == vendor
            || agent == state.manager
            || vendor == state.manager
            || agent == state.owner
            || agent == state.asset
            || vendor == state.asset
        {
            return Err(ContractError::InvalidGrantParams);
        }

        let pair_key = DataKey::ApprovedPair(agent.clone(), vendor.clone());
        if env.storage().persistent().has(&pair_key) {
            return Err(ContractError::PairAlreadyApproved);
        }

        let mut pairs = load_approved_pairs(&env);
        if pairs.len() >= MAX_APPROVED_PAIRS {
            return Err(ContractError::MaxApprovedPairsReached);
        }

        env.storage().persistent().set(&pair_key, &true);
        extend_persistent_ttl(&env, &pair_key);

        pairs.push_back(ApprovedPair {
            agent: agent.clone(),
            vendor: vendor.clone(),
        });
        env.storage()
            .instance()
            .set(&DataKey::ApprovedPairs, &pairs);
        extend_instance_ttl(&env);

        PairApproved { agent, vendor }.publish(&env);
        Ok(())
    }

    /// Owner revokes a previously approved (agent, vendor) pair, immediately blocking new grants and future payments.
    pub fn revoke_pair(env: Env, agent: Address, vendor: Address) -> Result<(), ContractError> {
        let state = load_state(&env)?;
        state.owner.require_auth();

        if state.status == MissionStatus::Closed {
            return Err(ContractError::MissionClosed);
        }

        let pair_key = DataKey::ApprovedPair(agent.clone(), vendor.clone());
        if !env.storage().persistent().has(&pair_key) {
            return Err(ContractError::PairNotApproved);
        }

        env.storage().persistent().remove(&pair_key);

        let pairs = load_approved_pairs(&env);
        let mut updated = Vec::new(&env);
        for p in pairs.iter() {
            if !(p.agent == agent && p.vendor == vendor) {
                updated.push_back(p);
            }
        }
        env.storage()
            .instance()
            .set(&DataKey::ApprovedPairs, &updated);
        extend_instance_ttl(&env);

        PairRevoked { agent, vendor }.publish(&env);
        Ok(())
    }

    /// Owner funds the mission vault from their asset balance.
    pub fn fund(env: Env, amount: i128) -> Result<(), ContractError> {
        let mut state = load_state(&env)?;
        state.owner.require_auth();

        if state.status == MissionStatus::Closed {
            return Err(ContractError::MissionClosed);
        }
        if env.ledger().timestamp() >= state.mission_expiry {
            return Err(ContractError::MissionExpired);
        }
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }

        let vault = env.current_contract_address();
        let token_client = token::Client::new(&env, &state.asset);
        let balance_before = token_client.balance(&vault);
        token_client.transfer(&state.owner, &vault, &amount);
        let balance_after = token_client.balance(&vault);

        let expected_after = balance_before
            .checked_add(amount)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if balance_after != expected_after {
            return Err(ContractError::TokenTransferMismatch);
        }

        state.funded = state
            .funded
            .checked_add(amount)
            .ok_or(ContractError::ArithmeticOverflow)?;
        state.unlocked = state
            .unlocked
            .checked_add(amount)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if state.status == MissionStatus::Created {
            state.status = MissionStatus::Active;
        }

        env.storage().instance().set(&DataKey::Mission, &state);
        extend_instance_ttl(&env);

        MissionFunded {
            owner: state.owner,
            amount,
            total_funded: state.funded,
        }
        .publish(&env);

        Ok(())
    }

    /// Mission Manager allocates a scoped grant from unallocated reserve to an Owner-approved (agent, vendor) pair.
    pub fn grant(
        env: Env,
        grant_id: Symbol,
        agent: Address,
        vendor: Address,
        cap: i128,
        max_per_payment: i128,
        expiry: u64,
    ) -> Result<(), ContractError> {
        let mut state = load_state(&env)?;
        state.manager.require_auth();

        if state.status != MissionStatus::Active {
            return Err(ContractError::MissionNotActive);
        }
        let now = env.ledger().timestamp();
        if now >= state.mission_expiry {
            return Err(ContractError::MissionExpired);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::Grant(grant_id.clone()))
        {
            return Err(ContractError::GrantAlreadyExists);
        }
        if state.grant_count >= MAX_GRANTS {
            return Err(ContractError::MaxGrantsReached);
        }

        if cap <= 0 || max_per_payment <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        if max_per_payment > cap || expiry <= now || expiry > state.mission_expiry {
            return Err(ContractError::InvalidGrantParams);
        }

        let vault = env.current_contract_address();
        if agent == vault
            || vendor == vault
            || agent == vendor
            || agent == state.manager
            || agent == state.owner
            || vendor == state.manager
            || agent == state.asset
            || vendor == state.asset
        {
            return Err(ContractError::InvalidGrantParams);
        }

        // Owner allowlist gate: Manager cannot invent or delegate to arbitrary unapproved (agent, vendor) pairs.
        let pair_key = DataKey::ApprovedPair(agent.clone(), vendor.clone());
        if !env.storage().persistent().has(&pair_key) {
            return Err(ContractError::PairNotApproved);
        }
        extend_persistent_ttl(&env, &pair_key);

        if cap > state.unlocked {
            return Err(ContractError::InsufficientUnlocked);
        }

        state.unlocked = state
            .unlocked
            .checked_sub(cap)
            .ok_or(ContractError::ArithmeticOverflow)?;
        state.active_allocated = state
            .active_allocated
            .checked_add(cap)
            .ok_or(ContractError::ArithmeticOverflow)?;
        state.grant_count = state
            .grant_count
            .checked_add(1)
            .ok_or(ContractError::ArithmeticOverflow)?;

        let grant = Grant {
            grant_id: grant_id.clone(),
            agent: agent.clone(),
            vendor: vendor.clone(),
            cap,
            spent: 0,
            max_per_payment,
            expiry,
            revoked: false,
        };

        let grant_key = DataKey::Grant(grant_id.clone());
        env.storage().persistent().set(&grant_key, &grant);
        extend_persistent_ttl(&env, &grant_key);

        let mut grant_ids = load_grant_ids(&env);
        grant_ids.push_back(grant_id.clone());
        env.storage().instance().set(&DataKey::GrantIds, &grant_ids);
        env.storage().instance().set(&DataKey::Mission, &state);
        extend_instance_ttl(&env);

        GrantCreated {
            grant_id,
            agent,
            vendor,
            cap,
            max_per_payment,
            expiry,
        }
        .publish(&env);

        Ok(())
    }

    /// Worker Agent pays an approved vendor within their scoped grant limits, expiry, and live Owner pair approval.
    pub fn pay(
        env: Env,
        grant_id: Symbol,
        invoice_id: BytesN<32>,
        vendor: Address,
        amount: i128,
    ) -> Result<(), ContractError> {
        let mut state = load_state(&env)?;
        let grant_key = DataKey::Grant(grant_id.clone());
        let mut grant: Grant = env
            .storage()
            .persistent()
            .get(&grant_key)
            .ok_or(ContractError::GrantNotFound)?;

        grant.agent.require_auth();

        if state.status != MissionStatus::Active {
            return Err(ContractError::MissionNotActive);
        }
        let now = env.ledger().timestamp();
        if now >= state.mission_expiry {
            return Err(ContractError::MissionExpired);
        }
        if grant.revoked {
            return Err(ContractError::GrantRevoked);
        }
        if now >= grant.expiry {
            return Err(ContractError::GrantExpired);
        }
        if vendor != grant.vendor {
            return Err(ContractError::InvalidVendor);
        }

        let pair_key = DataKey::ApprovedPair(grant.agent.clone(), vendor.clone());
        if !env.storage().persistent().has(&pair_key) {
            return Err(ContractError::PairNotApproved);
        }
        extend_persistent_ttl(&env, &pair_key);

        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        if amount > grant.max_per_payment {
            return Err(ContractError::ExceedsMaxPerPayment);
        }

        let remaining = grant
            .cap
            .checked_sub(grant.spent)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if amount > remaining {
            return Err(ContractError::ExceedsGrantRemaining);
        }

        let invoice_key = DataKey::Invoice(invoice_id.clone());
        if env.storage().persistent().has(&invoice_key) {
            return Err(ContractError::InvoiceAlreadyPaid);
        }

        grant.spent = grant
            .spent
            .checked_add(amount)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let new_remaining = grant
            .cap
            .checked_sub(grant.spent)
            .ok_or(ContractError::ArithmeticOverflow)?;

        state.spent = state
            .spent
            .checked_add(amount)
            .ok_or(ContractError::ArithmeticOverflow)?;
        state.active_allocated = state
            .active_allocated
            .checked_sub(amount)
            .ok_or(ContractError::ArithmeticOverflow)?;

        env.storage().persistent().set(&grant_key, &grant);
        extend_persistent_ttl(&env, &grant_key);
        env.storage().persistent().set(&invoice_key, &true);
        extend_persistent_ttl(&env, &invoice_key);
        env.storage().instance().set(&DataKey::Mission, &state);
        extend_instance_ttl(&env);

        let vault = env.current_contract_address();
        let token_client = token::Client::new(&env, &state.asset);
        let balance_before = token_client.balance(&vault);
        token_client.transfer(&vault, &vendor, &amount);
        let balance_after = token_client.balance(&vault);

        let expected_after = balance_before
            .checked_sub(amount)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if balance_after != expected_after {
            return Err(ContractError::TokenTransferMismatch);
        }

        PaymentExecuted {
            grant_id,
            invoice_id,
            agent: grant.agent,
            vendor,
            amount,
            grant_remaining: new_remaining,
        }
        .publish(&env);

        Ok(())
    }

    /// Owner revokes a grant and returns its unspent allocation back to the unlocked reserve.
    pub fn revoke(env: Env, grant_id: Symbol) -> Result<(), ContractError> {
        let mut state = load_state(&env)?;
        state.owner.require_auth();

        if state.status != MissionStatus::Active {
            return Err(ContractError::MissionNotActive);
        }

        let grant_key = DataKey::Grant(grant_id.clone());
        let mut grant: Grant = env
            .storage()
            .persistent()
            .get(&grant_key)
            .ok_or(ContractError::GrantNotFound)?;
        if grant.revoked {
            return Err(ContractError::AlreadyRevoked);
        }

        let remaining = grant
            .cap
            .checked_sub(grant.spent)
            .ok_or(ContractError::ArithmeticOverflow)?;

        grant.revoked = true;
        state.active_allocated = state
            .active_allocated
            .checked_sub(remaining)
            .ok_or(ContractError::ArithmeticOverflow)?;
        state.unlocked = state
            .unlocked
            .checked_add(remaining)
            .ok_or(ContractError::ArithmeticOverflow)?;

        env.storage().persistent().set(&grant_key, &grant);
        extend_persistent_ttl(&env, &grant_key);
        env.storage().instance().set(&DataKey::Mission, &state);
        extend_instance_ttl(&env);

        GrantRevoked {
            grant_id,
            unlocked_returned: remaining,
        }
        .publish(&env);

        Ok(())
    }

    /// Owner closes the mission and refunds all tracked unspent funds (unlocked + active grants).
    pub fn close(env: Env) -> Result<i128, ContractError> {
        let mut state = load_state(&env)?;
        state.owner.require_auth();

        if state.status == MissionStatus::Closed {
            return Err(ContractError::MissionClosed);
        }

        let refundable = state
            .unlocked
            .checked_add(state.active_allocated)
            .ok_or(ContractError::ArithmeticOverflow)?;

        state.status = MissionStatus::Closed;
        state.unlocked = 0;
        state.active_allocated = 0;
        state.refunded = state
            .refunded
            .checked_add(refundable)
            .ok_or(ContractError::ArithmeticOverflow)?;

        env.storage().instance().set(&DataKey::Mission, &state);
        extend_instance_ttl(&env);

        if refundable > 0 {
            let vault = env.current_contract_address();
            let token_client = token::Client::new(&env, &state.asset);
            let balance_before = token_client.balance(&vault);
            token_client.transfer(&vault, &state.owner, &refundable);
            let balance_after = token_client.balance(&vault);

            let expected_after = balance_before
                .checked_sub(refundable)
                .ok_or(ContractError::ArithmeticOverflow)?;
            if balance_after != expected_after {
                return Err(ContractError::TokenTransferMismatch);
            }
        }

        MissionClosed {
            owner: state.owner,
            refunded: refundable,
        }
        .publish(&env);

        Ok(refundable)
    }

    /// Returns the full treasury accounting summary plus actual on-chain SAC balance & untracked surplus.
    pub fn status(env: Env) -> Result<MissionSummary, ContractError> {
        let state = load_state(&env)?;
        let vault = env.current_contract_address();
        let actual_token_balance = token::Client::new(&env, &state.asset).balance(&vault);
        let tracked_liability = state
            .unlocked
            .checked_add(state.active_allocated)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let untracked_surplus = if actual_token_balance > tracked_liability {
            actual_token_balance
                .checked_sub(tracked_liability)
                .ok_or(ContractError::ArithmeticOverflow)?
        } else {
            0
        };
        let expired = env.ledger().timestamp() >= state.mission_expiry;

        Ok(MissionSummary {
            owner: state.owner,
            manager: state.manager,
            asset: state.asset,
            mission_expiry: state.mission_expiry,
            status: state.status,
            funded: state.funded,
            spent: state.spent,
            unlocked: state.unlocked,
            active_allocated: state.active_allocated,
            refunded: state.refunded,
            grant_count: state.grant_count,
            actual_token_balance,
            untracked_surplus,
            expired,
        })
    }

    /// Returns a grant view with computed remaining balance, status, and live pair approval state.
    pub fn get_grant(env: Env, grant_id: Symbol) -> Result<GrantView, ContractError> {
        let state = load_state(&env)?;
        let grant_key = DataKey::Grant(grant_id);
        let grant: Grant = env
            .storage()
            .persistent()
            .get(&grant_key)
            .ok_or(ContractError::GrantNotFound)?;
        Ok(build_grant_view(&env, &state, grant))
    }

    /// Lists all grants registered on this mission.
    pub fn list_grants(env: Env) -> Result<Vec<GrantView>, ContractError> {
        let state = load_state(&env)?;
        let ids = load_grant_ids(&env);
        let mut out = Vec::new(&env);
        for id in ids.iter() {
            if let Some(grant) = env.storage().persistent().get::<_, Grant>(&DataKey::Grant(id)) {
                out.push_back(build_grant_view(&env, &state, grant));
            }
        }
        Ok(out)
    }

    /// Returns whether an (agent, vendor) pair is currently approved by the Owner.
    pub fn is_pair_approved(env: Env, agent: Address, vendor: Address) -> bool {
        is_pair_approved_internal(&env, &agent, &vendor)
    }

    /// Lists all currently Owner-approved (agent, vendor) pairs.
    pub fn list_approved_pairs(env: Env) -> Vec<ApprovedPair> {
        load_approved_pairs(&env)
    }

    /// Returns whether a 32-byte invoice identifier has already been paid on this mission.
    pub fn is_invoice_paid(env: Env, invoice_id: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Invoice(invoice_id))
    }
}

fn load_state(env: &Env) -> Result<MissionState, ContractError> {
    env.storage()
        .instance()
        .get(&DataKey::Mission)
        .ok_or(ContractError::NotInitialized)
}

fn load_grant_ids(env: &Env) -> Vec<Symbol> {
    env.storage()
        .instance()
        .get(&DataKey::GrantIds)
        .unwrap_or_else(|| Vec::new(env))
}

fn load_approved_pairs(env: &Env) -> Vec<ApprovedPair> {
    env.storage()
        .instance()
        .get(&DataKey::ApprovedPairs)
        .unwrap_or_else(|| Vec::new(env))
}

fn is_pair_approved_internal(env: &Env, agent: &Address, vendor: &Address) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::ApprovedPair(agent.clone(), vendor.clone()))
}

fn build_grant_view(env: &Env, state: &MissionState, grant: Grant) -> GrantView {
    let now = env.ledger().timestamp();
    let raw_remaining = grant.cap.saturating_sub(grant.spent);
    let computed_status = if grant.revoked || state.status == MissionStatus::Closed {
        if raw_remaining == 0 {
            GrantStatus::Exhausted
        } else {
            GrantStatus::Revoked
        }
    } else if raw_remaining == 0 {
        GrantStatus::Exhausted
    } else if now >= grant.expiry || now >= state.mission_expiry {
        GrantStatus::Expired
    } else {
        GrantStatus::Active
    };

    let remaining = if grant.revoked || state.status == MissionStatus::Closed {
        0
    } else {
        raw_remaining
    };

    let pair_approved = is_pair_approved_internal(env, &grant.agent, &grant.vendor);

    GrantView {
        grant_id: grant.grant_id,
        agent: grant.agent,
        vendor: grant.vendor,
        cap: grant.cap,
        spent: grant.spent,
        remaining,
        max_per_payment: grant.max_per_payment,
        expiry: grant.expiry,
        revoked: grant.revoked,
        computed_status,
        pair_approved,
    }
}

fn extend_instance_ttl(env: &Env) {
    let max_ttl = env.storage().max_ttl();
    let extend_to = core::cmp::min(TARGET_TTL_LEDGERS, max_ttl);
    let threshold = core::cmp::min(TARGET_TTL_THRESHOLD, extend_to / 2);
    if extend_to > 0 {
        env.storage().instance().extend_ttl(threshold, extend_to);
    }
}

fn extend_persistent_ttl(env: &Env, key: &DataKey) {
    let max_ttl = env.storage().max_ttl();
    let extend_to = core::cmp::min(TARGET_TTL_LEDGERS, max_ttl);
    let threshold = core::cmp::min(TARGET_TTL_THRESHOLD, extend_to / 2);
    if extend_to > 0 {
        env.storage()
            .persistent()
            .extend_ttl(key, threshold, extend_to);
    }
}
