use super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Deployer as _, Ledger, MockAuth, MockAuthInvoke,
    },
    token,
    xdr::{ContractEventBody, ContractEventType, ScError, ScErrorCode, ScVal},
    Address, BytesN, Env, IntoVal, InvokeError, Map,
};

const ONE_UNIT: i128 = 10_000_000; // 7 decimals (1.00 USDC / XLM = 10_000_000 stroops)

#[derive(Clone)]
struct Actors {
    owner: Address,
    manager: Address,
    research: Address,
    vision: Address,
    vendor_research: Address,
    vendor_vision: Address,
    outsider: Address,
}

fn invoice(env: &Env, seed: u8) -> BytesN<32> {
    let mut bytes = [0u8; 32];
    bytes[0] = seed;
    bytes[31] = seed.wrapping_mul(13);
    BytesN::from_array(env, &bytes)
}

fn approve_default_pairs(client: &MissionVaultClient, actors: &Actors) {
    client.approve_pair(&actors.research, &actors.vendor_research);
    client.approve_pair(&actors.vision, &actors.vendor_vision);
}

fn assert_invariants(client: &MissionVaultClient) {
    let s = client.status();
    assert!(s.funded >= 0, "funded must be non-negative");
    assert!(s.spent >= 0, "spent must be non-negative");
    assert!(s.unlocked >= 0, "unlocked must be non-negative");
    assert!(
        s.active_allocated >= 0,
        "active_allocated must be non-negative"
    );
    assert!(s.refunded >= 0, "refunded must be non-negative");
    assert!(
        s.actual_token_balance >= 0,
        "actual_token_balance must be non-negative"
    );
    assert!(
        s.untracked_surplus >= 0,
        "untracked_surplus must be non-negative"
    );

    assert_eq!(
        s.funded,
        s.spent + s.unlocked + s.active_allocated + s.refunded,
        "accounting invariant broken"
    );
    assert_eq!(
        s.actual_token_balance,
        s.unlocked + s.active_allocated + s.untracked_surplus,
        "vault balance invariant broken"
    );

    let grants = client.list_grants();
    let mut active_sum: i128 = 0;
    for g in grants.iter() {
        assert!(g.spent >= 0 && g.spent <= g.cap);
        assert!(g.remaining >= 0);
        if !g.revoked && s.status != MissionStatus::Closed {
            assert_eq!(g.remaining, g.cap - g.spent);
            active_sum += g.remaining;
        } else {
            assert_eq!(g.remaining, 0);
        }
    }
    assert_eq!(
        s.active_allocated, active_sum,
        "active_allocated must equal sum of non-revoked grant remainders"
    );
}

fn setup_env_with_all_auths() -> (
    Env,
    Actors,
    Address,
    MissionVaultClient<'static>,
    token::Client<'static>,
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);

    let actors = Actors {
        owner: Address::generate(&env),
        manager: Address::generate(&env),
        research: Address::generate(&env),
        vision: Address::generate(&env),
        vendor_research: Address::generate(&env),
        vendor_vision: Address::generate(&env),
        outsider: Address::generate(&env),
    };

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_sac = token::StellarAssetClient::new(&env, &token_id);
    let token_client = token::Client::new(&env, &token_id);

    token_sac.mint(&actors.owner, &(10 * ONE_UNIT));
    token_sac.mint(&actors.outsider, &(5 * ONE_UNIT));

    let mission_expiry: u64 = 1_700_000_000 + 86_400;
    let vault_id = env.register(
        MissionVault,
        (
            actors.owner.clone(),
            actors.manager.clone(),
            token_id.clone(),
            mission_expiry,
        ),
    );
    let client = MissionVaultClient::new(&env, &vault_id);

    (env, actors, vault_id, client, token_client)
}

#[test]
fn test_full_end_to_end_demo_and_invariants() {
    let (env, actors, vault_id, client, token_client) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();

    let s0 = client.status();
    assert_eq!(s0.status, MissionStatus::Created);
    assert_invariants(&client);

    // Stage 1: Owner approves pairs & funds 1.00; Manager grants 0.40 Research & 0.30 Vision
    approve_default_pairs(&client, &actors);
    assert_eq!(client.list_approved_pairs().len(), 2);
    assert!(client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert!(!client.is_pair_approved(&actors.research, &actors.vendor_vision));

    client.fund(&ONE_UNIT);
    assert_invariants(&client);

    client.grant(
        &symbol_short!("research"),
        &actors.research,
        &actors.vendor_research,
        &4_000_000,
        &2_000_000,
        &(now + 3600),
    );
    assert_invariants(&client);

    client.grant(
        &symbol_short!("vision"),
        &actors.vision,
        &actors.vendor_vision,
        &3_000_000,
        &2_500_000,
        &(now + 3600),
    );
    assert_invariants(&client);

    let s1 = client.status();
    assert_eq!(s1.status, MissionStatus::Active);
    assert_eq!(s1.funded, 10_000_000);
    assert_eq!(s1.unlocked, 3_000_000);
    assert_eq!(s1.active_allocated, 7_000_000);

    // Stage 2: Valid payments (0.12 + 0.10)
    client.pay(
        &symbol_short!("research"),
        &invoice(&env, 1),
        &actors.vendor_research,
        &1_200_000,
    );
    assert_invariants(&client);

    client.pay(
        &symbol_short!("vision"),
        &invoice(&env, 2),
        &actors.vendor_vision,
        &1_000_000,
    );
    assert_invariants(&client);

    // Stage 3: Vision tries 0.25 (> 0.20 remaining), wrong vendor, and Manager tries unapproved cross-pair
    let over_cap = client.try_pay(
        &symbol_short!("vision"),
        &invoice(&env, 3),
        &actors.vendor_vision,
        &2_500_000,
    );
    assert_eq!(over_cap, Err(Ok(ContractError::ExceedsGrantRemaining)));
    assert_invariants(&client);

    let wrong_vendor = client.try_pay(
        &symbol_short!("vision"),
        &invoice(&env, 4),
        &actors.vendor_research,
        &500_000,
    );
    assert_eq!(wrong_vendor, Err(Ok(ContractError::InvalidVendor)));
    assert_invariants(&client);

    let unapproved_pair = client.try_grant(
        &symbol_short!("sybil"),
        &actors.research,
        &actors.vendor_vision,
        &1_000_000,
        &500_000,
        &(now + 3600),
    );
    assert_eq!(unapproved_pair, Err(Ok(ContractError::PairNotApproved)));
    assert_invariants(&client);

    // Stage 4: Research pays 0.08 after Vision failed
    client.pay(
        &symbol_short!("research"),
        &invoice(&env, 5),
        &actors.vendor_research,
        &800_000,
    );
    assert_invariants(&client);

    // Stage 5: Owner closes -> refunds 0.70
    let refunded = client.close();
    assert_eq!(refunded, 7_000_000);
    assert_invariants(&client);

    let final_state = client.status();
    assert_eq!(final_state.status, MissionStatus::Closed);
    assert_eq!(final_state.funded, 10_000_000);
    assert_eq!(final_state.spent, 3_000_000);
    assert_eq!(final_state.unlocked, 0);
    assert_eq!(final_state.active_allocated, 0);
    assert_eq!(final_state.refunded, 7_000_000);
    assert_eq!(token_client.balance(&vault_id), 0);
    assert_eq!(token_client.balance(&actors.vendor_research), 2_000_000);
    assert_eq!(token_client.balance(&actors.vendor_vision), 1_000_000);
    assert_eq!(token_client.balance(&actors.owner), 97_000_000);
}

#[test]
fn test_owner_fund_accepted_and_manager_grant_accepted() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    client.grant(
        &symbol_short!("g1"),
        &actors.research,
        &actors.vendor_research,
        &2_000_000,
        &1_000_000,
        &(env.ledger().timestamp() + 1000),
    );
    let s = client.status();
    assert_eq!(s.funded, 5_000_000);
    assert_eq!(s.unlocked, 3_000_000);
    assert_eq!(s.active_allocated, 2_000_000);
    assert_invariants(&client);
}

