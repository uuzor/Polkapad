// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @dev Interface used to initialise each PerpMarket clone.
interface IPerpMarketInit {
    function initialize(
        address memeToken,
        address priceFeed,
        address factory,
        address bondingCurve,
        address treasury,
        bool    isBTCSide,
        uint256 volatilityBps
    ) external;
}

/// @title  PerpMarketFactory — PolkaPad Perp Market Factory
/// @notice Deploys EIP-1167 minimal-proxy clones of the PerpMarket template.
///         Each meme token gets exactly one PerpMarket (BTC-side or ETH-side).
///
///         The factory is owned by TokenFactory so that
///         `createMemeWithPerp` can call `createMarket` in a single tx.
///
///         Architecture:
///           TokenFactory.createMemeWithPerp()
///             → deploys Token + BondingCurve
///             → calls PerpMarketFactory.createMarket(token, bondingCurve, isBTCSide)
///                  → clones PerpMarket template
///                  → calls clone.initialize(token, priceFeed, factory,
///                                           bondingCurve, treasury, isBTCSide, volBps)
///             → calls BondingCurve.setPerpMarket(cloneAddress)
///
/// @dev    No vault addresses needed — PerpMarket holds native BNB directly.
contract PerpMarketFactory is Ownable {
    using Clones for address;

    // ────────────────────────────────────────────────────────────────
    //  Immutable
    // ────────────────────────────────────────────────────────────────

    /// @notice PerpMarket template contract (never called directly — only cloned).
    address public immutable implementation;

    // ────────────────────────────────────────────────────────────────
    //  Configurable
    // ────────────────────────────────────────────────────────────────

    /// @notice Chainlink BTC/USD aggregator address on the target chain.
    address public priceFeedBTC;

    /// @notice Chainlink ETH/USD aggregator address on the target chain.
    address public priceFeedETH;

    /// @notice Treasury address forwarded to each PerpMarket clone for funding fees.
    address public treasury;

    /// @notice Default expected volatility for BTC-side markets (basis points).
    ///         Default: 5000 (50 %).
    uint256 public defaultVolBTC;

    /// @notice Default expected volatility for ETH-side markets (basis points).
    ///         Default: 8000 (80 %).
    uint256 public defaultVolETH;

    // ────────────────────────────────────────────────────────────────
    //  Registry
    // ────────────────────────────────────────────────────────────────

    struct MarketInfo {
        address marketAddress; // clone address
        bool    isBTCSide;
        bool    exists;
    }

    /// @notice memeToken → MarketInfo
    mapping(address => MarketInfo) public markets;

    /// @notice All token addresses that have a market (iterable).
    address[] public allMarkets;

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event MarketCreated(
        address indexed memeToken,
        address indexed marketAddress,
        address indexed bondingCurve,
        bool    isBTCSide
    );

    event PriceFeedsUpdated(address priceFeedBTC, address priceFeedETH);
    event TreasuryUpdated(address treasury);
    event VolatilityDefaultsUpdated(uint256 volBTC, uint256 volETH);

    // ────────────────────────────────────────────────────────────────
    //  Constructor
    // ────────────────────────────────────────────────────────────────

    /// @param implementation_  Deployed PerpMarket template address.
    /// @param priceFeedBTC_    Chainlink BTC/USD aggregator.
    /// @param priceFeedETH_    Chainlink ETH/USD aggregator.
    /// @param treasury_        Treasury address for funding fees.
    /// @param owner_           Initial owner (set to TokenFactory address post-deploy).
    constructor(
        address implementation_,
        address priceFeedBTC_,
        address priceFeedETH_,
        address treasury_,
        address owner_
    ) Ownable(owner_) {
        require(implementation_ != address(0), "Factory: zero impl");
        require(priceFeedBTC_   != address(0), "Factory: zero feedBTC");
        require(priceFeedETH_   != address(0), "Factory: zero feedETH");
        require(treasury_       != address(0), "Factory: zero treasury");

        implementation = implementation_;
        priceFeedBTC   = priceFeedBTC_;
        priceFeedETH   = priceFeedETH_;
        treasury       = treasury_;

        defaultVolBTC  = 5_000; // 50 %
        defaultVolETH  = 8_000; // 80 %
    }

    // ────────────────────────────────────────────────────────────────
    //  Core: create a market
    // ────────────────────────────────────────────────────────────────

    /// @notice Deploy a PerpMarket clone for `memeToken`.
    ///         `bondingCurve` is the only address allowed to call
    ///         `openPositionFor` on the deployed clone.
    ///
    /// @param memeToken     The ERC-20 meme token address.
    /// @param bondingCurve  The BondingCurve contract for this token.
    /// @param isBTCSide     true → BTC/USD oracle, false → ETH/USD oracle.
    /// @return market       Address of the deployed clone.
    function createMarket(
        address memeToken,
        address bondingCurve,
        bool    isBTCSide
    )
        external
        onlyOwner
        returns (address market)
    {
        require(memeToken    != address(0), "Factory: zero memeToken");
        require(bondingCurve != address(0), "Factory: zero bondingCurve");
        require(!markets[memeToken].exists, "Factory: market already exists");

        // 1. Clone the template
        market = implementation.clone();

        // 2. Pick oracle and volatility
        address priceFeed  = isBTCSide ? priceFeedBTC   : priceFeedETH;
        uint256 volatility = isBTCSide ? defaultVolBTC  : defaultVolETH;

        // 3. Initialise clone
        IPerpMarketInit(market).initialize(
            memeToken,
            priceFeed,
            address(this),
            bondingCurve,
            treasury,
            isBTCSide,
            volatility
        );

        // 4. Register
        markets[memeToken] = MarketInfo({
            marketAddress: market,
            isBTCSide:     isBTCSide,
            exists:        true
        });
        allMarkets.push(memeToken);

        emit MarketCreated(memeToken, market, bondingCurve, isBTCSide);
    }

    // ────────────────────────────────────────────────────────────────
    //  Admin
    // ────────────────────────────────────────────────────────────────

    function setPriceFeeds(address feedBTC_, address feedETH_) external onlyOwner {
        require(feedBTC_ != address(0) && feedETH_ != address(0), "Factory: zero feed");
        priceFeedBTC = feedBTC_;
        priceFeedETH = feedETH_;
        emit PriceFeedsUpdated(feedBTC_, feedETH_);
    }

    function setTreasury(address treasury_) external onlyOwner {
        require(treasury_ != address(0), "Factory: zero treasury");
        treasury = treasury_;
        emit TreasuryUpdated(treasury_);
    }

    function setVolatilityDefaults(uint256 volBTC_, uint256 volETH_) external onlyOwner {
        require(volBTC_ > 0 && volBTC_ <= 10_000, "Factory: bad volBTC");
        require(volETH_ > 0 && volETH_ <= 10_000, "Factory: bad volETH");
        defaultVolBTC = volBTC_;
        defaultVolETH = volETH_;
        emit VolatilityDefaultsUpdated(volBTC_, volETH_);
    }

    // ────────────────────────────────────────────────────────────────
    //  View helpers
    // ────────────────────────────────────────────────────────────────

    function getMarket(address memeToken) external view returns (address) {
        return markets[memeToken].marketAddress;
    }

    function getMarketInfo(address memeToken) external view returns (MarketInfo memory) {
        return markets[memeToken];
    }

    function getAllMarkets() external view returns (address[] memory) {
        return allMarkets;
    }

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
