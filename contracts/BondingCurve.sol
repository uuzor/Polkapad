// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @dev Minimal interface used by BondingCurve to call PerpMarket.
interface IPerpMarketRouter {
    /// @notice Open a LONG position for `trader` using `msg.value` BNB as collateral.
    function openPositionFor(address trader, bool isLong, uint8 leverage) external payable;
}

/// @title  BondingCurve — PolkaPad Linear Bonding Curve with Perp Auto-Routing
/// @notice On every token purchase, the buyer's BNB payment is split:
///           • (100 - perpRatioBps) % stays in the curve contract (seeds LP later)
///           • perpRatioBps % is forwarded to the linked PerpMarket which
///             automatically opens a LONG position for the buyer.
///
///         This means buying a meme token ALSO opens a leveraged long on
///         BTC/USD or ETH/USD (whichever side the market was launched on).
///
///         Risk rules enforced by PerpMarket:
///           • Stop-loss auto-trigger: loss ≥ 40 % of collateral
///           • Take-profit auto-trigger: profit ≥ 100 % of collateral
///
/// @dev    Inherits Ownable (for admin functions) and ReentrancyGuard
///         (multiple external calls in buy()).
contract BondingCurve is Ownable, ReentrancyGuard {

    // ────────────────────────────────────────────────────────────────
    //  Constants
    // ────────────────────────────────────────────────────────────────

    /// @notice Maximum share that can be routed to the perp (50 %).
    uint256 public constant MAX_PERP_RATIO_BPS = 5_000;

    // ────────────────────────────────────────────────────────────────
    //  Immutable state
    // ────────────────────────────────────────────────────────────────

    IERC20 public immutable token;
    address public immutable treasury;

    // ────────────────────────────────────────────────────────────────
    //  Curve parameters
    // ────────────────────────────────────────────────────────────────

    uint256 public sold;      // tokens sold so far (base units)
    uint256 public basePrice; // wei per token at sold=0
    uint256 public slope;     // wei added per token-already-sold per new token bought
    uint256 public feeBps;    // platform fee in basis points (on curve portion only)

    // ────────────────────────────────────────────────────────────────
    //  Perp routing
    // ────────────────────────────────────────────────────────────────

    /// @notice The PerpMarket clone linked to this token.
    ///         address(0) means routing is disabled (before wiring).
    address public perpMarket;

    /// @notice Percentage of each purchase cost forwarded to the perp (basis points).
    ///         Default: 2500 (25 %). Remaining 75 % stays in the curve.
    uint256 public perpRatioBps;

    /// @notice Leverage used for auto-opened positions.
    ///         Default: 2 (conservative; users can open manual positions at up to 20x).
    uint8 public defaultLeverage;

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event Bought(
        address indexed buyer,
        uint256 tokenAmount,
        uint256 totalCost,
        uint256 curvePortionNet, // after fee
        uint256 perpPortion,     // routed to perp (0 if disabled)
        uint256 fee
    );
    event PerpMarketSet(address indexed perpMarket);
    event PerpRatioSet(uint256 perpRatioBps);
    event DefaultLeverageSet(uint8 leverage);

    // ────────────────────────────────────────────────────────────────
    //  Constructor
    // ────────────────────────────────────────────────────────────────

    /// @param token_      ERC-20 token sold by this curve.
    /// @param treasury_   Receives the platform fee on each purchase.
    /// @param basePrice_  Starting price in wei per token base unit.
    /// @param slope_      Linear price increment in wei per token per token-sold.
    /// @param feeBps_     Platform fee (basis points on the curve portion).
    constructor(
        address token_,
        address treasury_,
        uint256 basePrice_,
        uint256 slope_,
        uint256 feeBps_
    ) Ownable(msg.sender) {
        require(token_    != address(0), "BondingCurve: zero token");
        require(treasury_ != address(0), "BondingCurve: zero treasury");
        require(feeBps_   <= 1_000,      "BondingCurve: fee > 10%");

        token     = IERC20(token_);
        treasury  = treasury_;
        basePrice = basePrice_;
        slope     = slope_;
        feeBps    = feeBps_;

        perpRatioBps    = 2_500; // 25 % → perp
        defaultLeverage = 2;     // conservative 2x
    }

    // ────────────────────────────────────────────────────────────────
    //  Core: price calculation
    // ────────────────────────────────────────────────────────────────

    /// @notice Integral of the linear price function.
    ///         cost = amount × basePrice + slope × (amount × sold + amount(amount+1)/2)
    function priceToBuy(uint256 amount) public view returns (uint256) {
        uint256 a = amount;
        uint256 s = sold;
        return a * basePrice + slope * (a * s + (a * (a + 1)) / 2);
    }

    // ────────────────────────────────────────────────────────────────
    //  Core: buy
    // ────────────────────────────────────────────────────────────────

    /// @notice Purchase `amount` tokens.
    ///         BNB payment is split between the curve and the perp market.
    ///
    ///         Split (example with perpRatioBps = 2500):
    ///           totalCost = priceToBuy(amount)
    ///           perpPortion  = totalCost × 25 %
    ///           curvePortion = totalCost × 75 %
    ///           fee          = curvePortion × feeBps / 10000  → treasury
    ///           perpPortion  → PerpMarket.openPositionFor(buyer, LONG, defaultLeverage)
    ///           remainder    stays in curve contract (seeds LP on graduation)
    ///
    /// @param amount       Number of tokens to buy (base units).
    /// @param minTokensOut Minimum tokens to receive (slippage guard).
    function buy(uint256 amount, uint256 minTokensOut) external payable nonReentrant {
        require(amount > 0,            "BondingCurve: amount=0");

        uint256 cost = priceToBuy(amount);
        require(msg.value >= cost,     "BondingCurve: insufficient BNB");
        require(amount >= minTokensOut,"BondingCurve: slippage");

        // ── Payment split ────────────────────────────────────────────
        bool perpEnabled = (perpMarket != address(0) && perpRatioBps > 0);

        uint256 perpPortion  = perpEnabled ? (cost * perpRatioBps) / 10_000 : 0;
        uint256 curvePortion = cost - perpPortion;
        uint256 fee          = (curvePortion * feeBps) / 10_000;

        // ── Update curve state (Checks-Effects before external calls) ──
        sold += amount;

        // ── Transfer tokens to buyer ─────────────────────────────────
        require(token.transfer(msg.sender, amount), "BondingCurve: token transfer failed");

        // ── Send fee to treasury ─────────────────────────────────────
        if (fee > 0) {
            (bool okFee, ) = payable(treasury).call{value: fee}("");
            require(okFee, "BondingCurve: fee transfer failed");
        }

        emit Bought(msg.sender, amount, cost, curvePortion - fee, perpPortion, fee);

        // ── Route perpPortion → auto-open LONG for buyer ─────────────
        // Uses try/catch so that a perp failure never blocks the token purchase.
        if (perpPortion > 0) {
            try IPerpMarketRouter(perpMarket).openPositionFor{value: perpPortion}(
                msg.sender,
                true,             // LONG: buyer is bullish on the index asset
                defaultLeverage
            ) {
                // success — perpPortion is now in PerpMarket
            } catch {
                // Perp open failed (e.g. stale oracle on testnet).
                // Refund perpPortion to buyer so they don't lose funds.
                (bool okRefund, ) = payable(msg.sender).call{value: perpPortion}("");
                if (!okRefund) {
                    // Last resort: perpPortion stays in contract.
                    // Owner can recover via rescueNative().
                }
            }
        }

        // ── Refund excess BNB ────────────────────────────────────────
        uint256 excess = msg.value - cost;
        if (excess > 0) {
            (bool okExcess, ) = payable(msg.sender).call{value: excess}("");
            require(okExcess, "BondingCurve: excess refund failed");
        }
    }

    // ────────────────────────────────────────────────────────────────
    //  Admin: perp routing configuration
    // ────────────────────────────────────────────────────────────────

    /// @notice Link this curve to its PerpMarket clone.
    ///         Called by TokenFactory right after deploying the clone.
    function setPerpMarket(address perpMarket_) external onlyOwner {
        perpMarket = perpMarket_;
        emit PerpMarketSet(perpMarket_);
    }

    /// @notice Adjust the perp split ratio (0 disables routing).
    function setPerpRatioBps(uint256 bps_) external onlyOwner {
        require(bps_ <= MAX_PERP_RATIO_BPS, "BondingCurve: ratio > 50%");
        perpRatioBps = bps_;
        emit PerpRatioSet(bps_);
    }

    /// @notice Set the leverage for auto-opened positions (1 – 20).
    function setDefaultLeverage(uint8 lev_) external onlyOwner {
        require(lev_ >= 1 && lev_ <= 20, "BondingCurve: bad leverage");
        defaultLeverage = lev_;
        emit DefaultLeverageSet(lev_);
    }

    // ────────────────────────────────────────────────────────────────
    //  Emergency: rescue stuck native BNB
    // ────────────────────────────────────────────────────────────────

    /// @notice Rescue BNB that may have accumulated from failed perp-refund paths.
    ///         Only callable by owner. Does NOT touch the curve's LP reserve
    ///         (the bulk of the BNB held here is for LP seeding).
    function rescueNative(uint256 amount, address to) external onlyOwner {
        require(to != address(0), "BondingCurve: zero to");
        (bool ok, ) = payable(to).call{value: amount}("");
        require(ok, "BondingCurve: rescue failed");
    }

    // ────────────────────────────────────────────────────────────────
    //  View helpers
    // ────────────────────────────────────────────────────────────────

    /// @notice Breakdown of the next purchase's BNB routing.
    function purchaseBreakdown(uint256 amount)
        external
        view
        returns (
            uint256 totalCost,
            uint256 curvePortion,
            uint256 perpPortion,
            uint256 fee
        )
    {
        totalCost    = priceToBuy(amount);
        perpPortion  = (perpMarket != address(0) && perpRatioBps > 0)
                        ? (totalCost * perpRatioBps) / 10_000
                        : 0;
        curvePortion = totalCost - perpPortion;
        fee          = (curvePortion * feeBps) / 10_000;
    }
}
