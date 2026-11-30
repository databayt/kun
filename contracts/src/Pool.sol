// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

import {Treasury} from "./Treasury.sol";

/// @title Pool
/// @notice The Community Pool: 5% of revenue (see content/docs/mathematics.mdx). Open infrastructure,
/// scholarships, emergencies. The 5% is decided and paid in by the owners off-chain; the contract
/// only holds, caps, pauses and lets the owner spend.
contract Pool is Treasury {
    constructor(address initialOwner, address asset, uint256 initialCap) Treasury(initialOwner, asset, initialCap) {}
}
