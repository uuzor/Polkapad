// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title  CollateralVaultETH — PolkaPad Perp ETH-Side Collateral Vault
/// @notice Holds WETH collateral deposited by traders for ETH-side perpetual positions.
///         Only authorized PerpMarket clones (MARKET_ROLE) may debit/credit balances.
///         Treasury receives a configurable fee on every funding settlement.
/// @dev    Mirror of CollateralVaultBTC but parameterised for WETH.
///         Uses SafeERC20, ReentrancyGuard, and AccessControl (OpenZeppelin 5.x).
contract CollateralVaultETH is ReentrancyGuard, AccessControl {
    using SafeERC20 for IERC20;

    // ────────────────────────────────────────────────────────────────
    //  Roles
    // ────────────────────────────────────────────────────────────────

    /// @notice Role granted to PerpMarket clones that are allowed to move collateral.
    bytes32 public constant MARKET_ROLE = keccak256("MARKET_ROLE");

    // ────────────────────────────────────────────────────────────────
    //  State
    // ────────────────────────────────────────────────────────────────

    /// @notice WETH token accepted as collateral.
    IERC20 public immutable weth;

    /// @notice Treasury address that collects platform fees.
    address public treasury;

    /// @notice Fee charged on every funding settlement, in basis points (1 bp = 0.01 %).
    uint256 public fundingFeeBps;

    /// @notice Per-user collateral balance in WETH (base units).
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

    /// @param weth_         Address of the WETH ERC-20 token.
    /// @param treasury_     Address that receives platform funding fees.
    /// @param fundingFeeBps_ Funding-settlement fee in basis points (e.g. 50 = 0.5 %).
    /// @param admin_        Initial DEFAULT_ADMIN_ROLE holder (deployer / multisig).
    constructor(
        address weth_,
        address treasury_,
        uint256 fundingFeeBps_,
        address admin_
    ) {
        require(weth_ != address(0), "VaultETH: zero weth");
        require(treasury_ != address(0), "VaultETH: zero treasury");
        require(fundingFeeBps_ <= 1_000, "VaultETH: fee > 10%");

        weth = IERC20(weth_);
        treasury = treasury_;
        fundingFeeBps = fundingFeeBps_;

        _grantRole(DEFAULT_ADMIN_ROLE, admin_);
    }

    // ────────────────────────────────────────────────────────────────
    //  Trader-facing: deposit / withdraw
    // ────────────────────────────────────────────────────────────────

    /// @notice Deposit `amount` WETH as collateral.
    ///         Caller must have approved this contract for at least `amount`.
    function deposit(uint256 amount) external nonReentrant {
        require(amount > 0, "VaultETH: amount=0");
        weth.safeTransferFrom(msg.sender, address(this), amount);
        collateral[msg.sender] += amount;
        totalDeposited += amount;
        emit Deposited(msg.sender, amount);
    }

    /// @notice Withdraw `amount` WETH that is not locked in an open position.
    function withdraw(uint256 amount) external nonReentrant {
        require(amount > 0, "VaultETH: amount=0");
        require(collateral[msg.sender] >= amount, "VaultETH: insufficient free collateral");
        collateral[msg.sender] -= amount;
        totalDeposited -= amount;
        weth.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ────────────────────────────────────────────────────────────────
    //  Market-only: debit / credit / funding settlement
    // ────────────────────────────────────────────────────────────────

    /// @notice Lock `amount` WETH from `trader`'s free balance when a position is opened.
    function debitCollateral(address trader, uint256 amount)
        external
        onlyRole(MARKET_ROLE)
    {
        require(collateral[trader] >= amount, "VaultETH: insufficient collateral");
        collateral[trader] -= amount;
        emit CollateralDebited(msg.sender, trader, amount);
    }

    /// @notice Return `amount` WETH to `trader`'s free balance when a position is closed.
    function creditCollateral(address trader, uint256 amount)
        external
        onlyRole(MARKET_ROLE)
    {
        collateral[trader] += amount;
        emit CollateralCredited(msg.sender, trader, amount);
    }

    /// @notice Settle a funding payment from `payer` to `receiver`.
    ///         A `fundingFeeBps` cut goes to treasury; the net amount goes to receiver.
    /// @param payer     Trader who owes funding.
    /// @param receiver  Trader who receives funding.
    /// @param grossAmount Gross WETH payment (base units).
    function settleFunding(
        address payer,
        address receiver,
        uint256 grossAmount
    ) external onlyRole(MARKET_ROLE) nonReentrant {
        require(grossAmount > 0, "VaultETH: grossAmount=0");
        require(collateral[payer] >= grossAmount, "VaultETH: payer insufficient collateral");

        uint256 fee = (grossAmount * fundingFeeBps) / 10_000;
        uint256 net = grossAmount - fee;

        collateral[payer] -= grossAmount;
        collateral[receiver] += net;

        if (fee > 0) {
            weth.safeTransfer(treasury, fee);
            totalDeposited -= fee;
        }

        emit FundingSettled(msg.sender, payer, receiver, grossAmount, fee);
    }

    /// @notice Transfer WETH directly out of the vault (e.g. for realized PnL payouts).
    function transferOut(address to, uint256 amount)
        external
        onlyRole(MARKET_ROLE)
        nonReentrant
    {
        require(to != address(0), "VaultETH: zero to");
        require(amount > 0, "VaultETH: amount=0");
        weth.safeTransfer(to, amount);
    }

    // ────────────────────────────────────────────────────────────────
    //  Admin: configuration
    // ────────────────────────────────────────────────────────────────

    /// @notice Update the treasury address.
    function setTreasury(address newTreasury) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newTreasury != address(0), "VaultETH: zero treasury");
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    /// @notice Update the funding-settlement fee (max 10 %).
    function setFundingFeeBps(uint256 newBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newBps <= 1_000, "VaultETH: fee > 10%");
        emit FundingFeeBpsUpdated(fundingFeeBps, newBps);
        fundingFeeBps = newBps;
    }

    /// @notice Grant MARKET_ROLE to a newly deployed PerpMarket clone.
    function addMarket(address market) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(market != address(0), "VaultETH: zero market");
        _grantRole(MARKET_ROLE, market);
    }

    /// @notice Revoke MARKET_ROLE from a deprecated PerpMarket clone.
    function removeMarket(address market) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _revokeRole(MARKET_ROLE, market);
    }

    // ────────────────────────────────────────────────────────────────
    //  View helpers
    // ────────────────────────────────────────────────────────────────

    /// @notice Returns the free (unlocked) WETH collateral for a trader.
    function freeCollateral(address trader) external view returns (uint256) {
        return collateral[trader];
    }
}
