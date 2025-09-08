// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Placeholder migrator. Integrate PancakeSwap Router to add liquidity and optionally burn LP.
contract LiquidityMigrator is Ownable {
    address public router; // PancakeSwap v2 router address
    address public lpRecipient; // set to burn address if burning

    constructor(address owner_, address router_, address lpRecipient_) Ownable(owner_) {
        router = router_;
        lpRecipient = lpRecipient_;
    }

    function setRouter(address router_) external onlyOwner {
        router = router_;
    }

    function setLpRecipient(address lpRecipient_) external onlyOwner {
        lpRecipient = lpRecipient_;
    }

    // addLiquidityETH(token, tokenAmount, minToken, minETH, to, deadline)
    // will be wired once router is configured
}


