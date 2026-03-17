// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Token} from "./Token.sol";
import {BondingCurve} from "./BondingCurve.sol";

/// @dev Interface to PerpMarketFactory.createMarket.
interface IPerpMarketFactory {
    function createMarket(
        address memeToken,
        address bondingCurve,
        bool    isBTCSide
    ) external returns (address market);
}

/// @title  TokenFactory — PolkaPad Token & Perp Launch Factory
///
///  Two launch modes
///  ─────────────────────────────────────────────────────────────────────
///  1. createToken()          Plain ERC-20 (legacy, unchanged).
///
///  2. createMemeWithPerp()   Full PolkaPad launch in one transaction:
///       a. Deploy ERC-20 (Token.sol)  — minted to TokenFactory
///       b. Deploy BondingCurve        — owned by TokenFactory (temporarily)
///       c. Deploy PerpMarket clone    — via PerpMarketFactory.createMarket()
///       d. Wire: BondingCurve.setPerpMarket(perpMarket)
///       e. Transfer BondingCurve ownership to the creator (msg.sender)
///       f. Transfer full token supply to BondingCurve (seeds the sale)
///
///  After step (d), every call to BondingCurve.buy() will:
///       • Route perpRatioBps % (default 25 %) to PerpMarket.openPositionFor()
///         as BNB collateral → auto-opens a LONG position for the buyer
///       • Keep the rest in BondingCurve to seed PancakeSwap LP at graduation
///
///  The perpetual market is STANDALONE — users can also interact with
///  PerpMarket directly (depositCollateral / openPosition / closePosition).
///
contract TokenFactory {

    // ────────────────────────────────────────────────────────────────
    //  State
    // ────────────────────────────────────────────────────────────────

    address public owner;
    address public perpFactory;

    // Bonding-curve defaults applied to every new launch
    uint256 public defaultBasePrice = 0.000001 ether;       // 1e12 wei per token base unit
    uint256 public defaultSlope     = 0.0000000001 ether;   // tiny linear increment
    uint256 public defaultFeeBps    = 100;                   // 1 % to treasury

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event TokenCreated(address indexed token, address indexed creator);

    event MemeWithPerpCreated(
        address indexed token,
        address indexed bondingCurve,
        address indexed perpMarket,
        address creator,
        bool    isBTCSide,
        uint256 perpRatioBps,   // % of each buy routed to perp
        uint8   defaultLeverage // leverage used for auto-opened positions
    );

    event PerpFactorySet(address perpFactory);
    event DefaultsUpdated(uint256 basePrice, uint256 slope, uint256 feeBps);

    // ────────────────────────────────────────────────────────────────
    //  Modifiers
    // ────────────────────────────────────────────────────────────────

    modifier onlyOwner() {
        require(msg.sender == owner, "TokenFactory: not owner");
        _;
    }

    // ────────────────────────────────────────────────────────────────
    //  Constructor
    // ────────────────────────────────────────────────────────────────

    constructor() {
        owner = msg.sender;
    }

    // ────────────────────────────────────────────────────────────────
    //  Legacy: plain token (unchanged)
    // ────────────────────────────────────────────────────────────────

    function createToken(
        string calldata name_,
        string calldata symbol_,
        uint8  decimals_,
        uint256 totalSupply_
    ) external returns (address token) {
        Token t = new Token(
            name_,
            symbol_,
            totalSupply_ * (10 ** uint256(decimals_)),
            msg.sender
        );
        token = address(t);
        emit TokenCreated(token, msg.sender);
    }

    // ────────────────────────────────────────────────────────────────
    //  New: full meme + perp launch
    // ────────────────────────────────────────────────────────────────

    /// @notice Launch a meme token with a bonding curve AND a perpetual market
    ///         in one transaction.
    ///
    ///         After this call:
    ///           • Buyers call BondingCurve.buy()
    ///             → 75 % of their BNB buys tokens
    ///             → 25 % opens a LONG perp position for them automatically
    ///           • Anyone can also call PerpMarket.openPosition{value}(isLong, lev)
    ///             for manual trading
    ///
    /// @param name_        Token name.
    /// @param symbol_      Token symbol.
    /// @param totalSupply_ Total supply in whole units (18 decimals applied internally).
    /// @param isBTCSide    true → positions track BTC/USD, false → ETH/USD.
    /// @param treasury_    Receives the bonding-curve platform fee (1 % default).
    ///
    /// @return token        New ERC-20 address.
    /// @return bondingCurve New BondingCurve address (ownership transferred to caller).
    /// @return perpMarket   New PerpMarket clone address.
    function createMemeWithPerp(
        string calldata name_,
        string calldata symbol_,
        uint256 totalSupply_,
        bool    isBTCSide,
        address treasury_
    )
        external
        returns (
            address token,
            address bondingCurve,
            address perpMarket
        )
    {
        require(perpFactory  != address(0), "TokenFactory: perpFactory not set");
        require(treasury_    != address(0), "TokenFactory: zero treasury");
        require(totalSupply_ > 0,           "TokenFactory: zero supply");

        uint256 scaledSupply = totalSupply_ * 1e18;

        // ── Step 1: Deploy ERC-20 (minted to this contract temporarily) ──────
        Token t = new Token(name_, symbol_, scaledSupply, address(this));
        token = address(t);

        // ── Step 2: Deploy BondingCurve (this contract is initial owner) ─────
        // perpMarket is address(0) until step 4 — routing disabled during init.
        BondingCurve bc = new BondingCurve(
            token,
            treasury_,
            defaultBasePrice,
            defaultSlope,
            defaultFeeBps
        );
        bondingCurve = address(bc);

        // ── Step 3: Deploy PerpMarket clone via factory ───────────────────────
        // The clone's initialize() stores bondingCurve so that openPositionFor()
        // can only be called by bc.
        perpMarket = IPerpMarketFactory(perpFactory).createMarket(
            token,
            bondingCurve,
            isBTCSide
        );

        // ── Step 4: Wire BondingCurve → PerpMarket ────────────────────────────
        // TokenFactory owns bc (deployed it), so this succeeds.
        bc.setPerpMarket(perpMarket);

        // ── Step 5: Transfer BondingCurve ownership to creator ───────────────
        // Creator can later call setPerpRatioBps, setDefaultLeverage, etc.
        bc.transferOwnership(msg.sender);

        // ── Step 6: Fund BondingCurve with the full token supply ─────────────
        require(
            t.transfer(bondingCurve, scaledSupply),
            "TokenFactory: supply transfer failed"
        );

        emit TokenCreated(token, msg.sender);
        emit MemeWithPerpCreated(
            token,
            bondingCurve,
            perpMarket,
            msg.sender,
            isBTCSide,
            bc.perpRatioBps(),    // 2500 (25 %) by default
            bc.defaultLeverage()  // 2 by default
        );
    }

    // ────────────────────────────────────────────────────────────────
    //  Admin
    // ────────────────────────────────────────────────────────────────

    /// @notice Set the PerpMarketFactory (called once after deployment).
    function setPerpFactory(address perpFactory_) external onlyOwner {
        require(perpFactory_ != address(0), "TokenFactory: zero address");
        perpFactory = perpFactory_;
        emit PerpFactorySet(perpFactory_);
    }

    /// @notice Update bonding-curve defaults for future launches.
    function setDefaults(
        uint256 basePrice_,
        uint256 slope_,
        uint256 feeBps_
    ) external onlyOwner {
        require(feeBps_ <= 1_000, "TokenFactory: fee > 10%");
        defaultBasePrice = basePrice_;
        defaultSlope     = slope_;
        defaultFeeBps    = feeBps_;
        emit DefaultsUpdated(basePrice_, slope_, feeBps_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "TokenFactory: zero owner");
        owner = newOwner;
    }
}
