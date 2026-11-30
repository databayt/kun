// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

/// @title Ledger
/// @notice Records, once a month, the root of that month's proof lines and their total.
/// @dev The off-chain script `.claude/scripts/ledger.mjs close` builds the root. Each proof
/// line is a hash-chained record of one accepted task. A leaf is sha256(0x00 || the line's
/// canonical bytes). The tree is the one `verify` replays below: a parent is
/// sha256(0x01 || the two children as 32-byte values, the smaller first), and an odd node is
/// carried up unchanged. The two prefix bytes keep a leaf and an inner node apart.
///
/// This contract holds no money and cannot receive any: it has no payable function and no
/// receive or fallback, so a plain transfer is refused. It stores no contributor address and no
/// per-person figure, only a root and a total per month. It has no proxy, no delegatecall and
/// no selfdestruct. The owner is meant to be a multi-signature wallet; the contract only knows
/// an address.
contract Ledger {
    /// @notice What is kept for one closed month.
    struct MonthRecord {
        bytes32 root; // Merkle root of the month's proof lines; never zero once closed
        uint256 totalUnits; // the month's points in milli-points (1 point = 1000 units)
        uint32 lines; // how many proof lines the root covers
        uint64 closedAt; // block timestamp of the close
    }

    /// @notice The first month that can be closed (January 2026).
    uint32 public constant FIRST_MONTH = 202601;

    /// @notice The address that may close months.
    address public owner;
    /// @notice The address that has been offered ownership and has not yet accepted it.
    address public pendingOwner;

    /// @notice The record of a month, keyed by year and month as YYYYMM (e.g. 202611).
    /// @dev A month that was never closed reads as all zeros; its root is zero.
    mapping(uint32 => MonthRecord) public months;

    /// @notice A month was closed. It can never be closed again or changed.
    event MonthClosed(uint32 indexed yyyymm, bytes32 root, uint256 totalUnits, uint32 lines);
    /// @notice The owner offered ownership to a new address.
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    /// @notice Ownership moved to a new address.
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error NotPendingOwner();
    error ZeroAddress();
    error BadMonth();
    error ZeroRoot();
    error AlreadyClosed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param initialOwner The first owner. Must not be the zero address.
    constructor(address initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
        emit OwnershipTransferred(address(0), initialOwner);
    }

    /// @notice Close a month: store its root, total and line count. Only once per month.
    /// @param yyyymm The month as a number, e.g. 202611. Month 1 to 12, not before 202601.
    /// @param root The Merkle root of the month's proof lines. Must not be zero.
    /// @param totalUnits The month's total in milli-points.
    /// @param lines How many proof lines the root covers.
    function closeMonth(uint32 yyyymm, bytes32 root, uint256 totalUnits, uint32 lines) external onlyOwner {
        uint32 month = yyyymm % 100;
        if (yyyymm < FIRST_MONTH || month == 0 || month > 12) revert BadMonth();
        if (root == bytes32(0)) revert ZeroRoot();
        if (months[yyyymm].root != bytes32(0)) revert AlreadyClosed();
        months[yyyymm] = MonthRecord(root, totalUnits, lines, uint64(block.timestamp));
        emit MonthClosed(yyyymm, root, totalUnits, lines);
    }

    /// @notice Whether a month has been closed.
    function isClosed(uint32 yyyymm) external view returns (bool) {
        return months[yyyymm].root != bytes32(0);
    }

    /// @notice Check that a proof line (given as its leaf) is part of a closed month.
    /// @param yyyymm The month.
    /// @param leaf sha256(0x00 || the proof line's canonical bytes), as ledger.mjs `leafOf` gives it.
    /// @param proof The sibling values from the leaf up to the root, as ledger.mjs builds them.
    /// @return True if the proof leads from the leaf to the month's stored root. False for a
    /// month that is not closed.
    function verify(uint32 yyyymm, bytes32 leaf, bytes32[] calldata proof) external view returns (bool) {
        bytes32 root = months[yyyymm].root;
        if (root == bytes32(0)) return false;
        bytes32 h = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 p = proof[i];
            // The smaller value goes first, so the proof needs no left/right flags.
            h = h <= p ? sha256(abi.encodePacked(bytes1(0x01), h, p)) : sha256(abi.encodePacked(bytes1(0x01), p, h));
        }
        return h == root;
    }

    /// @notice Offer ownership to another address. It moves only when that address accepts.
    /// @param newOwner The address to offer ownership to. Must not be zero.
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
}
