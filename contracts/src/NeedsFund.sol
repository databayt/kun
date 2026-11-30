// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

import {Treasury} from "./Treasury.sol";

/// @title NeedsFund
/// @notice The Needs Fund: 2.5% of net profit (see content/docs/mathematics.mdx). For contributors
/// in conflict zones, emergencies and newcomers below the floor. Same controls as `Pool`.
contract NeedsFund is Treasury {
    constructor(address initialOwner, address asset, uint256 initialCap) Treasury(initialOwner, asset, initialCap) {}
}
