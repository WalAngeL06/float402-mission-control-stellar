use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ContractError {
    NotInitialized = 1,
    InvalidConstructor = 2,
    MissionClosed = 3,
    MissionNotActive = 4,
    MissionExpired = 5,
    InvalidAmount = 6,
    InsufficientUnlocked = 7,
    GrantAlreadyExists = 8,
    GrantNotFound = 9,
    GrantRevoked = 10,
    GrantExpired = 11,
    InvalidGrantParams = 12,
    InvalidVendor = 13,
    ExceedsMaxPerPayment = 14,
    ExceedsGrantRemaining = 15,
    InvoiceAlreadyPaid = 16,
    ArithmeticOverflow = 17,
    AlreadyRevoked = 18,
    MaxGrantsReached = 19,
    TokenTransferMismatch = 20,
    PairNotApproved = 21,
    PairAlreadyApproved = 22,
    MaxApprovedPairsReached = 23,
}