#[test]
fn test_grant_exceeding_unlocked_is_rejected() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    let res = client.try_grant(
        &symbol_short!("too_big"),
        &actors.research,
        &actors.vendor_research,
        &6_000_000,
        &1_000_000,
        &(env.ledger().timestamp() + 1000),
    );
    assert_eq!(res, Err(Ok(ContractError::InsufficientUnlocked)));
    assert_invariants(&client);
}

#[test]
fn test_exceeds_max_per_payment_is_rejected() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    client.grant(
        &symbol_short!("g1"),
        &actors.research,
        &actors.vendor_research,
        &4_000_000,
        &1_000_000,
        &(env.ledger().timestamp() + 1000),
    );
    let res = client.try_pay(
        &symbol_short!("g1"),
        &invoice(&env, 1),
        &actors.vendor_research,
        &1_000_001,
    );
    assert_eq!(res, Err(Ok(ContractError::ExceedsMaxPerPayment)));
    assert_invariants(&client);
}

#[test]
fn test_zero_and_negative_amounts_are_rejected() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    approve_default_pairs(&client, &actors);
    assert_eq!(client.try_fund(&0), Err(Ok(ContractError::InvalidAmount)));
    assert_eq!(client.try_fund(&-5), Err(Ok(ContractError::InvalidAmount)));

    client.fund(&5_000_000);
    assert_eq!(
        client.try_grant(
            &symbol_short!("z1"),
            &actors.research,
            &actors.vendor_research,
            &0,
            &100,
            &(env.ledger().timestamp() + 1000)
        ),
        Err(Ok(ContractError::InvalidAmount))
    );
    assert_eq!(
        client.try_grant(
            &symbol_short!("z2"),
            &actors.research,
            &actors.vendor_research,
            &1_000_000,
            &-1,
            &(env.ledger().timestamp() + 1000)
        ),
        Err(Ok(ContractError::InvalidAmount))
    );

    client.grant(
        &symbol_short!("g1"),
        &actors.research,
        &actors.vendor_research,
        &1_000_000,
        &500_000,
        &(env.ledger().timestamp() + 1000),
    );
    assert_eq!(
        client.try_pay(
            &symbol_short!("g1"),
            &invoice(&env, 1),
            &actors.vendor_research,
            &0
        ),
        Err(Ok(ContractError::InvalidAmount))
    );
    assert_eq!(
        client.try_pay(
            &symbol_short!("g1"),
            &invoice(&env, 2),
            &actors.vendor_research,
            &-100
        ),
        Err(Ok(ContractError::InvalidAmount))
    );
    assert_invariants(&client);
}

#[test]
fn test_expired_grant_and_expired_mission_are_rejected() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    client.grant(
        &symbol_short!("short"),
        &actors.research,
        &actors.vendor_research,
        &2_000_000,
        &1_000_000,
        &(now + 100),
    );

    env.ledger().set_timestamp(now + 100);
    let view = client.get_grant(&symbol_short!("short"));
    assert_eq!(view.computed_status, GrantStatus::Expired);

    let res = client.try_pay(
        &symbol_short!("short"),
        &invoice(&env, 1),
        &actors.vendor_research,
        &500_000,
    );
    assert_eq!(res, Err(Ok(ContractError::GrantExpired)));

    // Owner can still revoke an expired grant to return unused budget to unlocked
    client.revoke(&symbol_short!("short"));
    assert_eq!(client.status().unlocked, 5_000_000);

    // Advance past mission expiry
    env.ledger().set_timestamp(now + 86_400);
    assert_eq!(
        client.try_fund(&1_000_000),
        Err(Ok(ContractError::MissionExpired))
    );
    assert_invariants(&client);
}

#[test]
fn test_revoked_grant_blocks_payment_and_returns_remaining_to_unlocked() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    client.grant(
        &symbol_short!("g1"),
        &actors.research,
        &actors.vendor_research,
        &3_000_000,
        &2_000_000,
        &(now + 1000),
    );
    client.pay(
        &symbol_short!("g1"),
        &invoice(&env, 1),
        &actors.vendor_research,
        &1_000_000,
    );

    client.revoke(&symbol_short!("g1"));
    assert_eq!(client.status().unlocked, 4_000_000);
    assert_eq!(client.status().active_allocated, 0);
    assert_eq!(
        client.get_grant(&symbol_short!("g1")).computed_status,
        GrantStatus::Revoked
    );

    let res = client.try_pay(
        &symbol_short!("g1"),
        &invoice(&env, 2),
        &actors.vendor_research,
        &500_000,
    );
    assert_eq!(res, Err(Ok(ContractError::GrantRevoked)));

    assert_eq!(
        client.try_revoke(&symbol_short!("g1")),
        Err(Ok(ContractError::AlreadyRevoked))
    );
    assert_invariants(&client);
}

#[test]
fn test_invoice_replay_blocked_same_and_cross_grant() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    client.grant(
        &symbol_short!("g1"),
        &actors.research,
        &actors.vendor_research,
        &2_000_000,
        &1_000_000,
        &(now + 1000),
    );
    client.grant(
        &symbol_short!("g2"),
        &actors.vision,
        &actors.vendor_vision,
        &2_000_000,
        &1_000_000,
        &(now + 1000),
    );

    let inv = invoice(&env, 42);
    assert!(!client.is_invoice_paid(&inv));
    client.pay(&symbol_short!("g1"), &inv, &actors.vendor_research, &500_000);
    assert!(client.is_invoice_paid(&inv));

    // Same grant replay
    assert_eq!(
        client.try_pay(&symbol_short!("g1"), &inv, &actors.vendor_research, &500_000),
        Err(Ok(ContractError::InvoiceAlreadyPaid))
    );
    // Cross-grant replay with same invoice_id
    assert_eq!(
        client.try_pay(&symbol_short!("g2"), &inv, &actors.vendor_vision, &500_000),
        Err(Ok(ContractError::InvoiceAlreadyPaid))
    );
    assert_invariants(&client);
}

#[test]
fn test_double_close_and_post_close_mutations_rejected() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    client.grant(
        &symbol_short!("g1"),
        &actors.research,
        &actors.vendor_research,
        &2_000_000,
        &1_000_000,
        &(now + 1000),
    );
    assert_eq!(client.close(), 5_000_000);
    assert_eq!(client.try_close(), Err(Ok(ContractError::MissionClosed)));
    assert_eq!(
        client.try_fund(&1_000_000),
        Err(Ok(ContractError::MissionClosed))
    );
    assert_eq!(
        client.try_approve_pair(&actors.outsider, &actors.vendor_research),
        Err(Ok(ContractError::MissionClosed))
    );
    assert_eq!(
        client.try_revoke_pair(&actors.research, &actors.vendor_research),
        Err(Ok(ContractError::MissionClosed))
    );
    assert_eq!(
        client.try_grant(
            &symbol_short!("g2"),
            &actors.vision,
            &actors.vendor_vision,
            &1_000_000,
            &500_000,
            &(now + 1000)
        ),
        Err(Ok(ContractError::MissionNotActive))
    );
    assert_eq!(
        client.try_pay(
            &symbol_short!("g1"),
            &invoice(&env, 9),
            &actors.vendor_research,
            &500_000
        ),
        Err(Ok(ContractError::MissionNotActive))
    );
    assert_eq!(
        client.try_revoke(&symbol_short!("g1")),
        Err(Ok(ContractError::MissionNotActive))
    );
    assert_invariants(&client);
}

#[test]
fn test_sequential_cap_exhaustion_prevents_overdraw() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);
    client.grant(
        &symbol_short!("g1"),
        &actors.research,
        &actors.vendor_research,
        &2_500_000,
        &1_000_000,
        &(now + 1000),
    );

    client.pay(
        &symbol_short!("g1"),
        &invoice(&env, 1),
        &actors.vendor_research,
        &1_000_000,
    );
    client.pay(
        &symbol_short!("g1"),
        &invoice(&env, 2),
        &actors.vendor_research,
        &1_000_000,
    );
    client.pay(
        &symbol_short!("g1"),
        &invoice(&env, 3),
        &actors.vendor_research,
        &500_000,
    );

    assert_eq!(
        client.get_grant(&symbol_short!("g1")).computed_status,
        GrantStatus::Exhausted
    );
    assert_eq!(
        client.try_pay(
            &symbol_short!("g1"),
            &invoice(&env, 4),
            &actors.vendor_research,
            &1
        ),
        Err(Ok(ContractError::ExceedsGrantRemaining))
    );
    assert_invariants(&client);
}

