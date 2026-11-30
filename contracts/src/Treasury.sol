// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

import {Owned} from "./lib/Owned.sol";
import {IERC20, Token} from "./lib/Token.sol";

/// @title Treasury
/// @notice Holds one ERC-20 stable asset. Anyone may deposit, up to a cap; only the owner spends.
/// @dev The shared base of `Pool` and `NeedsFund`. The cap bounds what the contract holds (its
/// token balance after the deposit), so a bug can cost at most the cap. A token sent straight to
/// the address bypasses the cap check but is still only spendable by the owner. No native currency:
/// there is no payable function, no receive and no fallback.
abstract contract Treasury is Owned {
    /// @notice The asset held. Set once at deploy.
    address public immutable token;
    /// @notice The most the contract may hold, in the token's smallest unit. Only the owner changes it.
    uint256 public cap;

    event Deposited(address indexed from, uint256 amount);
    event Spent(address indexed to, uint256 amount);
    event CapChanged(uint256 previousCap, uint256 newCap);

    error ZeroAmount();
    error NotAContract();
    error CapExceeded();

    constructor(address initialOwner, address asset, uint256 initialCap) Owned(initialOwner) {
        if (asset == address(0)) revert ZeroAddress();
        if (asset.code.length == 0) revert NotAContract();
        token = asset;
        cap = initialCap;
        emit CapChanged(0, initialCap);
    }

    /// @notice What the contract holds now.
    function held() public view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    /// @notice Give the contract funds. The caller must have approved this contract first.
    /// @dev Refused if the balance after the deposit would be above the cap.
    function deposit(uint256 amount) external whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        Token.pull(token, msg.sender, address(this), amount);
        if (held() > cap) revert CapExceeded();
        emit Deposited(msg.sender, amount);
    }

    /// @notice Pay out of the treasury. Owner only.
    function spend(address to, uint256 amount) external onlyOwner whenNotPaused {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        Token.push(token, to, amount);
        emit Spent(to, amount);
    }

    /// @notice Set the deposit cap. Owner only; it may go up or down (below the balance it just refuses deposits).
    function setCap(uint256 newCap) external onlyOwner {
        emit CapChanged(cap, newCap);
        cap = newCap;
    }
}
