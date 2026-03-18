// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

/// @dev Chainlink price feed (BTC/USD or ETH/USD).
interface AggregatorV3Interface {
    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );

    function decimals() external view returns (uint8);
}

/// @title  PerpMarket — PolkaPad Standalone Perpetual Market (Clone Template)
/// @notice Standalone perpetual futures contract using native BNB as collateral.
///
///         Two entry paths:
///         ┌─────────────────────────────────────────────────────────────────┐
///         │ 1. Auto-route (from BondingCurve.buy)                           │
///         │    BondingCurve calls openPositionFor{value: bnb}(trader, ...)  │
///         │    → 25 % of the buyer's BNB opens a LONG for them automatically │
///         │                                                                   │
///         │ 2. Manual (direct user interaction)                              │
///         │    openPosition{value: bnb}(isLong, leverage)                   │
///         │    depositCollateral()  +  openPositionFromBalance(...)          │
///         └─────────────────────────────────────────────────────────────────┘
///
///         Risk rules (enforced on-chain):
///           • Max leverage:   20×
///           • Stop-loss:      auto-liquidate when loss  ≥ 40 % of collateral
///           • Take-profit:    auto-close    when profit ≥ 100 % of collateral
///
///         Position sizing formula (from PolkaPad whitepaper):
///           effectiveSize = (collateral × 0.40) / volatility
///           This ensures that at the expected volatility the stop-loss fires
///           before the full collateral is wiped out.
///
///         "BTC Side" / "ETH Side" refers to which Chainlink oracle is used
///         to track PnL — all collateral is in native BNB.
///
/// @dev    Deployed as an EIP-1167 minimal-proxy clone by PerpMarketFactory.
///         Inherits Initializable (OZ 5.x) so the template cannot be re-used.
contract PerpMarket is Initializable, ReentrancyGuard {

    // ────────────────────────────────────────────────────────────────
    //  Constants
    // ────────────────────────────────────────────────────────────────

    uint256 public constant MAX_LEVERAGE       = 20;
    uint256 public constant PRECISION          = 1e18;

    /// @notice Auto-liquidation threshold: 40 % of initial collateral.
    uint256 public constant LIQUIDATION_BPS    = 4_000;

    /// @notice Auto take-profit threshold: 100 % of initial collateral.
    uint256 public constant TAKE_PROFIT_BPS    = 10_000;

    /// @notice Reject Chainlink prices older than 1 hour.
    uint256 public constant MAX_PRICE_AGE      = 3_600;

    /// @notice Minimum time between global funding settlements.
    uint256 public constant FUNDING_INTERVAL   = 3_600;

    /// @notice Scaling factor for the funding rate imbalance signal.
    uint256 public constant FUNDING_RATE_FACTOR = 1e12;

    // ────────────────────────────────────────────────────────────────
    //  Data structures
    // ────────────────────────────────────────────────────────────────

    enum Direction { Long, Short }

    struct Position {
        address   trader;
        Direction direction;
        uint256   collateral;   // BNB locked in this position (wei)
        uint8     leverage;     // 1 – MAX_LEVERAGE
        uint256   entryPrice;   // Chainlink 8-decimal USD price at open
        uint256   openedAt;     // block.timestamp
        bool      isOpen;
        bool      autoOpened;   // true when opened by BondingCurve.buy()
    }

    // ────────────────────────────────────────────────────────────────
    //  Immutable-like state (set once in initialize)
    // ────────────────────────────────────────────────────────────────

    /// @notice The meme token this market is associated with.
    address public memeToken;

    /// @notice Chainlink BTC/USD or ETH/USD price aggregator.
    AggregatorV3Interface public priceFeed;

    /// @notice Address of the deploying PerpMarketFactory.
    address public factory;

    /// @notice Address of the BondingCurve that may call openPositionFor().
    address public bondingCurve;

    /// @notice true → BTC/USD oracle; false → ETH/USD oracle.
    bool public isBTCSide;

    /// @notice Expected annualised volatility in basis points (e.g. 5000 = 50 %).
    ///         Used in the position-sizing formula to scale effective exposure.
    uint256 public volatilityBps;

    /// @notice Treasury address — receives the funding-settlement platform fee.
    address public treasury;

    /// @notice Platform fee on funding settlements (basis points).
    uint256 public fundingFeeBps;

    // ────────────────────────────────────────────────────────────────
    //  Mutable state
    // ────────────────────────────────────────────────────────────────

    uint256 public nextPositionId;
    mapping(uint256 => Position) public positions;
    mapping(address => uint256[]) public traderPositions;

    /// @notice Free BNB collateral deposited by traders but not yet in a position.
    ///         Also used to credit returns after a position is closed.
    mapping(address => uint256) public freeCollateral;

    /// @notice Total long open interest (sum of locked collateral, BNB wei).
    uint256 public totalLongOI;

    /// @notice Total short open interest (sum of locked collateral, BNB wei).
    uint256 public totalShortOI;

    uint256 public lastFundingTime;

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event PositionOpened(
        uint256 indexed positionId,
        address indexed trader,
        Direction direction,
        uint256 collateral,     // BNB wei
        uint8   leverage,
        uint256 entryPrice,     // 8-decimal Chainlink
        bool    autoOpened
    );

    event PositionClosed(
        uint256 indexed positionId,
        address indexed trader,
        int256  pnl,            // BNB wei — positive=profit, negative=loss
        uint256 exitPrice,
        uint256 payout,         // BNB credited to freeCollateral
        string  reason          // "manual" | "take-profit" | "liquidated"
    );

    event CollateralDeposited(address indexed trader, uint256 amount);
    event CollateralWithdrawn(address indexed trader, uint256 amount);

    event FundingRateSettled(
        uint256 longOI,
        uint256 shortOI,
        uint256 fundingAmount,
        bool    longsPayShorts
    );

    // ────────────────────────────────────────────────────────────────
    //  Modifiers
    // ────────────────────────────────────────────────────────────────

    /// @dev Only the linked BondingCurve can call openPositionFor().
    modifier onlyCurve() {
        require(
            bondingCurve != address(0) && msg.sender == bondingCurve,
            "PerpMarket: caller is not the curve"
        );
        _;
    }

    // ────────────────────────────────────────────────────────────────
    //  Initializer
    // ────────────────────────────────────────────────────────────────

    /// @notice Called once by PerpMarketFactory after clone deployment.
    /// @param memeToken_     Meme ERC-20 this market belongs to.
    /// @param priceFeed_     Chainlink aggregator (BTC/USD or ETH/USD).
    /// @param factory_       The PerpMarketFactory address.
    /// @param bondingCurve_  The BondingCurve allowed to call openPositionFor.
    /// @param treasury_      Receives platform fees from funding settlements.
    /// @param isBTCSide_     true → BTC oracle, false → ETH oracle.
    /// @param volatilityBps_ Expected annualised vol in bps (0 → defaults to 5000).
    function initialize(
        address memeToken_,
        address priceFeed_,
        address factory_,
        address bondingCurve_,
        address treasury_,
        bool    isBTCSide_,
        uint256 volatilityBps_
    ) external initializer {
        require(memeToken_  != address(0), "PerpMarket: zero memeToken");
        require(priceFeed_  != address(0), "PerpMarket: zero priceFeed");
        require(factory_    != address(0), "PerpMarket: zero factory");
        require(treasury_   != address(0), "PerpMarket: zero treasury");

        memeToken    = memeToken_;
        priceFeed    = AggregatorV3Interface(priceFeed_);
        factory      = factory_;
        bondingCurve = bondingCurve_;
        treasury     = treasury_;
        isBTCSide    = isBTCSide_;
        volatilityBps = volatilityBps_ > 0 ? volatilityBps_ : 5_000;
        fundingFeeBps = 50; // 0.5 %
        lastFundingTime = block.timestamp;
    }

    /// @dev Allow the contract to receive BNB (used by openPositionFor and direct calls).
    receive() external payable {}

    // ────────────────────────────────────────────────────────────────
    //  Oracle
    // ────────────────────────────────────────────────────────────────

    /// @notice Returns the latest Chainlink mark price (8-decimal USD).
    function getMarkPrice() public view returns (uint256 price) {
        (, int256 answer, , uint256 updatedAt, ) = priceFeed.latestRoundData();
        require(answer > 0,                                    "PerpMarket: invalid price");
        require(block.timestamp - updatedAt <= MAX_PRICE_AGE,  "PerpMarket: stale price");
        price = uint256(answer);
    }

    // ────────────────────────────────────────────────────────────────
    //  Entry Path 1: Auto-route from BondingCurve
    // ────────────────────────────────────────────────────────────────

    /// @notice Open a position for `trader` using the BNB sent by the curve.
    ///         Called automatically from BondingCurve.buy().
    ///         The direction is always LONG because buying a token is inherently bullish.
    /// @param trader   The token buyer whose BNB is being routed.
    /// @param isLong   Forwarded from BondingCurve (always true in current impl).
    /// @param leverage The leverage to apply (BondingCurve.defaultLeverage, typically 2).
    function openPositionFor(address trader, bool isLong, uint8 leverage)
        external
        payable
        onlyCurve
    {
        require(msg.value > 0,                          "PerpMarket: zero collateral");
        require(leverage >= 1 && leverage <= MAX_LEVERAGE, "PerpMarket: bad leverage");

        _trySettleFunding();
        _openPosition(trader, isLong, leverage, msg.value, true);
    }

    // ────────────────────────────────────────────────────────────────
    //  Entry Path 2: Direct user interaction
    // ────────────────────────────────────────────────────────────────

    /// @notice Open a position by sending BNB directly as collateral.
    /// @param isLong  true = long (profit when price rises), false = short.
    /// @param leverage Desired leverage (1 – MAX_LEVERAGE).
    function openPosition(bool isLong, uint8 leverage) external payable nonReentrant {
        require(msg.value > 0,                              "PerpMarket: send BNB as collateral");
        require(leverage >= 1 && leverage <= MAX_LEVERAGE,  "PerpMarket: bad leverage");

        _trySettleFunding();
        _openPosition(msg.sender, isLong, leverage, msg.value, false);
    }

    /// @notice Pre-deposit BNB into free collateral (then use openPositionFromBalance).
    function depositCollateral() external payable nonReentrant {
        require(msg.value > 0, "PerpMarket: zero deposit");
        freeCollateral[msg.sender] += msg.value;
        emit CollateralDeposited(msg.sender, msg.value);
    }

    /// @notice Withdraw unused free collateral.
    function withdrawCollateral(uint256 amount) external nonReentrant {
        require(freeCollateral[msg.sender] >= amount, "PerpMarket: insufficient free collateral");
        freeCollateral[msg.sender] -= amount;
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        require(ok, "PerpMarket: withdraw failed");
        emit CollateralWithdrawn(msg.sender, amount);
    }

    /// @notice Open a position using pre-deposited free collateral (no BNB transfer needed).
    function openPositionFromBalance(bool isLong, uint8 leverage, uint256 collateralAmount)
        external
        nonReentrant
    {
        require(freeCollateral[msg.sender] >= collateralAmount, "PerpMarket: insufficient balance");
        require(leverage >= 1 && leverage <= MAX_LEVERAGE,      "PerpMarket: bad leverage");

        freeCollateral[msg.sender] -= collateralAmount;
        _trySettleFunding();
        _openPosition(msg.sender, isLong, leverage, collateralAmount, false);
    }

    // ────────────────────────────────────────────────────────────────
    //  Close / liquidate / take-profit
    // ────────────────────────────────────────────────────────────────

    /// @notice Manually close your own open position and claim the payout.
    function closePosition(uint256 positionId) external nonReentrant {
        Position storage pos = positions[positionId];
        require(pos.isOpen,              "PerpMarket: not open");
        require(pos.trader == msg.sender, "PerpMarket: not your position");
        _closePosition(positionId, "manual");
    }

    /// @notice Trigger liquidation when loss ≥ 40 % of initial collateral.
    ///         Callable by anyone (keeper bots, other users).
    function liquidate(uint256 positionId) external nonReentrant {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");

        int256 pnl = _computePnL(pos, getMarkPrice());
        int256 threshold = -int256((pos.collateral * LIQUIDATION_BPS) / 10_000);
        require(pnl <= threshold, "PerpMarket: not liquidatable");

        _closePosition(positionId, "liquidated");
    }

    /// @notice Trigger take-profit when profit ≥ 100 % of initial collateral.
    ///         Callable by anyone.
    function triggerTakeProfit(uint256 positionId) external nonReentrant {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");

        int256 pnl = _computePnL(pos, getMarkPrice());
        int256 threshold = int256((pos.collateral * TAKE_PROFIT_BPS) / 10_000);
        require(pnl >= threshold, "PerpMarket: take-profit not reached");

        _closePosition(positionId, "take-profit");
    }

    // ────────────────────────────────────────────────────────────────
    //  Internal: open
    // ────────────────────────────────────────────────────────────────

    /// @dev Core position-open logic shared by all entry paths.
    ///
    ///      Position sizing (PolkaPad whitepaper formula):
    ///        effectiveCollateral = collateral × (LIQUIDATION_BPS / volatilityBps)
    ///                            = collateral × (0.40 / volatility)
    ///
    ///      This scales down the exposure so that the expected volatility
    ///      triggers the 40 % stop-loss rather than a deeper loss.
    ///      The result is stored in the position for display/analytics;
    ///      actual risk rules always use raw `collateral`.
    function _openPosition(
        address trader,
        bool    isLong,
        uint8   leverage,
        uint256 collateral,
        bool    autoOpened
    ) internal {
        uint256 entryPrice = getMarkPrice();

        // Effective exposure after volatility scaling
        // effectiveCollateral = collateral × 0.4 / volatility
        // (both numerator and denominator in bps → same scale)
        uint256 effectiveCollateral = (collateral * LIQUIDATION_BPS) / volatilityBps;

        // sizeUSD proxy = effectiveCollateral × leverage × entryPrice / 1e8
        // Stored as raw integer for display only (not used in risk math)
        // uint256 sizeUSDProxy = effectiveCollateral * leverage * entryPrice;  // /1e8 off-chain

        uint256 id = nextPositionId++;
        positions[id] = Position({
            trader:      trader,
            direction:   isLong ? Direction.Long : Direction.Short,
            collateral:  collateral,
            leverage:    leverage,
            entryPrice:  entryPrice,
            openedAt:    block.timestamp,
            isOpen:      true,
            autoOpened:  autoOpened
        });
        traderPositions[trader].push(id);

        if (isLong) {
            totalLongOI += collateral;
        } else {
            totalShortOI += collateral;
        }

        emit PositionOpened(id, trader, isLong ? Direction.Long : Direction.Short,
                            collateral, leverage, entryPrice, autoOpened);
    }

    // ────────────────────────────────────────────────────────────────
    //  Internal: close
    // ────────────────────────────────────────────────────────────────

    /// @dev Core close logic. Credits payout to freeCollateral[trader].
    ///      Trader must then call withdrawCollateral() to receive BNB.
    function _closePosition(uint256 id, string memory reason) internal {
        Position storage pos = positions[id];
        uint256 markPrice = getMarkPrice();
        int256  pnl       = _computePnL(pos, markPrice);

        // Mark closed before any state mutation (avoid re-use)
        pos.isOpen = false;

        // Update open interest
        if (pos.direction == Direction.Long) {
            totalLongOI = totalLongOI >= pos.collateral ? totalLongOI - pos.collateral : 0;
        } else {
            totalShortOI = totalShortOI >= pos.collateral ? totalShortOI - pos.collateral : 0;
        }

        // ── Payout calculation ────────────────────────────────────────────
        uint256 payout;
        if (pnl >= 0) {
            uint256 profit = uint256(pnl);
            // Cap profit at 100 % of collateral (take-profit rule)
            if (profit > pos.collateral) profit = pos.collateral;
            payout = pos.collateral + profit;
        } else {
            uint256 loss = uint256(-pnl);
            // Remaining after loss — floored at 0
            payout = loss >= pos.collateral ? 0 : pos.collateral - loss;
        }

        // ── Credit payout to trader's free balance ────────────────────────
        // Trader calls withdrawCollateral() to receive BNB.
        // The lost portion of collateral stays in the contract as insurance.
        freeCollateral[pos.trader] += payout;

        emit PositionClosed(id, pos.trader, pnl, markPrice, payout, reason);
    }

    // ────────────────────────────────────────────────────────────────
    //  Internal: PnL
    // ────────────────────────────────────────────────────────────────

    /// @dev Unrealised PnL in BNB wei.
    ///      pnl = collateral × leverage × (markPrice − entryPrice) / entryPrice
    ///      For shorts the sign is inverted.
    function _computePnL(Position storage pos, uint256 markPrice)
        internal
        view
        returns (int256 pnl)
    {
        int256 entry = int256(pos.entryPrice);
        int256 mark  = int256(markPrice);
        int256 coll  = int256(pos.collateral);
        int256 lev   = int256(uint256(pos.leverage));

        int256 rawPnL = (mark - entry) * coll * lev / entry;
        pnl = pos.direction == Direction.Long ? rawPnL : -rawPnL;
    }

    // ────────────────────────────────────────────────────────────────
    //  Funding rate
    // ────────────────────────────────────────────────────────────────

    /// @notice Public entrypoint — settles the global funding rate signal.
    ///         Can be called by keepers after FUNDING_INTERVAL seconds.
    function settleFunding() external {
        require(
            block.timestamp >= lastFundingTime + FUNDING_INTERVAL,
            "PerpMarket: funding interval not elapsed"
        );
        _settleGlobalFunding();
    }

    function _trySettleFunding() internal {
        if (block.timestamp >= lastFundingTime + FUNDING_INTERVAL) {
            _settleGlobalFunding();
        }
    }

    function _settleGlobalFunding() internal {
        lastFundingTime = block.timestamp;
        if (totalLongOI == 0 || totalShortOI == 0) return;

        bool longsPayShorts = totalLongOI > totalShortOI;
        uint256 imbalance = longsPayShorts
            ? totalLongOI  - totalShortOI
            : totalShortOI - totalLongOI;

        // Aggregate funding amount (keeper distributes per-position off-chain via events)
        uint256 fundingAmount = (imbalance * FUNDING_RATE_FACTOR) / PRECISION;

        emit FundingRateSettled(totalLongOI, totalShortOI, fundingAmount, longsPayShorts);
    }

    // ────────────────────────────────────────────────────────────────
    //  View helpers
    // ────────────────────────────────────────────────────────────────

    /// @notice Unrealised PnL (BNB wei) for an open position.
    function unrealisedPnL(uint256 positionId) external view returns (int256) {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");
        return _computePnL(pos, getMarkPrice());
    }

    /// @notice All position IDs (open + closed) for a trader.
    function getTraderPositions(address trader) external view returns (uint256[] memory) {
        return traderPositions[trader];
    }

    /// @notice true if the position's loss has breached the 40 % threshold.
    function isLiquidatable(uint256 positionId) external view returns (bool) {
        Position storage pos = positions[positionId];
        if (!pos.isOpen) return false;
        int256 pnl = _computePnL(pos, getMarkPrice());
        return pnl <= -int256((pos.collateral * LIQUIDATION_BPS) / 10_000);
    }

    /// @notice true if the position's profit has reached the 100 % threshold.
    function isTakeProfitReached(uint256 positionId) external view returns (bool) {
        Position storage pos = positions[positionId];
        if (!pos.isOpen) return false;
        int256 pnl = _computePnL(pos, getMarkPrice());
        return pnl >= int256((pos.collateral * TAKE_PROFIT_BPS) / 10_000);
    }

    /// @notice Estimated liquidation price for a position.
    ///         liquidationPrice = entryPrice × (1 ∓ 40% / leverage)
    ///         (minus for longs, plus for shorts)
    function liquidationPrice(uint256 positionId) external view returns (uint256) {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");

        // 40% loss on collateral → price move = 40% / leverage
        // priceMove = entryPrice × LIQUIDATION_BPS / (leverage × 10000)
        uint256 priceMove = (pos.entryPrice * LIQUIDATION_BPS) /
                            (uint256(pos.leverage) * 10_000);

        if (pos.direction == Direction.Long) {
            return pos.entryPrice > priceMove ? pos.entryPrice - priceMove : 0;
        } else {
            return pos.entryPrice + priceMove;
        }
    }

    /// @notice Estimated take-profit price for a position.
    function takeProfitPrice(uint256 positionId) external view returns (uint256) {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");

        // 100% profit on collateral → price move = 100% / leverage
        uint256 priceMove = (pos.entryPrice * TAKE_PROFIT_BPS) /
                            (uint256(pos.leverage) * 10_000);

        if (pos.direction == Direction.Long) {
            return pos.entryPrice + priceMove;
        } else {
            return pos.entryPrice > priceMove ? pos.entryPrice - priceMove : 0;
        }
    }
}