#[test]
fn test_untracked_direct_transfer_not_treated_as_funded_or_refunded() {
    let (_env, actors, vault_id, client, token_client) = setup_env_with_all_auths();
    client.fund(&ONE_UNIT);
    // Stranger sends 0.50 directly outside fund()
    token_client.transfer(&actors.outsider, &vault_id, &5_000_000);

    let s = client.status();
    assert_eq!(s.funded, 10_000_000);
    assert_eq!(s.unlocked, 10_000_000);
    assert_eq!(s.actual_token_balance, 15_000_000);
    assert_eq!(s.untracked_surplus, 5_000_000);
    assert_invariants(&client);

    let refunded = client.close();
    assert_eq!(refunded, 10_000_000);
    let after = client.status();
    assert_eq!(after.refunded, 10_000_000);
    assert_eq!(after.actual_token_balance, 5_000_000);
    assert_eq!(after.untracked_surplus, 5_000_000);
    assert_invariants(&client);
}

#[test]
fn test_manager_cannot_grant_to_self_or_duplicate_grant_id() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    approve_default_pairs(&client, &actors);
    client.fund(&5_000_000);

    // Manager trying to set themselves as vendor
    assert_eq!(
        client.try_grant(
            &symbol_short!("self_v"),
            &actors.research,
            &actors.manager,
            &1_000_000,
            &500_000,
            &(now + 1000)
        ),
        Err(Ok(ContractError::InvalidGrantParams))
    );
    // Manager trying to set themselves as agent
    assert_eq!(
        client.try_grant(
            &symbol_short!("self_a"),
            &actors.manager,
            &actors.vendor_research,
            &1_000_000,
            &500_000,
            &(now + 1000)
        ),
        Err(Ok(ContractError::InvalidGrantParams))
    );

    client.grant(
        &symbol_short!("dup"),
        &actors.research,
        &actors.vendor_research,
        &1_000_000,
        &500_000,
        &(now + 1000),
    );
    assert_eq!(
        client.try_grant(
            &symbol_short!("dup"),
            &actors.vision,
            &actors.vendor_vision,
            &1_000_000,
            &500_000,
            &(now + 1000)
        ),
        Err(Ok(ContractError::GrantAlreadyExists))
    );
    assert_invariants(&client);
}

// ============================================================================
// OWNER WHITELIST HARDENING TESTS (CLOSING MANAGER SYBIL DELEGATION VECTOR)
// ============================================================================

#[test]
fn test_unauthorized_pair_grant_rejected_closing_manager_sybil_vector() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    client.fund(&(5 * ONE_UNIT));

    // Only (research, vendor_research) is approved by Owner
    client.approve_pair(&actors.research, &actors.vendor_research);

    // Manager attempts delegating to fresh colluding Sybil pair (outsider -> vendor_vision)
    let sybil_vendor = Address::generate(&env);
    assert_eq!(
        client.try_grant(
            &symbol_short!("sybil"),
            &actors.outsider,
            &sybil_vendor,
            &2_000_000,
            &2_000_000,
            &(now + 1000)
        ),
        Err(Ok(ContractError::PairNotApproved))
    );

    // Manager attempts cross-pairing approved Research agent with Vision vendor (not approved!)
    assert_eq!(
        client.try_grant(
            &symbol_short!("cross"),
            &actors.research,
            &actors.vendor_vision,
            &2_000_000,
            &1_000_000,
            &(now + 1000)
        ),
        Err(Ok(ContractError::PairNotApproved))
    );

    // Approved pair works cleanly
    client.grant(
        &symbol_short!("ok"),
        &actors.research,
        &actors.vendor_research,
        &2_000_000,
        &1_000_000,
        &(now + 1000),
    );
    assert_invariants(&client);
}

#[test]
fn test_owner_approve_and_revoke_pair_blocks_grant_and_active_pay() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    client.fund(&(5 * ONE_UNIT));

    client.approve_pair(&actors.research, &actors.vendor_research);
    client.grant(
        &symbol_short!("r1"),
        &actors.research,
        &actors.vendor_research,
        &3_000_000,
        &1_500_000,
        &(now + 1000),
    );

    // Valid payment while pair is approved
    client.pay(
        &symbol_short!("r1"),
        &invoice(&env, 10),
        &actors.vendor_research,
        &1_000_000,
    );
    assert_invariants(&client);

    // Owner revokes the pair mid-mission
    client.revoke_pair(&actors.research, &actors.vendor_research);
    assert!(!client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert_eq!(client.list_approved_pairs().len(), 0);
    assert!(!client.get_grant(&symbol_short!("r1")).pair_approved);

    // Both existing grant payment AND new grant creation are blocked immediately
    assert_eq!(
        client.try_pay(
            &symbol_short!("r1"),
            &invoice(&env, 11),
            &actors.vendor_research,
            &500_000
        ),
        Err(Ok(ContractError::PairNotApproved))
    );
    assert_eq!(
        client.try_grant(
            &symbol_short!("r2"),
            &actors.research,
            &actors.vendor_research,
            &1_000_000,
            &500_000,
            &(now + 1000)
        ),
        Err(Ok(ContractError::PairNotApproved))
    );
    assert_invariants(&client);

    // Owner re-approves pair -> payment resumes smoothly without breaking accounting
    client.approve_pair(&actors.research, &actors.vendor_research);
    assert!(client.get_grant(&symbol_short!("r1")).pair_approved);
    client.pay(
        &symbol_short!("r1"),
        &invoice(&env, 12),
        &actors.vendor_research,
        &500_000,
    );
    assert_eq!(client.status().spent, 1_500_000);
    assert_invariants(&client);
}

#[test]
fn test_approve_pair_validation_duplicate_and_revocation_errors() {
    let (_env, actors, vault_id, client, _token) = setup_env_with_all_auths();

    // Invalid pairs rejected
    assert_eq!(
        client.try_approve_pair(&actors.manager, &actors.vendor_research),
        Err(Ok(ContractError::InvalidGrantParams))
    );
    assert_eq!(
        client.try_approve_pair(&actors.research, &actors.manager),
        Err(Ok(ContractError::InvalidGrantParams))
    );
    assert_eq!(
        client.try_approve_pair(&actors.owner, &actors.vendor_research),
        Err(Ok(ContractError::InvalidGrantParams))
    );
    assert_eq!(
        client.try_approve_pair(&actors.research, &vault_id),
        Err(Ok(ContractError::InvalidGrantParams))
    );

    client.approve_pair(&actors.research, &actors.vendor_research);
    assert_eq!(
        client.try_approve_pair(&actors.research, &actors.vendor_research),
        Err(Ok(ContractError::PairAlreadyApproved))
    );
    assert_eq!(
        client.try_revoke_pair(&actors.vision, &actors.vendor_vision),
        Err(Ok(ContractError::PairNotApproved))
    );
}

// ============================================================================
// NON-mock_all_auths AUTHORIZATION SECURITY TESTS
// ============================================================================

fn assert_auth_error_recorded(env: &Env, prev_diag_len: usize) {
    let diag = env.host().get_diagnostic_events().unwrap();
    let new_events = &diag.0[prev_diag_len..];
    let has_auth_error = new_events.iter().any(|ev| {
        if ev.event.type_ != ContractEventType::Diagnostic {
            return false;
        }
        let ContractEventBody::V0(body) = &ev.event.body;
        let in_topics = body.topics.iter().any(|v| {
            matches!(
                v,
                ScVal::Error(ScError::Auth(ScErrorCode::InvalidAction))
            )
        });
        let in_data = matches!(
            body.data,
            ScVal::Error(ScError::Auth(ScErrorCode::InvalidAction))
        );
        in_topics || in_data
    });
    assert!(
        has_auth_error,
        "expected diagnostic event recording ScError::Auth(InvalidAction)"
    );
}

