// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @dev Minimal interface to initialise each PerpMarket clone.
interface IPerpMarket {
    function initialize(
        address memeToken,
        address vault,
        address priceFeed,
        address factory,
        bool    isBTCSide
    ) external;
}

/// @dev Minimal interface to grant MARKET_ROLE on the vault after clone deploy.
interface ICollateralVaultAdmin {
    function addMarket(address market) external;
}

/// @title  PerpMarketFactory — PolkaPad Perp Market Factory
/// @notice Deploys cheap EIP-1167 minimal-proxy clones of the PerpMarket template.
///         Each meme token launched via `createMemeWithPerp` gets exactly one market
///         on either the BTC-side (WBTC collateral) or ETH-side (WETH collateral).
///
///         Architecture:
///           ┌─ PerpMarketFactory ──────────────────────────────────────┐
///           │  implementation  →  PerpMarket.sol (template, no state)  │
///           │  vaultBTC        →  CollateralVaultBTC.sol               │
///           │  vaultETH        →  CollateralVaultETH.sol               │
///           │  priceFeedBTC    →  Chainlink BTC/USD aggregator         │
///           │  priceFeedETH    →  Chainlink ETH/USD aggregator         │
///           └──────────────────────────────────────────────────────────┘
///
/// @dev    Owner must have DEFAULT_ADMIN_ROLE on both vaults so that `addMarket`
///         can be called to grant MARKET_ROLE to each new clone.
contract PerpMarketFactory is Ownable {
    using Clones for address;

    // ────────────────────────────────────────────────────────────────
    //  Immutables & config
    // ────────────────────────────────────────────────────────────────

    /// @notice The PerpMarket implementation contract used as the clone template.
    address public immutable implementation;

    /// @notice WBTC-collateral vault (BTC side).
    address public vaultBTC;

    /// @notice WETH-collateral vault (ETH side).
    address public vaultETH;

    /// @notice Chainlink BTC/USD price aggregator.
    address public priceFeedBTC;

    /// @notice Chainlink ETH/USD price aggregator.
    address public priceFeedETH;

    // ────────────────────────────────────────────────────────────────
    //  Market registry
    // ────────────────────────────────────────────────────────────────

    struct MarketInfo {
        address marketAddress; // clone address
        bool    isBTCSide;     // true = BTC collateral, false = ETH collateral
        bool    exists;
    }

    /// @notice token address → MarketInfo
    mapping(address => MarketInfo) public markets;

    /// @notice All token addresses that have a deployed market (iterable).
    address[] public allMarkets;

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event MarketCreated(
        address indexed memeToken,
        address indexed marketAddress,
        bool    isBTCSide
    );

    event VaultsUpdated(address vaultBTC, address vaultETH);
    event PriceFeedsUpdated(address priceFeedBTC, address priceFeedETH);

    // ────────────────────────────────────────────────────────────────
    //  Constructor
    // ────────────────────────────────────────────────────────────────

    /// @param implementation_  Deployed PerpMarket template contract address.
    /// @param vaultBTC_        CollateralVaultBTC address.
    /// @param vaultETH_        CollateralVaultETH address.
    /// @param priceFeedBTC_    Chainlink BTC/USD aggregator.
    /// @param priceFeedETH_    Chainlink ETH/USD aggregator.
    /// @param owner_           Admin / deployer address.
    constructor(
        address implementation_,
        address vaultBTC_,
        address vaultETH_,
        address priceFeedBTC_,
        address priceFeedETH_,
        address owner_
    ) Ownable(owner_) {
        require(implementation_ != address(0), "Factory: zero impl");
        require(vaultBTC_       != address(0), "Factory: zero vaultBTC");
        require(vaultETH_       != address(0), "Factory: zero vaultETH");
        require(priceFeedBTC_   != address(0), "Factory: zero feedBTC");
        require(priceFeedETH_   != address(0), "Factory: zero feedETH");

        implementation = implementation_;
        vaultBTC       = vaultBTC_;
        vaultETH       = vaultETH_;
        priceFeedBTC   = priceFeedBTC_;
        priceFeedETH   = priceFeedETH_;
    }

    // ────────────────────────────────────────────────────────────────
    //  Core: create a market for a meme token
    // ────────────────────────────────────────────────────────────────

    /// @notice Deploy a new PerpMarket clone for `memeToken`.
    ///         Called by TokenFactory (or directly by owner for existing tokens).
    /// @param memeToken  The ERC-20 meme token address.
    /// @param isBTCSide  true → use WBTC vault, false → use WETH vault.
    /// @return market    Address of the newly deployed clone.
    function createMarket(address memeToken, bool isBTCSide)
        external
        onlyOwner
        returns (address market)
    {
        require(memeToken != address(0),         "Factory: zero memeToken");
        require(!markets[memeToken].exists,      "Factory: market exists");

        // 1. Deploy clone
        market = implementation.clone();

        // 2. Choose vault and price feed based on side
        address vault     = isBTCSide ? vaultBTC : vaultETH;
        address priceFeed = isBTCSide ? priceFeedBTC : priceFeedETH;

        // 3. Initialise clone (sets all immutable-like storage)
        IPerpMarket(market).initialize(memeToken, vault, priceFeed, address(this), isBTCSide);

        // 4. Grant MARKET_ROLE on the vault so the clone can debit/credit collateral
        ICollateralVaultAdmin(vault).addMarket(market);

        // 5. Register
        markets[memeToken] = MarketInfo({
            marketAddress: market,
            isBTCSide:     isBTCSide,
            exists:        true
        });
        allMarkets.push(memeToken);

        emit MarketCreated(memeToken, market, isBTCSide);
    }

    // ────────────────────────────────────────────────────────────────
    //  Admin: update config
    // ────────────────────────────────────────────────────────────────

    /// @notice Update vault addresses (emergency / upgrade path).
    function setVaults(address vaultBTC_, address vaultETH_) external onlyOwner {
        require(vaultBTC_ != address(0) && vaultETH_ != address(0), "Factory: zero vault");
        vaultBTC = vaultBTC_;
        vaultETH = vaultETH_;
        emit VaultsUpdated(vaultBTC_, vaultETH_);
    }

    /// @notice Update Chainlink price feed addresses.
    function setPriceFeeds(address feedBTC_, address feedETH_) external onlyOwner {
        require(feedBTC_ != address(0) && feedETH_ != address(0), "Factory: zero feed");
        priceFeedBTC = feedBTC_;
        priceFeedETH = feedETH_;
        emit PriceFeedsUpdated(feedBTC_, feedETH_);
    }

    // ────────────────────────────────────────────────────────────────
    //  View helpers
    // ────────────────────────────────────────────────────────────────

    /// @notice Returns the market address for a given meme token (address(0) if none).
    function getMarket(address memeToken) external view returns (address) {
        return markets[memeToken].marketAddress;
    }

    /// @notice Returns the full MarketInfo for a given meme token.
    function getMarketInfo(address memeToken)
        external
        view
        returns (MarketInfo memory)
    {
        return markets[memeToken];
    }

    /// @notice Returns all meme token addresses that have an active market.
    function getAllMarkets() external view returns (address[] memory) {
        return allMarkets;
    }

    /// @notice Returns only BTC-side or only ETH-side market token addresses.
    function getMarketsBySide(bool isBTCSide_) external view returns (address[] memory) {
        uint256 count;
        for (uint256 i; i < allMarkets.length; ++i) {
            if (markets[allMarkets[i]].isBTCSide == isBTCSide_) ++count;
        }
        address[] memory result = new address[](count);
        uint256 idx;
        for (uint256 i; i < allMarkets.length; ++i) {
            if (markets[allMarkets[i]].isBTCSide == isBTCSide_) {
                result[idx++] = allMarkets[i];
            }
        }
        return result;
    }
}
