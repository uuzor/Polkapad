// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

/// @dev Minimal Chainlink aggregator interface (price feed).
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

/// @dev Interface for the shared collateral vault (BTC or ETH side).
interface ICollateralVault {
    function debitCollateral(address trader, uint256 amount) external;
    function creditCollateral(address trader, uint256 amount) external;
    function transferOut(address to, uint256 amount) external;
    function settleFunding(address payer, address receiver, uint256 grossAmount) external;
}

/// @title  PerpMarket — PolkaPad Perpetual Futures Market (Clone Template)
/// @notice Each meme token launched via `createMemeWithPerp` gets its own
///         PerpMarket clone linked to the correct collateral vault (BTC or ETH side).
///
///         Key rules enforced on-chain:
///         • Max leverage: 20x
///         • Auto-liquidation (stop-loss): when unrealised loss >= 40 % of initial collateral
///         • Auto-close (take-profit):     when unrealised profit >= 100 % of initial collateral
///         • Positions are sized in USD notional (18-decimal fixed-point).
///
/// @dev    Deployed as an EIP-1167 minimal proxy clone by PerpMarketFactory.
///         Inherits Initializable (OZ 5.x) to prevent re-initialisation attacks.
///         Uses a Chainlink price feed for mark price.
contract PerpMarket is Initializable, ReentrancyGuard {

    // ────────────────────────────────────────────────────────────────
    //  Constants
    // ────────────────────────────────────────────────────────────────

    uint256 public constant MAX_LEVERAGE      = 20;
    uint256 public constant PRECISION         = 1e18;

    /// @notice Liquidation threshold: close position when loss >= 40 % of collateral.
    uint256 public constant LIQUIDATION_BPS   = 4_000; // 40 % in basis points

    /// @notice Take-profit threshold: auto-close when profit >= 100 % of collateral.
    uint256 public constant TAKE_PROFIT_BPS   = 10_000; // 100 %

    /// @notice Staleness guard: reject Chainlink prices older than 1 hour.
    uint256 public constant MAX_PRICE_AGE     = 3_600;

    /// @notice Funding rate factor: 0.01 % per hour per 1 % OI imbalance (scaled 1e18).
    uint256 public constant FUNDING_RATE_FACTOR = 1e12; // tune as needed

    /// @notice Minimum interval between funding rate settlements (1 hour).
    uint256 public constant FUNDING_INTERVAL  = 3_600;

    // ────────────────────────────────────────────────────────────────
    //  Data structures
    // ────────────────────────────────────────────────────────────────

    /// @notice Direction of a perpetual position.
    enum Direction { Long, Short }

    /// @notice A single perpetual position.
    struct Position {
        address trader;
        Direction direction;
        uint256 collateralAmount; // collateral locked (vault token base units)
        uint8   leverage;         // 1 – 20
        uint256 entryPrice;       // mark price at open (8-decimal USD, i.e. Chainlink format)
        uint256 sizeUSD;          // notional = collateralUSD * leverage (18-decimal)
        uint256 openedAt;         // block.timestamp
        bool    isOpen;
    }

    // ────────────────────────────────────────────────────────────────
    //  State (set once in initialize)
    // ────────────────────────────────────────────────────────────────

    /// @notice The meme token this market is paired with.
    address public memeToken;

    /// @notice The collateral vault (BTC or ETH side).
    ICollateralVault public vault;

    /// @notice Chainlink price feed for the underlying asset (BTC/USD or ETH/USD).
    AggregatorV3Interface public priceFeed;

    /// @notice Address of the PerpMarketFactory (admin for this market).
    address public factory;

    /// @notice Indicates which side (true = BTC, false = ETH).
    bool public isBTCSide;

    // ────────────────────────────────────────────────────────────────
    //  Mutable state
    // ────────────────────────────────────────────────────────────────

    /// @notice Monotonically increasing position ID counter.
    uint256 public nextPositionId;

    /// @notice All positions by ID.
    mapping(uint256 => Position) public positions;

    /// @notice Quick lookup: all position IDs ever opened by a trader.
    mapping(address => uint256[]) public traderPositions;

    /// @notice Total open long interest (collateral base units).
    uint256 public totalLongOI;

    /// @notice Total open short interest (collateral base units).
    uint256 public totalShortOI;

    /// @notice Timestamp of the last funding settlement.
    uint256 public lastFundingTime;

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event PositionOpened(
        uint256 indexed positionId,
        address indexed trader,
        Direction direction,
        uint256 collateralAmount,
        uint8 leverage,
        uint256 entryPrice,
        uint256 sizeUSD
    );

    event PositionClosed(
        uint256 indexed positionId,
        address indexed trader,
        int256  pnl,           // positive = profit, negative = loss (collateral base units)
        uint256 exitPrice,
        string  reason         // "manual" | "take-profit" | "liquidated"
    );

    event FundingRateSettled(
        uint256 longOI,
        uint256 shortOI,
        uint256 fundingAmount,
        bool    longsPayShorts
    );

    // ────────────────────────────────────────────────────────────────
    //  Initializer (called once by PerpMarketFactory via clone)
    // ────────────────────────────────────────────────────────────────

    /// @notice Initialise the cloned market.
    /// @param memeToken_  Address of the associated meme ERC-20.
    /// @param vault_      Address of the collateral vault (BTC or ETH).
    /// @param priceFeed_  Chainlink aggregator for the index asset price.
    /// @param factory_    Address of the PerpMarketFactory (admin).
    /// @param isBTCSide_  true if this is a BTC-side market.
    function initialize(
        address memeToken_,
        address vault_,
        address priceFeed_,
        address factory_,
        bool    isBTCSide_
    ) external initializer {
        require(memeToken_  != address(0), "PerpMarket: zero memeToken");
        require(vault_      != address(0), "PerpMarket: zero vault");
        require(priceFeed_  != address(0), "PerpMarket: zero priceFeed");
        require(factory_    != address(0), "PerpMarket: zero factory");

        memeToken    = memeToken_;
        vault        = ICollateralVault(vault_);
        priceFeed    = AggregatorV3Interface(priceFeed_);
        factory      = factory_;
        isBTCSide    = isBTCSide_;
        lastFundingTime = block.timestamp;
    }

    // ────────────────────────────────────────────────────────────────
    //  Price oracle
    // ────────────────────────────────────────────────────────────────

    /// @notice Returns the latest Chainlink mark price (8-decimal USD integer).
    /// @dev    Reverts if price is stale (> MAX_PRICE_AGE seconds old) or non-positive.
    function getMarkPrice() public view returns (uint256 price) {
        (, int256 answer, , uint256 updatedAt, ) = priceFeed.latestRoundData();
        require(answer > 0, "PerpMarket: invalid price");
        require(block.timestamp - updatedAt <= MAX_PRICE_AGE, "PerpMarket: stale price");
        price = uint256(answer);
    }

    // ────────────────────────────────────────────────────────────────
    //  Open position
    // ────────────────────────────────────────────────────────────────

    /// @notice Open a long or short perpetual position.
    /// @param isLong           true = long, false = short.
    /// @param collateralAmount Amount of vault token (WBTC or WETH) to use as collateral.
    ///                         Must already be deposited in the vault.
    /// @param leverage         Desired leverage (1 – MAX_LEVERAGE).
    function openPosition(
        bool isLong,
        uint256 collateralAmount,
        uint8 leverage
    ) external nonReentrant returns (uint256 positionId) {
        require(collateralAmount > 0,             "PerpMarket: collateral=0");
        require(leverage >= 1 && leverage <= MAX_LEVERAGE, "PerpMarket: bad leverage");

        // Settle any pending funding before updating OI
        _trySettleFunding();

        uint256 entryPrice = getMarkPrice();

        // Debit collateral from vault (moves from free to locked)
        vault.debitCollateral(msg.sender, collateralAmount);

        // Compute USD notional (18-decimal). Chainlink price is 8-decimal.
        // sizeUSD = collateralAmount * collateralPriceUSD * leverage
        // We store a simplified proxy: collateral * leverage * entryPrice (8-dec).
        // Front-end converts as needed.
        uint256 sizeUSD = collateralAmount * uint256(leverage) * entryPrice; // raw; denominator = 1e8

        positionId = nextPositionId++;
        positions[positionId] = Position({
            trader:           msg.sender,
            direction:        isLong ? Direction.Long : Direction.Short,
            collateralAmount: collateralAmount,
            leverage:         leverage,
            entryPrice:       entryPrice,
            sizeUSD:          sizeUSD,
            openedAt:         block.timestamp,
            isOpen:           true
        });
        traderPositions[msg.sender].push(positionId);

        if (isLong) {
            totalLongOI += collateralAmount;
        } else {
            totalShortOI += collateralAmount;
        }

        emit PositionOpened(
            positionId,
            msg.sender,
            isLong ? Direction.Long : Direction.Short,
            collateralAmount,
            leverage,
            entryPrice,
            sizeUSD
        );
    }

    // ────────────────────────────────────────────────────────────────
    //  Close position (manual or auto)
    // ────────────────────────────────────────────────────────────────

    /// @notice Manually close an open position and realise PnL.
    function closePosition(uint256 positionId) external nonReentrant {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");
        require(pos.trader == msg.sender, "PerpMarket: not owner");
        _closePosition(positionId, "manual");
    }

    /// @notice Anyone can trigger liquidation when the loss threshold is breached.
    ///         Caller receives no reward in this simplified version (can be added).
    function liquidate(uint256 positionId) external nonReentrant {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");

        uint256 markPrice = getMarkPrice();
        int256 pnl = _computePnL(pos, markPrice);

        // Loss >= 40 % of initial collateral → liquidate
        int256 liquidationThreshold = -int256((pos.collateralAmount * LIQUIDATION_BPS) / 10_000);
        require(pnl <= liquidationThreshold, "PerpMarket: not liquidatable");

        _closePosition(positionId, "liquidated");
    }

    /// @notice Anyone can trigger auto take-profit when profit >= 100 % of collateral.
    function triggerTakeProfit(uint256 positionId) external nonReentrant {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");

        uint256 markPrice = getMarkPrice();
        int256 pnl = _computePnL(pos, markPrice);

        // Profit >= 100 % of initial collateral → auto-close
        int256 takeProfitThreshold = int256((pos.collateralAmount * TAKE_PROFIT_BPS) / 10_000);
        require(pnl >= takeProfitThreshold, "PerpMarket: TP not reached");

        _closePosition(positionId, "take-profit");
    }

    // ────────────────────────────────────────────────────────────────
    //  Internal: close & settle
    // ────────────────────────────────────────────────────────────────

    /// @dev Core close logic shared by manual close, liquidation, and take-profit.
    function _closePosition(uint256 positionId, string memory reason) internal {
        Position storage pos = positions[positionId];
        uint256 markPrice = getMarkPrice();
        int256 pnl = _computePnL(pos, markPrice);

        pos.isOpen = false;

        // Update open interest
        if (pos.direction == Direction.Long) {
            totalLongOI = totalLongOI >= pos.collateralAmount
                ? totalLongOI - pos.collateralAmount
                : 0;
        } else {
            totalShortOI = totalShortOI >= pos.collateralAmount
                ? totalShortOI - pos.collateralAmount
                : 0;
        }

        // Settle collateral back to trader (capped at collateral to prevent vault insolvency).
        if (pnl >= 0) {
            // Profit path: credit collateral + profit from vault reserves
            uint256 profit = uint256(pnl);
            // Cap profit payout at collateralAmount (100 % rule).
            if (profit > pos.collateralAmount) profit = pos.collateralAmount;
            uint256 payout = pos.collateralAmount + profit;
            // Credit free balance then transfer out
            vault.creditCollateral(pos.trader, payout);
        } else {
            // Loss path: trader gets back collateral minus loss.
            uint256 loss = uint256(-pnl);
            uint256 remaining = loss >= pos.collateralAmount
                ? 0
                : pos.collateralAmount - loss;
            if (remaining > 0) {
                vault.creditCollateral(pos.trader, remaining);
            }
            // The lost portion stays in the vault as protocol insurance.
        }

        emit PositionClosed(positionId, pos.trader, pnl, markPrice, reason);
    }

    // ────────────────────────────────────────────────────────────────
    //  Internal: PnL calculation
    // ────────────────────────────────────────────────────────────────

    /// @dev Computes unrealised PnL in collateral token base units.
    ///      Formula:
    ///        priceChange % = (markPrice - entryPrice) / entryPrice
    ///        PnL           = collateral * leverage * priceChange %
    ///        (positive = profit, negative = loss)
    ///      For shorts the sign is inverted.
    ///      Returns result in collateral base units (same denomination as collateralAmount).
    function _computePnL(Position storage pos, uint256 markPrice)
        internal
        view
        returns (int256 pnl)
    {
        // Both prices are 8-decimal Chainlink integers — ratio is dimensionless.
        int256 entryP  = int256(pos.entryPrice);
        int256 markP   = int256(markPrice);
        int256 coll    = int256(pos.collateralAmount);
        int256 lev     = int256(uint256(pos.leverage));

        // priceDelta / entryPrice * collateral * leverage
        // = (markP - entryP) * coll * lev / entryP
        int256 rawPnL = (markP - entryP) * coll * lev / entryP;

        pnl = pos.direction == Direction.Long ? rawPnL : -rawPnL;
    }

    // ────────────────────────────────────────────────────────────────
    //  Funding rate
    // ────────────────────────────────────────────────────────────────

    /// @notice Settle the funding rate between longs and shorts.
    ///         Can be called by anyone; enforces a minimum FUNDING_INTERVAL.
    function settleFunding() external {
        require(
            block.timestamp >= lastFundingTime + FUNDING_INTERVAL,
            "PerpMarket: funding interval not elapsed"
        );
        _settleGlobalFunding();
    }

    /// @dev Tries to settle funding non-reverting (called internally on position open/close).
    function _trySettleFunding() internal {
        if (block.timestamp >= lastFundingTime + FUNDING_INTERVAL) {
            _settleGlobalFunding();
        }
    }

    /// @dev Computes a simple proportional funding payment between aggregate OI sides.
    ///      If longOI > shortOI → longs collectively owe shorts and vice-versa.
    ///      The actual per-position settlement is tracked via vault credit/debit on a
    ///      representative basis; a production system would iterate positions — this
    ///      simplified version logs an event and lets the keeper distribute individually.
    function _settleGlobalFunding() internal {
        lastFundingTime = block.timestamp;
        if (totalLongOI == 0 || totalShortOI == 0) return;

        uint256 totalOI = totalLongOI + totalShortOI;
        bool longsPayShorts = totalLongOI > totalShortOI;
        uint256 imbalance = longsPayShorts
            ? totalLongOI - totalShortOI
            : totalShortOI - totalLongOI;

        // fundingAmount = imbalance * FUNDING_RATE_FACTOR / PRECISION
        uint256 fundingAmount = (imbalance * FUNDING_RATE_FACTOR) / PRECISION;

        emit FundingRateSettled(
            totalLongOI,
            totalShortOI,
            fundingAmount,
            longsPayShorts
        );
        // Note: the funding amount here is an aggregate signal.
        // Off-chain keepers or individual position managers call settleFunding
        // on the vault per-position after reading this event.
    }

    // ────────────────────────────────────────────────────────────────
    //  View helpers
    // ────────────────────────────────────────────────────────────────

    /// @notice Returns the current unrealised PnL for an open position.
    function unrealisedPnL(uint256 positionId) external view returns (int256) {
        Position storage pos = positions[positionId];
        require(pos.isOpen, "PerpMarket: not open");
        return _computePnL(pos, getMarkPrice());
    }

    /// @notice Returns all position IDs for a trader (open and closed).
    function getTraderPositions(address trader)
        external
        view
        returns (uint256[] memory)
    {
        return traderPositions[trader];
    }

    /// @notice Returns true if the position is eligible for liquidation at current price.
    function isLiquidatable(uint256 positionId) external view returns (bool) {
        Position storage pos = positions[positionId];
        if (!pos.isOpen) return false;
        int256 pnl = _computePnL(pos, getMarkPrice());
        int256 threshold = -int256((pos.collateralAmount * LIQUIDATION_BPS) / 10_000);
        return pnl <= threshold;
    }

    /// @notice Returns true if the position has hit the 100 % take-profit threshold.
    function isTakeProfitReached(uint256 positionId) external view returns (bool) {
        Position storage pos = positions[positionId];
        if (!pos.isOpen) return false;
        int256 pnl = _computePnL(pos, getMarkPrice());
        int256 threshold = int256((pos.collateralAmount * TAKE_PROFIT_BPS) / 10_000);
        return pnl >= threshold;
    }
}
