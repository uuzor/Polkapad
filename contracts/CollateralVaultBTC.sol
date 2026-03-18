// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title  CollateralVaultBTC — PolkaPad Perp BTC-Side Collateral Vault
/// @notice Holds WBTC collateral deposited by traders for BTC-side perpetual positions.
///         Only authorized PerpMarket clones (MARKET_ROLE) may debit/credit balances.
///         Treasury receives a configurable fee on every funding settlement.
/// @dev    Uses SafeERC20, ReentrancyGuard, and AccessControl (OpenZeppelin 5.x).
contract CollateralVaultBTC is ReentrancyGuard, AccessControl {
    using SafeERC20 for IERC20;

    // ────────────────────────────────────────────────────────────────
    //  Roles
    // ────────────────────────────────────────────────────────────────

    /// @notice Role granted to PerpMarket clones that are allowed to move collateral.
    bytes32 public constant MARKET_ROLE = keccak256("MARKET_ROLE");

    // ────────────────────────────────────────────────────────────────
    //  State
    // ────────────────────────────────────────────────────────────────

    /// @notice WBTC token accepted as collateral (18-decimal wrapper on BSC).
    IERC20 public immutable wbtc;

    /// @notice Treasury address that collects platform fees.
    address public treasury;

    /// @notice Fee charged on every funding settlement, in basis points (1 bp = 0.01 %).
    uint256 public fundingFeeBps;

    /// @notice Per-user collateral balance in WBTC (base units).
    mapping(address => uint256) public collateral;

    /// @notice Total collateral deposited across all users (bookkeeping).
    uint256 public totalDeposited;

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event Deposited(address indexed trader, uint256 amount);
    event Withdrawn(address indexed trader, uint256 amount);
    event CollateralDebited(address indexed market, address indexed trader, uint256 amount);
    event CollateralCredited(address indexed market, address indexed trader, uint256 amount);
    event FundingSettled(
        address indexed market,
        address indexed payer,
        address indexed receiver,
        uint256 grossAmount,
        uint256 fee
    );
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event FundingFeeBpsUpdated(uint256 oldBps, uint256 newBps);

    // ────────────────────────────────────────────────────────────────
    //  Constructor
    // ────────────────────────────────────────────────────────────────

    /// @param wbtc_         Address of the WBTC ERC-20 token.
    /// @param treasury_     Address that receives platform funding fees.
    /// @param fundingFeeBps_ Funding-settlement fee in basis points (e.g. 50 = 0.5 %).
    /// @param admin_        Initial DEFAULT_ADMIN_ROLE holder (deployer / multisig).
    constructor(
        address wbtc_,
        address treasury_,
        uint256 fundingFeeBps_,
        address admin_
    ) {
        require(wbtc_ != address(0), "VaultBTC: zero wbtc");
        require(treasury_ != address(0), "VaultBTC: zero treasury");
        require(fundingFeeBps_ <= 1_000, "VaultBTC: fee > 10%");

        wbtc = IERC20(wbtc_);
        treasury = treasury_;
        fundingFeeBps = fundingFeeBps_;

        _grantRole(DEFAULT_ADMIN_ROLE, admin_);
    }

    // ────────────────────────────────────────────────────────────────
    //  Trader-facing: deposit / withdraw
    // ────────────────────────────────────────────────────────────────

    /// @notice Deposit `amount` WBTC as collateral.
    ///         Caller must have approved this contract for at least `amount`.
    function deposit(uint256 amount) external nonReentrant {
        require(amount > 0, "VaultBTC: amount=0");
        wbtc.safeTransferFrom(msg.sender, address(this), amount);
        collateral[msg.sender] += amount;
        totalDeposited += amount;
        emit Deposited(msg.sender, amount);
    }

    /// @notice Withdraw `amount` WBTC that is not locked in an open position.
    /// @dev    Authorized markets must update the user's `collateral` balance
    ///         (via debitCollateral) when a position is opened, so `collateral[user]`
    ///         already reflects free (unlocked) collateral by the time this is called.
    function withdraw(uint256 amount) external nonReentrant {
        require(amount > 0, "VaultBTC: amount=0");
        require(collateral[msg.sender] >= amount, "VaultBTC: insufficient free collateral");
        collateral[msg.sender] -= amount;
        totalDeposited -= amount;
        wbtc.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ────────────────────────────────────────────────────────────────
    //  Market-only: debit / credit / funding settlement
    // ────────────────────────────────────────────────────────────────

    /// @notice Lock `amount` WBTC from `trader`'s free balance when a position is opened.
    ///         Called by the authorized PerpMarket clone.
    function debitCollateral(address trader, uint256 amount)
        external
        onlyRole(MARKET_ROLE)
    {
        require(collateral[trader] >= amount, "VaultBTC: insufficient collateral");
        collateral[trader] -= amount;
        emit CollateralDebited(msg.sender, trader, amount);
    }

    /// @notice Return `amount` WBTC to `trader`'s free balance when a position is closed.
    ///         Called by the authorized PerpMarket clone.
    function creditCollateral(address trader, uint256 amount)
        external
        onlyRole(MARKET_ROLE)
    {
        collateral[trader] += amount;
        emit CollateralCredited(msg.sender, trader, amount);
    }

    /// @notice Settle a funding payment from `payer` to `receiver`.
    ///         A `fundingFeeBps` cut goes to treasury; the net amount goes to receiver.
    ///         Called periodically by the authorized PerpMarket clone.
    /// @param payer     Trader who owes funding (e.g. longs when OI imbalanced long).
    /// @param receiver  Trader who receives funding.
    /// @param grossAmount Gross WBTC payment (base units).
    function settleFunding(
        address payer,
        address receiver,
        uint256 grossAmount
    ) external onlyRole(MARKET_ROLE) nonReentrant {
        require(grossAmount > 0, "VaultBTC: grossAmount=0");
        require(collateral[payer] >= grossAmount, "VaultBTC: payer insufficient collateral");

        uint256 fee = (grossAmount * fundingFeeBps) / 10_000;
        uint256 net = grossAmount - fee;

        // Debit payer
        collateral[payer] -= grossAmount;

        // Credit receiver (net)
        collateral[receiver] += net;

        // Send fee to treasury
        if (fee > 0) {
            wbtc.safeTransfer(treasury, fee);
            totalDeposited -= fee;
        }

        emit FundingSettled(msg.sender, payer, receiver, grossAmount, fee);
    }

    /// @notice Transfer WBTC directly out of the vault (e.g. for realized PnL payouts).
    ///         Only callable by authorized markets; they track accounting separately.
    function transferOut(address to, uint256 amount)
        external
        onlyRole(MARKET_ROLE)
        nonReentrant
    {
        require(to != address(0), "VaultBTC: zero to");
        require(amount > 0, "VaultBTC: amount=0");
        // totalDeposited reduced by caller logic; we do not modify it here
        // to keep accounting consistent with credit/debit flows.
        wbtc.safeTransfer(to, amount);
    }

    // ────────────────────────────────────────────────────────────────
    //  Admin: configuration
    // ────────────────────────────────────────────────────────────────

    /// @notice Update the treasury address.
    function setTreasury(address newTreasury) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newTreasury != address(0), "VaultBTC: zero treasury");
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    /// @notice Update the funding-settlement fee (max 10 %).
    function setFundingFeeBps(uint256 newBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newBps <= 1_000, "VaultBTC: fee > 10%");
        emit FundingFeeBpsUpdated(fundingFeeBps, newBps);
        fundingFeeBps = newBps;
    }

    /// @notice Grant MARKET_ROLE to a newly deployed PerpMarket clone.
    function addMarket(address market) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(market != address(0), "VaultBTC: zero market");
        _grantRole(MARKET_ROLE, market);
    }

    /// @notice Revoke MARKET_ROLE from a deprecated PerpMarket clone.
    function removeMarket(address market) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _revokeRole(MARKET_ROLE, market);
    }

    // ────────────────────────────────────────────────────────────────
    //  View helpers
    // ────────────────────────────────────────────────────────────────

    /// @notice Returns the free (unlocked) WBTC collateral for a trader.
    function freeCollateral(address trader) external view returns (uint256) {
        return collateral[trader];
    }
}
