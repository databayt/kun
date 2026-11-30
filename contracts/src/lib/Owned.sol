// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

/// @title Owned
/// @notice One owner, moved in two steps, and a pause switch. The same controls `Ledger` has.
/// @dev The owner is meant to be a multi-signature wallet; the contract only knows an address.
/// There is no proxy, no delegatecall and no selfdestruct anywhere in this folder.
abstract contract Owned {
    /// @notice The address that runs the owner-only functions.
    address public owner;
    /// @notice The address that has been offered ownership and has not yet accepted it.
    address public pendingOwner;
    /// @notice While true, everything that moves money or points is refused.
    bool public paused;

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event Paused(address indexed by);
    event Unpaused(address indexed by);

    error NotOwner();
    error NotPendingOwner();
    error ZeroAddress();
    error IsPaused();
    error NotPaused();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert IsPaused();
        _;
    }

    constructor(address initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
        emit OwnershipTransferred(address(0), initialOwner);
    }

    /// @notice Offer ownership to another address. It moves only when that address accepts.
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    /// @notice Accept an offered ownership. Only the offered address can call this.
    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address previous = owner;
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnershipTransferred(previous, msg.sender);
    }

    /// @notice Stop deposits, spends, funding and claims. Owner actions that move no money still work.
    function pause() external onlyOwner {
        if (paused) revert IsPaused();
        paused = true;
        emit Paused(msg.sender);
    }

    /// @notice Lift the pause.
    function unpause() external onlyOwner {
        if (!paused) revert NotPaused();
        paused = false;
        emit Unpaused(msg.sender);
    }
}
