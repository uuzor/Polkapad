// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Minimal linear bonding curve: price grows with sold amount
contract BondingCurve is Ownable {
    IERC20 public immutable token;
    address public immutable treasury;

    uint256 public sold; // tokens sold (base units)
    uint256 public basePrice; // wei per token base
    uint256 public slope; // wei per token increment per token sold
    uint256 public feeBps; // fee to treasury on purchases (in basis points)

    event Bought(address indexed buyer, uint256 amount, uint256 paid);

    constructor(
        address token_,
        address treasury_,
        uint256 basePrice_,
        uint256 slope_,
        uint256 feeBps_
    ) Ownable(msg.sender) {
        token = IERC20(token_);
        treasury = treasury_;
        basePrice = basePrice_;
        slope = slope_;
        feeBps = feeBps_;
    }

    function priceToBuy(uint256 amount) public view returns (uint256) {
        // Integral of linear price: sum(base + slope*(sold+i)) for i in [1..amount]
        // = amount*base + slope*(amount*sold + amount*(amount+1)/2)
        uint256 a = amount;
        uint256 s = sold;
        uint256 linear = a * basePrice;
        uint256 slopePart = slope * (a * s + (a * (a + 1)) / 2);
        return linear + slopePart;
    }

    function buy(uint256 amount, uint256 minTokensOut) external payable {
        require(amount > 0, "amount=0");
        uint256 cost = priceToBuy(amount);
        require(msg.value >= cost, "insufficient BNB");

        uint256 fee = (cost * feeBps) / 10_000;
        (bool okFee, ) = payable(treasury).call{value: fee}("");
        require(okFee, "fee transfer failed");

        // remaining stays in contract to later seed LP via migrator
        sold += amount;
        require(token.transfer(msg.sender, amount), "token transfer failed");
        require(amount >= minTokensOut, "slippage");

        emit Bought(msg.sender, amount, cost);

        // refund any excess
        if (msg.value > cost) {
            (bool okRefund, ) = payable(msg.sender).call{value: msg.value - cost}("");
            require(okRefund, "refund failed");
        }
    }
}