fn setup_no_all_auths() -> (
    Env,
    Actors,
    Address,
    MissionVaultClient<'static>,
    Address,
    token::Client<'static>,
) {
    let env = Env::default();
    env.ledger().set_timestamp(1_700_000_000);

    let actors = Actors {
        owner: Address::generate(&env),
        manager: Address::generate(&env),
        research: Address::generate(&env),
        vision: Address::generate(&env),
        vendor_research: Address::generate(&env),
        vendor_vision: Address::generate(&env),
        outsider: Address::generate(&env),
    };

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_sac = token::StellarAssetClient::new(&env, &token_id);
    let token_client = token::Client::new(&env, &token_id);

    // Mint requires admin auth once using scoped mock_all_auths
    token_sac
        .mock_all_auths()
        .mint(&actors.owner, &(10 * ONE_UNIT));

    let vault_id = env.register(
        MissionVault,
        (
            actors.owner.clone(),
            actors.manager.clone(),
            token_id.clone(),
            1_700_086_400u64,
        ),
    );
    let client = MissionVaultClient::new(&env, &vault_id);
    (env, actors, vault_id, client, token_id, token_client)
}

#[test]
fn test_auth_unauthorized_fund_rejected() {
    let (env, actors, vault_id, client, _token_id, token_client) = setup_no_all_auths();

    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Created);
    assert_eq!(before_status.funded, 0);
    assert_eq!(before_status.unlocked, 0);
    assert!(before_pairs.is_empty());
    assert!(before_grants.is_empty());
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);
    assert_eq!(token_client.balance(&actors.manager), 0);

    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let res = client
        .mock_auths(&[MockAuth {
            address: &actors.manager,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "fund",
                args: (ONE_UNIT,).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_fund(&ONE_UNIT);
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);
    assert_eq!(token_client.balance(&actors.manager), 0);
    assert_invariants(&client);
}

#[test]
fn test_auth_manager_cannot_approve_pair() {
    let (env, actors, vault_id, client, _token_id, token_client) = setup_no_all_auths();

    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Created);
    assert!(!client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert!(before_pairs.is_empty());
    assert!(before_grants.is_empty());
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);

    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let res = client
        .mock_auths(&[MockAuth {
            address: &actors.manager,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "approve_pair",
                args: (actors.research.clone(), actors.vendor_research.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_approve_pair(&actors.research, &actors.vendor_research);
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert!(!client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);
    assert_invariants(&client);
}

#[test]
fn test_auth_worker_cannot_approve_pair() {
    let (env, actors, vault_id, client, _token_id, token_client) = setup_no_all_auths();

    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Created);
    assert!(!client.is_pair_approved(&actors.vision, &actors.vendor_vision));
    assert!(before_pairs.is_empty());
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);

    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let res = client
        .mock_auths(&[MockAuth {
            address: &actors.vision,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "approve_pair",
                args: (actors.vision.clone(), actors.vendor_vision.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_approve_pair(&actors.vision, &actors.vendor_vision);
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert!(!client.is_pair_approved(&actors.vision, &actors.vendor_vision));
    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);
    assert_invariants(&client);
}

#[test]
fn test_auth_owner_cannot_call_grant_without_manager_auth() {
    let (env, actors, vault_id, client, token_id, token_client) = setup_no_all_auths();
    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "approve_pair",
                args: (actors.research.clone(), actors.vendor_research.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .approve_pair(&actors.research, &actors.vendor_research);

    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "fund",
                args: (ONE_UNIT,).into_val(&env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &token_id,
                    fn_name: "transfer",
                    args: (actors.owner.clone(), vault_id.clone(), ONE_UNIT).into_val(&env),
                    sub_invokes: &[],
                }],
            },
        }])
        .fund(&ONE_UNIT);

    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Active);
    assert_eq!(before_status.funded, ONE_UNIT);
    assert_eq!(before_status.unlocked, ONE_UNIT);
    assert_eq!(before_status.active_allocated, 0);
    assert_eq!(before_status.grant_count, 0);
    assert_eq!(before_pairs.len(), 1);
    assert!(before_grants.is_empty());
    assert_eq!(token_client.balance(&actors.owner), 9 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);

    // Owner tries to call grant() -> must fail because manager.require_auth() is enforced
    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let res = client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "grant",
                args: (
                    symbol_short!("g1"),
                    actors.research.clone(),
                    actors.vendor_research.clone(),
                    2_000_000i128,
                    1_000_000i128,
                    1_700_010_000u64,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_grant(
            &symbol_short!("g1"),
            &actors.research,
            &actors.vendor_research,
            &2_000_000,
            &1_000_000,
            &1_700_010_000,
        );
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert_eq!(token_client.balance(&actors.owner), 9 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);
    assert_invariants(&client);
}

#[test]
fn test_auth_manager_cannot_close_and_drain_owner_funds() {
    let (env, actors, vault_id, client, token_id, token_client) = setup_no_all_auths();
    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "fund",
                args: (ONE_UNIT,).into_val(&env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &token_id,
                    fn_name: "transfer",
                    args: (actors.owner.clone(), vault_id.clone(), ONE_UNIT).into_val(&env),
                    sub_invokes: &[],
                }],
            },
        }])
        .fund(&ONE_UNIT);

    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Active);
    assert_eq!(before_status.funded, ONE_UNIT);
    assert_eq!(before_status.unlocked, ONE_UNIT);
    assert_eq!(before_status.refunded, 0);
    assert!(before_pairs.is_empty());
    assert!(before_grants.is_empty());
    assert_eq!(token_client.balance(&actors.owner), 9 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);
    assert_eq!(token_client.balance(&actors.manager), 0);

    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let res = client
        .mock_auths(&[MockAuth {
            address: &actors.manager,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "close",
                args: ().into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_close();
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert_eq!(token_client.balance(&actors.owner), 9 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);
    assert_eq!(token_client.balance(&actors.manager), 0);
    assert_invariants(&client);
}

#[test]
fn test_auth_worker_cannot_pay_another_workers_grant() {
    let (env, actors, vault_id, client, token_id, token_client) = setup_no_all_auths();
    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "approve_pair",
                args: (actors.vision.clone(), actors.vendor_vision.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .approve_pair(&actors.vision, &actors.vendor_vision);

    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "fund",
                args: (ONE_UNIT,).into_val(&env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &token_id,
                    fn_name: "transfer",
                    args: (actors.owner.clone(), vault_id.clone(), ONE_UNIT).into_val(&env),
                    sub_invokes: &[],
                }],
            },
        }])
        .fund(&ONE_UNIT);

    client
        .mock_auths(&[MockAuth {
            address: &actors.manager,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "grant",
                args: (
                    symbol_short!("vision"),
                    actors.vision.clone(),
                    actors.vendor_vision.clone(),
                    3_000_000i128,
                    2_000_000i128,
                    1_700_010_000u64,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .grant(
            &symbol_short!("vision"),
            &actors.vision,
            &actors.vendor_vision,
            &3_000_000,
            &2_000_000,
            &1_700_010_000,
        );

    let inv = invoice(&env, 99);
    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Active);
    assert_eq!(before_status.spent, 0);
    assert_eq!(before_status.unlocked, 7_000_000);
    assert_eq!(before_status.active_allocated, 3_000_000);
    assert_eq!(before_pairs.len(), 1);
    assert_eq!(before_grants.len(), 1);
    assert!(!client.is_invoice_paid(&inv));
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);
    assert_eq!(token_client.balance(&actors.vendor_vision), 0);
    assert_eq!(token_client.balance(&actors.research), 0);

    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let res = client
        .mock_auths(&[MockAuth {
            address: &actors.research,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "pay",
                args: (
                    symbol_short!("vision"),
                    inv.clone(),
                    actors.vendor_vision.clone(),
                    500_000i128,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_pay(&symbol_short!("vision"), &inv, &actors.vendor_vision, &500_000);
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert!(!client.is_invoice_paid(&inv));
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);
    assert_eq!(token_client.balance(&actors.vendor_vision), 0);
    assert_eq!(token_client.balance(&actors.research), 0);
    assert_invariants(&client);
}

#[test]
fn test_auth_manager_cannot_revoke_grant() {
    let (env, actors, vault_id, client, token_id, token_client) = setup_no_all_auths();
    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "approve_pair",
                args: (actors.research.clone(), actors.vendor_research.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .approve_pair(&actors.research, &actors.vendor_research);

    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "fund",
                args: (ONE_UNIT,).into_val(&env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &token_id,
                    fn_name: "transfer",
                    args: (actors.owner.clone(), vault_id.clone(), ONE_UNIT).into_val(&env),
                    sub_invokes: &[],
                }],
            },
        }])
        .fund(&ONE_UNIT);

    client
        .mock_auths(&[MockAuth {
            address: &actors.manager,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "grant",
                args: (
                    symbol_short!("g1"),
                    actors.research.clone(),
                    actors.vendor_research.clone(),
                    2_000_000i128,
                    1_000_000i128,
                    1_700_010_000u64,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .grant(
            &symbol_short!("g1"),
            &actors.research,
            &actors.vendor_research,
            &2_000_000,
            &1_000_000,
            &1_700_010_000,
        );

    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Active);
    assert_eq!(before_status.unlocked, 8_000_000);
    assert_eq!(before_status.active_allocated, 2_000_000);
    assert_eq!(before_grants.len(), 1);
    assert!(!client.get_grant(&symbol_short!("g1")).revoked);
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);
    assert_eq!(token_client.balance(&actors.owner), 9 * ONE_UNIT);

    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let res = client
        .mock_auths(&[MockAuth {
            address: &actors.manager,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "revoke",
                args: (symbol_short!("g1"),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_revoke(&symbol_short!("g1"));
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert!(!client.get_grant(&symbol_short!("g1")).revoked);
    assert_eq!(
        client.get_grant(&symbol_short!("g1")).computed_status,
        GrantStatus::Active
    );
    assert_eq!(token_client.balance(&vault_id), ONE_UNIT);
    assert_eq!(token_client.balance(&actors.owner), 9 * ONE_UNIT);
    assert_invariants(&client);
}

#[test]
fn test_auth_manager_and_worker_cannot_revoke_pair() {
    let (env, actors, vault_id, client, _token_id, token_client) = setup_no_all_auths();
    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "approve_pair",
                args: (actors.research.clone(), actors.vendor_research.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .approve_pair(&actors.research, &actors.vendor_research);

    let before_status = client.status();
    let before_pairs = client.list_approved_pairs();
    let before_grants = client.list_grants();
    assert_eq!(before_status.status, MissionStatus::Created);
    assert_eq!(before_pairs.len(), 1);
    assert!(client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);

    // Manager attempts revoke_pair -> rejected, pair remains approved
    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let mgr_res = client
        .mock_auths(&[MockAuth {
            address: &actors.manager,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "revoke_pair",
                args: (actors.research.clone(), actors.vendor_research.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_revoke_pair(&actors.research, &actors.vendor_research);
    assert_eq!(mgr_res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert!(client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);

    // Worker attempts revoke_pair -> rejected, pair remains approved
    let diag_len = env.host().get_diagnostic_events().unwrap().0.len();
    let worker_res = client
        .mock_auths(&[MockAuth {
            address: &actors.research,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "revoke_pair",
                args: (actors.research.clone(), actors.vendor_research.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_revoke_pair(&actors.research, &actors.vendor_research);
    assert_eq!(worker_res, Err(Err(InvokeError::Abort)));
    assert_auth_error_recorded(&env, diag_len);

    assert!(client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert_eq!(client.status(), before_status);
    assert_eq!(client.list_approved_pairs(), before_pairs);
    assert_eq!(client.list_grants(), before_grants);
    assert_eq!(token_client.balance(&actors.owner), 10 * ONE_UNIT);
    assert_eq!(token_client.balance(&vault_id), 0);
    assert_invariants(&client);

    // Legitimate Owner revoke_pair succeeds
    client
        .mock_auths(&[MockAuth {
            address: &actors.owner,
            invoke: &MockAuthInvoke {
                contract: &vault_id,
                fn_name: "revoke_pair",
                args: (actors.research.clone(), actors.vendor_research.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .revoke_pair(&actors.research, &actors.vendor_research);
    assert!(!client.is_pair_approved(&actors.research, &actors.vendor_research));
    assert!(client.list_approved_pairs().is_empty());
}

// ============================================================================
// MOCK FAILING TOKEN TRANSFER TEST (ATOMIC ROLLBACK VERIFICATION)
// ============================================================================

#[contract]
pub struct MockFlakyToken;

#[contractimpl]
impl MockFlakyToken {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let mut balances: Map<Address, i128> = env
            .storage()
            .instance()
            .get(&symbol_short!("bal"))
            .unwrap_or(Map::new(&env));
        let cur = balances.get(to.clone()).unwrap_or(0);
        balances.set(to, cur + amount);
        env.storage().instance().set(&symbol_short!("bal"), &balances);
    }

    pub fn set_short_transfer(env: Env, enabled: bool) {
        env.storage()
            .instance()
            .set(&symbol_short!("short"), &enabled);
    }

    pub fn set_panic_transfer(env: Env, enabled: bool) {
        env.storage()
            .instance()
            .set(&symbol_short!("panic"), &enabled);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        let balances: Map<Address, i128> = env
            .storage()
            .instance()
            .get(&symbol_short!("bal"))
            .unwrap_or(Map::new(&env));
        balances.get(id).unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let panic_mode: bool = env
            .storage()
            .instance()
            .get(&symbol_short!("panic"))
            .unwrap_or(false);
        if panic_mode {
            panic!("forced token transfer failure");
        }
        let short_mode: bool = env
            .storage()
            .instance()
            .get(&symbol_short!("short"))
            .unwrap_or(false);
        let actual = if short_mode { amount / 2 } else { amount };
        let mut balances: Map<Address, i128> = env
            .storage()
            .instance()
            .get(&symbol_short!("bal"))
            .unwrap_or(Map::new(&env));
        let from_bal = balances.get(from.clone()).unwrap_or(0);
        if from_bal < actual {
            panic!("insufficient balance");
        }
        balances.set(from, from_bal - actual);
        let to_bal = balances.get(to.clone()).unwrap_or(0);
        balances.set(to, to_bal + actual);
        env.storage().instance().set(&symbol_short!("bal"), &balances);
    }
}

#[test]
fn test_failed_token_transfer_reverts_accounting_and_invoice() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);

    let owner = Address::generate(&env);
    let manager = Address::generate(&env);
    let agent = Address::generate(&env);
    let vendor = Address::generate(&env);

    let token_id = env.register(MockFlakyToken, ());
    let flaky = MockFlakyTokenClient::new(&env, &token_id);
    flaky.mint(&owner, &ONE_UNIT);

    let vault_id = env.register(
        MissionVault,
        (owner.clone(), manager.clone(), token_id.clone(), 1_700_086_400u64),
    );
    let client = MissionVaultClient::new(&env, &vault_id);

    client.approve_pair(&agent, &vendor);
    client.fund(&ONE_UNIT);
    client.grant(
        &symbol_short!("g1"),
        &agent,
        &vendor,
        &4_000_000,
        &2_000_000,
        &1_700_010_000,
    );

    flaky.set_short_transfer(&true);
    let inv = invoice(&env, 77);
    let res = client.try_pay(&symbol_short!("g1"), &inv, &vendor, &1_000_000);
    assert_eq!(res, Err(Ok(ContractError::TokenTransferMismatch)));

    assert!(!client.is_invoice_paid(&inv));
    let s = client.status();
    assert_eq!(s.funded, ONE_UNIT);
    assert_eq!(s.spent, 0);
    assert_eq!(s.active_allocated, 4_000_000);
    assert_eq!(s.unlocked, 6_000_000);
    assert_eq!(flaky.balance(&vault_id), ONE_UNIT);
    assert_eq!(flaky.balance(&vendor), 0);
    assert_invariants(&client);

    flaky.set_short_transfer(&false);
    flaky.set_panic_transfer(&true);
    let inv2 = invoice(&env, 78);
    assert!(client
        .try_pay(&symbol_short!("g1"), &inv2, &vendor, &1_000_000)
        .is_err());
    assert!(!client.is_invoice_paid(&inv2));
    assert_eq!(client.status().spent, 0);
    assert_eq!(client.status().active_allocated, 4_000_000);
    assert_eq!(flaky.balance(&vault_id), ONE_UNIT);
    assert_invariants(&client);
}

#[test]
fn test_failed_fund_transfer_reverts_and_subsequent_fund_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);

    let owner = Address::generate(&env);
    let manager = Address::generate(&env);

    let token_id = env.register(MockFlakyToken, ());
    let flaky = MockFlakyTokenClient::new(&env, &token_id);
    flaky.mint(&owner, &(2 * ONE_UNIT));

    let vault_id = env.register(
        MissionVault,
        (owner.clone(), manager.clone(), token_id.clone(), 1_700_086_400u64),
    );
    let client = MissionVaultClient::new(&env, &vault_id);

    let s0 = client.status();
    assert_eq!(s0.status, MissionStatus::Created);
    assert_eq!(s0.funded, 0);
    assert_eq!(s0.unlocked, 0);
    assert_eq!(flaky.balance(&owner), 2 * ONE_UNIT);
    assert_eq!(flaky.balance(&vault_id), 0);

    // 1. Short transfer triggers TokenTransferMismatch (#20) and rolls back state & token balances
    flaky.set_short_transfer(&true);
    let res_short = client.try_fund(&ONE_UNIT);
    assert_eq!(res_short, Err(Ok(ContractError::TokenTransferMismatch)));

    let s_after_short = client.status();
    assert_eq!(s_after_short.status, MissionStatus::Created);
    assert_eq!(s_after_short.funded, 0);
    assert_eq!(s_after_short.unlocked, 0);
    assert_eq!(flaky.balance(&owner), 2 * ONE_UNIT);
    assert_eq!(flaky.balance(&vault_id), 0);
    assert_invariants(&client);

    // 2. Panic transfer reverts cleanly and preserves Created state & balances
    flaky.set_short_transfer(&false);
    flaky.set_panic_transfer(&true);
    let res_panic = client.try_fund(&ONE_UNIT);
    assert_eq!(res_panic, Err(Err(InvokeError::Abort)));

    let s_after_panic = client.status();
    assert_eq!(s_after_panic.status, MissionStatus::Created);
    assert_eq!(s_after_panic.funded, 0);
    assert_eq!(s_after_panic.unlocked, 0);
    assert_eq!(flaky.balance(&owner), 2 * ONE_UNIT);
    assert_eq!(flaky.balance(&vault_id), 0);
    assert_invariants(&client);

    // 3. Subsequent normal fund() succeeds cleanly
    flaky.set_panic_transfer(&false);
    client.fund(&ONE_UNIT);

    let s_ok = client.status();
    assert_eq!(s_ok.status, MissionStatus::Active);
    assert_eq!(s_ok.funded, ONE_UNIT);
    assert_eq!(s_ok.unlocked, ONE_UNIT);
    assert_eq!(flaky.balance(&owner), ONE_UNIT);
    assert_eq!(flaky.balance(&vault_id), ONE_UNIT);
    assert_invariants(&client);
}

#[test]
fn test_failed_close_transfer_reverts_and_subsequent_close_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);

    let owner = Address::generate(&env);
    let manager = Address::generate(&env);
    let agent = Address::generate(&env);
    let vendor = Address::generate(&env);

    let token_id = env.register(MockFlakyToken, ());
    let flaky = MockFlakyTokenClient::new(&env, &token_id);
    flaky.mint(&owner, &ONE_UNIT);

    let vault_id = env.register(
        MissionVault,
        (owner.clone(), manager.clone(), token_id.clone(), 1_700_086_400u64),
    );
    let client = MissionVaultClient::new(&env, &vault_id);

    client.approve_pair(&agent, &vendor);
    client.fund(&ONE_UNIT);
    client.grant(
        &symbol_short!("g1"),
        &agent,
        &vendor,
        &4_000_000,
        &2_000_000,
        &1_700_010_000,
    );
    client.pay(&symbol_short!("g1"), &invoice(&env, 81), &vendor, &1_000_000);

    let pre_close = client.status();
    assert_eq!(pre_close.status, MissionStatus::Active);
    assert_eq!(pre_close.funded, ONE_UNIT);
    assert_eq!(pre_close.spent, 1_000_000);
    assert_eq!(pre_close.unlocked, 6_000_000);
    assert_eq!(pre_close.active_allocated, 3_000_000);
    assert_eq!(pre_close.refunded, 0);
    assert_eq!(flaky.balance(&vault_id), 9_000_000);
    assert_eq!(flaky.balance(&owner), 0);
    assert_eq!(flaky.balance(&vendor), 1_000_000);

    // 1. Short transfer on close() -> TokenTransferMismatch (#20), rolls back Closed -> Active
    flaky.set_short_transfer(&true);
    let res_short = client.try_close();
    assert_eq!(res_short, Err(Ok(ContractError::TokenTransferMismatch)));

    let s_after_short = client.status();
    assert_eq!(s_after_short.status, MissionStatus::Active);
    assert_eq!(s_after_short.refunded, 0);
    assert_eq!(s_after_short.unlocked, 6_000_000);
    assert_eq!(s_after_short.active_allocated, 3_000_000);
    assert_eq!(flaky.balance(&vault_id), 9_000_000);
    assert_eq!(flaky.balance(&owner), 0);
    assert_invariants(&client);

    // 2. Panic transfer on close() -> Abort, rolls back Closed -> Active
    flaky.set_short_transfer(&false);
    flaky.set_panic_transfer(&true);
    let res_panic = client.try_close();
    assert_eq!(res_panic, Err(Err(InvokeError::Abort)));

    let s_after_panic = client.status();
    assert_eq!(s_after_panic.status, MissionStatus::Active);
    assert_eq!(s_after_panic.refunded, 0);
    assert_eq!(s_after_panic.unlocked, 6_000_000);
    assert_eq!(s_after_panic.active_allocated, 3_000_000);
    assert_eq!(flaky.balance(&vault_id), 9_000_000);
    assert_eq!(flaky.balance(&owner), 0);
    assert_invariants(&client);

    // 3. Subsequent normal close() refunds remaining 9_000_000 stroops cleanly
    flaky.set_panic_transfer(&false);
    let refunded = client.close();
    assert_eq!(refunded, 9_000_000);

    let s_closed = client.status();
    assert_eq!(s_closed.status, MissionStatus::Closed);
    assert_eq!(s_closed.refunded, 9_000_000);
    assert_eq!(s_closed.unlocked, 0);
    assert_eq!(s_closed.active_allocated, 0);
    assert_eq!(flaky.balance(&vault_id), 0);
    assert_eq!(flaky.balance(&owner), 9_000_000);
    assert_eq!(flaky.balance(&vendor), 1_000_000);
    assert_invariants(&client);
}

#[test]
fn test_concurrent_grants_enforce_aggregate_cap() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    approve_default_pairs(&client, &actors);
    client.fund(&ONE_UNIT);

    client.grant(
        &symbol_short!("a1"),
        &actors.research,
        &actors.vendor_research,
        &6_000_000,
        &6_000_000,
        &(now + 1000),
    );
    client.grant(
        &symbol_short!("a2"),
        &actors.vision,
        &actors.vendor_vision,
        &4_000_000,
        &4_000_000,
        &(now + 1000),
    );
    assert_eq!(client.status().unlocked, 0);
    assert_eq!(
        client.try_grant(
            &symbol_short!("a3"),
            &actors.research,
            &actors.vendor_research,
            &1,
            &1,
            &(now + 1000)
        ),
        Err(Ok(ContractError::InsufficientUnlocked))
    );
    assert_invariants(&client);
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn test_constructor_rejects_owner_equal_manager() {
    let env = Env::default();
    env.ledger().set_timestamp(1_700_000_000);
    let owner = Address::generate(&env);
    let asset = Address::generate(&env);
    env.register(MissionVault, (owner.clone(), owner, asset, 1_700_086_400u64));
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn test_constructor_rejects_owner_equal_asset() {
    let env = Env::default();
    env.ledger().set_timestamp(1_700_000_000);
    let owner = Address::generate(&env);
    let manager = Address::generate(&env);
    env.register(MissionVault, (owner.clone(), manager, owner, 1_700_086_400u64));
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn test_constructor_rejects_past_expiry() {
    let env = Env::default();
    env.ledger().set_timestamp(1_700_000_000);
    let owner = Address::generate(&env);
    let manager = Address::generate(&env);
    let asset = Address::generate(&env);
    env.register(MissionVault, (owner, manager, asset, 1_700_000_000u64));
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn test_constructor_rejects_manager_equal_asset() {
    let env = Env::default();
    env.ledger().set_timestamp(1_700_000_000);
    let owner = Address::generate(&env);
    let manager = Address::generate(&env);
    env.register(
        MissionVault,
        (owner, manager.clone(), manager, 1_700_086_400u64),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn test_constructor_rejects_owner_equal_vault() {
    let env = Env::default();
    env.ledger().set_timestamp(1_700_000_000);
    let vault_id = Address::generate(&env);
    let manager = Address::generate(&env);
    let asset = Address::generate(&env);
    env.register_at(
        &vault_id,
        MissionVault,
        (vault_id.clone(), manager, asset, 1_700_086_400u64),
    );
}

#[test]
fn test_constructor_all_invalid_branches_return_invalid_constructor() {
    let env = Env::default();
    env.ledger().set_timestamp(1_700_000_000);
    let owner = Address::generate(&env);
    let manager = Address::generate(&env);
    let asset = Address::generate(&env);
    let future = 1_700_086_400u64;

    // Register a valid instance first so host storage context exists for direct __constructor checks
    let vault_id = env.register(
        MissionVault,
        (owner.clone(), manager.clone(), asset.clone(), future),
    );

    env.as_contract(&vault_id, || {
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                owner.clone(),
                owner.clone(),
                asset.clone(),
                future
            ),
            Err(ContractError::InvalidConstructor)
        );
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                vault_id.clone(),
                manager.clone(),
                asset.clone(),
                future
            ),
            Err(ContractError::InvalidConstructor)
        );
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                owner.clone(),
                vault_id.clone(),
                asset.clone(),
                future
            ),
            Err(ContractError::InvalidConstructor)
        );
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                owner.clone(),
                manager.clone(),
                vault_id.clone(),
                future
            ),
            Err(ContractError::InvalidConstructor)
        );
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                owner.clone(),
                manager.clone(),
                owner.clone(),
                future
            ),
            Err(ContractError::InvalidConstructor)
        );
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                owner.clone(),
                manager.clone(),
                manager.clone(),
                future
            ),
            Err(ContractError::InvalidConstructor)
        );
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                owner.clone(),
                manager.clone(),
                asset.clone(),
                1_700_000_000u64
            ),
            Err(ContractError::InvalidConstructor)
        );
        assert_eq!(
            MissionVault::__constructor(
                env.clone(),
                owner.clone(),
                manager.clone(),
                asset.clone(),
                1_699_999_999u64
            ),
            Err(ContractError::InvalidConstructor)
        );
    });
}

#[test]
fn test_max_grants_limit_enforced_at_32() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    client.fund(&(5 * ONE_UNIT));
    client.approve_pair(&actors.research, &actors.vendor_research);

    for i in 0..32u32 {
        let agent = Address::generate(&env);
        let vendor = Address::generate(&env);
        client.approve_pair(&agent, &vendor);
        let gid = match i {
            0 => symbol_short!("g00"),
            1 => symbol_short!("g01"),
            2 => symbol_short!("g02"),
            3 => symbol_short!("g03"),
            4 => symbol_short!("g04"),
            5 => symbol_short!("g05"),
            6 => symbol_short!("g06"),
            7 => symbol_short!("g07"),
            8 => symbol_short!("g08"),
            9 => symbol_short!("g09"),
            10 => symbol_short!("g10"),
            11 => symbol_short!("g11"),
            12 => symbol_short!("g12"),
            13 => symbol_short!("g13"),
            14 => symbol_short!("g14"),
            15 => symbol_short!("g15"),
            16 => symbol_short!("g16"),
            17 => symbol_short!("g17"),
            18 => symbol_short!("g18"),
            19 => symbol_short!("g19"),
            20 => symbol_short!("g20"),
            21 => symbol_short!("g21"),
            22 => symbol_short!("g22"),
            23 => symbol_short!("g23"),
            24 => symbol_short!("g24"),
            25 => symbol_short!("g25"),
            26 => symbol_short!("g26"),
            27 => symbol_short!("g27"),
            28 => symbol_short!("g28"),
            29 => symbol_short!("g29"),
            30 => symbol_short!("g30"),
            _ => symbol_short!("g31"),
        };
        client.grant(&gid, &agent, &vendor, &1_000_000, &500_000, &(now + 1000));
    }

    assert_eq!(client.status().grant_count, 32);
    assert_eq!(
        client.try_grant(
            &symbol_short!("g32"),
            &actors.research,
            &actors.vendor_research,
            &1_000_000,
            &500_000,
            &(now + 1000),
        ),
        Err(Ok(ContractError::MaxGrantsReached))
    );
    assert_invariants(&client);
}

#[test]
fn test_max_approved_pairs_limit_enforced_at_64() {
    let (env, _actors, _vault_id, client, _token) = setup_env_with_all_auths();

    let mut first_pair: Option<(Address, Address)> = None;
    for _ in 0..64u32 {
        let agent = Address::generate(&env);
        let vendor = Address::generate(&env);
        client.approve_pair(&agent, &vendor);
        assert!(client.is_pair_approved(&agent, &vendor));
        if first_pair.is_none() {
            first_pair = Some((agent, vendor));
        }
    }

    assert_eq!(client.list_approved_pairs().len(), 64);

    // 65th pair must be rejected with MaxApprovedPairsReached (#23)
    let extra_agent = Address::generate(&env);
    let extra_vendor = Address::generate(&env);
    assert_eq!(ContractError::MaxApprovedPairsReached as u32, 23);
    assert_eq!(
        client.try_approve_pair(&extra_agent, &extra_vendor),
        Err(Ok(ContractError::MaxApprovedPairsReached))
    );
    assert_eq!(client.list_approved_pairs().len(), 64);
    assert!(!client.is_pair_approved(&extra_agent, &extra_vendor));

    // Revoking an existing pair frees a slot (unlike cumulative MAX_GRANTS = 32)
    let (a0, v0) = first_pair.unwrap();
    client.revoke_pair(&a0, &v0);
    assert_eq!(client.list_approved_pairs().len(), 63);
    client.approve_pair(&extra_agent, &extra_vendor);
    assert_eq!(client.list_approved_pairs().len(), 64);
    assert!(client.is_pair_approved(&extra_agent, &extra_vendor));

    let extra_agent_2 = Address::generate(&env);
    let extra_vendor_2 = Address::generate(&env);
    assert_eq!(
        client.try_approve_pair(&extra_agent_2, &extra_vendor_2),
        Err(Ok(ContractError::MaxApprovedPairsReached))
    );
    assert_invariants(&client);
}

#[test]
fn test_ttl_extension_across_lifecycle_and_threshold_boundary() {
    let (env, actors, _vault_id, client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    let seq0: u32 = 100;
    env.ledger().set_sequence_number(seq0);

    // Re-register at known ledger sequence 100 so constructor instance TTL starts from seq0
    let vault_id = env.register(
        MissionVault,
        (
            actors.owner.clone(),
            actors.manager.clone(),
            client.status().asset,
            now + 86_400,
        ),
    );
    let client = MissionVaultClient::new(&env, &vault_id);

    assert!(env.storage().max_ttl() >= TARGET_TTL_LEDGERS);
    assert_eq!(env.deployer().get_contract_instance_ttl(&vault_id), 518_400);
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().instance().get_ttl(), 518_400);
    });

    // Advance 10_000 ledgers (instance TTL = 508_400 > threshold 120_960)
    env.ledger().set_sequence_number(seq0 + 10_000);
    client.approve_pair(&actors.research, &actors.vendor_research);
    let pair_key = DataKey::ApprovedPair(actors.research.clone(), actors.vendor_research.clone());
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 518_400);
        // Instance TTL remains above 120_960 threshold so it is not needlessly bumped
        assert_eq!(env.storage().instance().get_ttl(), 508_400);
    });

    // Advance to seq0 + 400_000 (instance TTL = 118_400 <= 120_960; pair TTL = 128_400 > 120_960)
    env.ledger().set_sequence_number(seq0 + 400_000);
    client.fund(&ONE_UNIT);
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().instance().get_ttl(), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 128_400);
    });

    // Advance to seq0 + 410_000 (pair TTL = 118_400 <= 120_960; instance TTL = 508_400 > 120_960)
    env.ledger().set_sequence_number(seq0 + 410_000);
    let gid = symbol_short!("g_ttl");
    client.grant(
        &gid,
        &actors.research,
        &actors.vendor_research,
        &4_000_000,
        &2_000_000,
        &(now + 3_600),
    );
    let grant_key = DataKey::Grant(gid.clone());
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&grant_key), 518_400);
        assert_eq!(env.storage().instance().get_ttl(), 508_400);
    });

    // Advance to seq0 + 810_000 (pair = 118_400, grant = 118_400, instance = 108_400 <= 120_960)
    env.ledger().set_sequence_number(seq0 + 810_000);
    let inv = invoice(&env, 55);
    client.pay(&gid, &inv, &actors.vendor_research, &1_000_000);
    let invoice_key = DataKey::Invoice(inv);
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&grant_key), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&invoice_key), 518_400);
        assert_eq!(env.storage().instance().get_ttl(), 518_400);
    });

    // Advance to seq0 + 1_210_000 (instance = 118_400 <= 120_960) -> close() bumps instance to 518_400
    // while historical persistent entries (pair/grant/invoice) are not extended by close().
    env.ledger().set_sequence_number(seq0 + 1_210_000);
    let refunded = client.close();
    assert_eq!(refunded, 9_000_000);
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().instance().get_ttl(), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 118_400);
        assert_eq!(env.storage().persistent().get_ttl(&grant_key), 118_400);
        assert_eq!(env.storage().persistent().get_ttl(&invoice_key), 118_400);
    });
    assert_invariants(&client);
}

