// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Token} from "./Token.sol";

contract TokenFactory {
    event TokenCreated(address indexed token, address indexed creator);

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
}


