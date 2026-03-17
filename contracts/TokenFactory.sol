// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Token} from "./Token.sol";
import {BondingCurve} from "./BondingCurve.sol";

/// @dev Minimal interface needed to call PerpMarketFactory.createMarket from here.
interface IPerpMarketFactory {
    function createMarket(address token, bool isBTCSide) external returns (address market);
}

/// @title  TokenFactory — PolkaPad Token & Perp Launch Factory
/// @notice Two ways to launch:
///
///   1. `createToken`        — bare ERC-20 (legacy flow, unchanged).
///   2. `createMemeWithPerp` — ERC-20 + BondingCurve + PerpMarket in one tx.
///
///         The perp market is created on either the BTC-side (WBTC collateral)
///         or ETH-side (WETH collateral) depending on the `isBTCSide` flag.
contract TokenFactory {

    // ────────────────────────────────────────────────────────────────
    //  State
    // ────────────────────────────────────────────────────────────────

    /// @notice Address of the deployed PerpMarketFactory (set once by owner).
    address public perpFactory;

    /// @notice Owner / admin of this factory (set to deployer at construction).
    address public owner;

    // Bonding-curve defaults (can be adjusted by owner)
    uint256 public defaultBasePrice = 0.000001 ether; // 1e12 wei per token
    uint256 public defaultSlope     = 0.0000000001 ether; // tiny linear increment
    uint256 public defaultFeeBps    = 100; // 1 % platform fee

    // ────────────────────────────────────────────────────────────────
    //  Events
    // ────────────────────────────────────────────────────────────────

    event TokenCreated(address indexed token, address indexed creator);

    event MemeWithPerpCreated(
        address indexed token,
        address indexed bondingCurve,
        address indexed perpMarket,
        address creator,
        bool    isBTCSide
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
    //  Legacy: plain token creation (unchanged from original)
    // ────────────────────────────────────────────────────────────────

    /// @notice Deploy a bare ERC-20 token (no bonding curve, no perp market).
    function createToken(
        string calldata name_,
        string calldata symbol_,
        uint8 decimals_,
        uint256 totalSupply_
    ) external returns (address token) {
        Token t = new Token(name_, symbol_, totalSupply_ * (10 ** uint256(decimals_)), msg.sender);
        token = address(t);
        emit TokenCreated(token, msg.sender);
    }

    // ────────────────────────────────────────────────────────────────
    //  New: full meme + perp launch in one transaction
    // ────────────────────────────────────────────────────────────────

    /// @notice Launch a meme token with:
    ///           • ERC-20 deployed and minted to the bonding-curve contract
    ///           • BondingCurve deployed (linear price, BNB payments)
    ///           • PerpMarket clone deployed via PerpMarketFactory
    ///
    /// @param name_        Token name (e.g. "Doge2").
    /// @param symbol_      Token symbol (e.g. "DOGE2").
    /// @param totalSupply_ Token supply in whole units (will be scaled by 18 decimals).
    /// @param isBTCSide    true → BTC-collateral perp market, false → ETH-collateral.
    /// @param treasury_    Address that receives the bonding-curve purchase fee.
    ///
    /// @return token        Address of the new ERC-20.
    /// @return bondingCurve Address of the new BondingCurve.
    /// @return perpMarket   Address of the new PerpMarket clone.
    function createMemeWithPerp(
        string calldata name_,
        string calldata symbol_,
        uint256 totalSupply_,
        bool isBTCSide,
        address treasury_
    )
        external
        returns (
            address token,
            address bondingCurve,
            address perpMarket
        )
    {
        require(perpFactory != address(0), "TokenFactory: perpFactory not set");
        require(treasury_ != address(0),  "TokenFactory: zero treasury");

        // 1. Compute actual supply (18 decimals)
        uint256 scaledSupply = totalSupply_ * 1e18;

        // 2. Deploy token — mint entire supply to THIS contract first so the
        //    BondingCurve can be funded immediately after deployment.
        Token t = new Token(name_, symbol_, scaledSupply, address(this));
        token = address(t);

        // 3. Deploy BondingCurve — treasury collects the platform fee on every buy.
        BondingCurve bc = new BondingCurve(
            token,
            treasury_,
            defaultBasePrice,
            defaultSlope,
            defaultFeeBps
        );
        bondingCurve = address(bc);

        // 4. Transfer full supply to the bonding curve so buyers can receive tokens.
        require(
            t.transfer(bondingCurve, scaledSupply),
            "TokenFactory: supply transfer failed"
        );

        // 5. Create the perp market clone (factory grants MARKET_ROLE on vault).
        perpMarket = IPerpMarketFactory(perpFactory).createMarket(token, isBTCSide);

        emit TokenCreated(token, msg.sender);
        emit MemeWithPerpCreated(token, bondingCurve, perpMarket, msg.sender, isBTCSide);
    }

    // ────────────────────────────────────────────────────────────────
    //  Admin
    // ────────────────────────────────────────────────────────────────

    /// @notice Set the PerpMarketFactory address (called once after deployment).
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

    /// @notice Transfer ownership of the factory.
    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "TokenFactory: zero owner");
        owner = newOwner;
    }
}