#[test]
fn test_ttl_archival_expiry_and_protocol23_auto_restoration() {
    let (env, actors, _vault_id, base_client, _token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    let seq0: u32 = 100;
    env.ledger().set_sequence_number(seq0);

    let vault_id = env.register(
        MissionVault,
        (
            actors.owner.clone(),
            actors.manager.clone(),
            base_client.status().asset,
            now + 86_400,
        ),
    );
    let client = MissionVaultClient::new(&env, &vault_id);
    let gid = symbol_short!("g_arch");
    let inv1 = invoice(&env, 61);
    let inv2 = invoice(&env, 62);

    client.approve_pair(&actors.research, &actors.vendor_research);
    client.fund(&ONE_UNIT);
    client.grant(
        &gid,
        &actors.research,
        &actors.vendor_research,
        &4_000_000,
        &2_000_000,
        &(now + 3_600),
    );
    client.pay(&gid, &inv1, &actors.vendor_research, &1_000_000);

    let pair_key = DataKey::ApprovedPair(actors.research.clone(), actors.vendor_research.clone());
    let grant_key = DataKey::Grant(gid.clone());
    let inv1_key = DataKey::Invoice(inv1.clone());
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().instance().get_ttl(), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&grant_key), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&inv1_key), 518_400);
    });

    // Exact last live ledger: seq0 + 518_400 -> MissionVault entries have TTL == 0 (not archived yet).
    // First refresh external SAC token entries via token_client.balance so we isolate MissionVault's
    // own archival boundary cleanly from SAC's shorter default min_persistent_entry_ttl (4096).
    env.ledger().set_sequence_number(seq0 + TARGET_TTL_LEDGERS);
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().instance().get_ttl(), 0);
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 0);
        assert_eq!(env.storage().persistent().get_ttl(&grant_key), 0);
        assert_eq!(env.storage().persistent().get_ttl(&inv1_key), 0);
    });
    let _ = client.status(); // warms/restores SAC entries if needed while MissionVault entries are live
    let live_boundary_status = client.status();
    assert_eq!(live_boundary_status.status, MissionStatus::Active);
    let boundary_resources = env.cost_estimate().resources();
    assert_eq!(boundary_resources.persistent_entry_rent_bumps, 0);

    // 1 ledger past 518_400 TTL (seq0 + 518_401): MissionVault entries expire / enter archival state.
    // Under Soroban Protocol 23+ (SDK 30.1.0), test env emulates automatic restoration when accessed:
    // read-only status() triggers rent bumps and restores instance TTL to min_persistent_entry_ttl - 1.
    env.ledger()
        .set_sequence_number(seq0 + TARGET_TTL_LEDGERS + 1);
    let min_ttl = env.ledger().get().min_persistent_entry_ttl;
    let restored_status = client.status();
    assert_eq!(restored_status.status, MissionStatus::Active);
    assert_eq!(restored_status.unlocked, 6_000_000);
    let restore_resources = env.cost_estimate().resources();
    assert_eq!(restore_resources.write_entries, 1);
    assert_eq!(restore_resources.persistent_entry_rent_bumps, 1);
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().instance().get_ttl(), min_ttl - 1);
    });

    // Mutating pay() auto-restores archived Grant & ApprovedPair keys and re-extends all to 518_400
    client.pay(&gid, &inv2, &actors.vendor_research, &500_000);
    let inv2_key = DataKey::Invoice(inv2);
    env.as_contract(&vault_id, || {
        assert_eq!(env.storage().instance().get_ttl(), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&pair_key), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&grant_key), 518_400);
        assert_eq!(env.storage().persistent().get_ttl(&inv2_key), 518_400);
    });

    // Archived historical invoice (inv1) still blocks replay under Protocol 23+ auto-restoration
    assert!(client.is_invoice_paid(&inv1));
    assert_eq!(
        client.try_pay(&gid, &inv1, &actors.vendor_research, &500_000),
        Err(Ok(ContractError::InvoiceAlreadyPaid))
    );
    assert_invariants(&client);
}

#[test]
fn test_archived_invoice_blocks_replay_on_first_access_pay() {
    let (env, actors, _vault_id, base_client, token) = setup_env_with_all_auths();
    let now = env.ledger().timestamp();
    let seq0: u32 = 250;
    env.ledger().set_sequence_number(seq0);

    let vault_id = env.register(
        MissionVault,
        (
            actors.owner.clone(),
            actors.manager.clone(),
            base_client.status().asset,
            now + 86_400,
        ),
    );
    let client = MissionVaultClient::new(&env, &vault_id);
    let gid = symbol_short!("g_first");
    let inv1 = invoice(&env, 71);

    client.approve_pair(&actors.research, &actors.vendor_research);
    client.fund(&ONE_UNIT);
    client.grant(
        &gid,
        &actors.research,
        &actors.vendor_research,
        &4_000_000,
        &2_000_000,
        &(now + 3_600),
    );
    client.pay(&gid, &inv1, &actors.vendor_research, &1_000_000);

    let pre_vendor_bal = token.balance(&actors.vendor_research);
    let pre_vault_bal = token.balance(&vault_id);
    assert_eq!(pre_vault_bal, 9_000_000);

    // Jump straight past 518_400 TTL without any prior warmup call (`status()` / `is_invoice_paid()`).
    // First-access `try_pay` on archived persistent storage must still reject inv1 replay and keep balances intact.
    env.ledger()
        .set_sequence_number(seq0 + TARGET_TTL_LEDGERS + 1);
    assert_eq!(
        client.try_pay(&gid, &inv1, &actors.vendor_research, &500_000),
        Err(Ok(ContractError::InvoiceAlreadyPaid))
    );

    assert_eq!(token.balance(&vault_id), pre_vault_bal);
    assert_eq!(token.balance(&actors.vendor_research), pre_vendor_bal);
    let st = client.status();
    assert_eq!(st.spent, 1_000_000);
    assert_eq!(st.active_allocated, 3_000_000);
    assert_eq!(st.unlocked, 6_000_000);
    assert_eq!(st.refunded, 0);
    assert_invariants(&client);
}
