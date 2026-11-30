// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

import {Owned} from "./lib/Owned.sol";
import {Merkle} from "./lib/Merkle.sol";

interface ILedger {
    function months(uint32 yyyymm)
        external
        view
        returns (bytes32 root, uint256 totalUnits, uint32 lines, uint64 closedAt);
}

/// @title Points
/// @notice A contributor's contribution units (CU, in milli-points: 1 point = 1000 units) as a
/// balance that cannot be transferred. It can only be claimed, once per month, with a proof.
/// @dev There is no transfer, approve or any function that moves a balance between holders except
/// the owner's `rebind` of a lost wallet. A month is claimable only after `Ledger` closed it and
/// the owner set that month's claim root here.
///
/// Why a second root: the root in `Ledger` covers the month's proof lines (one per task, naming
/// GitHub logins, no wallet). A person's month is the sum over several lines and a login is not an
/// address, so no single `Ledger` leaf can prove "this wallet earned this many units". The claim
/// root is a second tree over one leaf per contributor, `Merkle.claimLeaf(month, wallet, units)`,
/// built off-chain from the same lines. What ties it to `Ledger` on-chain is the total: the units
/// claimed for a month can never exceed the total `Ledger` recorded, whatever the claim tree holds.
/// The multi-signature owners sign the claim root after checking it against the lines.
contract Points is Owned {
    /// @notice The `Ledger` this contract reads months from. Set once at deploy.
    ILedger public immutable ledger;

    /// @notice The month's claim-tree root; zero until the owner sets it. Set once, never changed.
    mapping(uint32 => bytes32) public claimRoot;
    /// @notice Units claimed so far from a month. Never above the month's `Ledger` total.
    mapping(uint32 => uint256) public claimedUnits;
    /// @notice Whether a leaf's account has claimed a month. Keyed by the account in the leaf, not by who holds it now.
    mapping(uint32 => mapping(address => bool)) public claimed;
    /// @notice A holder's claimed units, summed over months. Not transferable.
    mapping(address => uint256) public balanceOf;
    /// @notice All claimed units.
    uint256 public totalSupply;

    /// @notice The wallet a rebound wallet moved to; zero if it has not been rebound.
    mapping(address => address) public successor;
    /// @dev A wallet that has been the source or target of a rebind can be neither again as a target.
    mapping(address => bool) private _used;
    mapping(address => uint8) private _hops;

    /// @notice A wallet may be rebound at most this many times in a row (lost, lost again...).
    uint8 public constant MAX_HOPS = 8;

    event ClaimRootSet(uint32 indexed yyyymm, bytes32 root, uint256 totalUnits);
    event Claimed(uint32 indexed yyyymm, address indexed account, address indexed holder, uint256 units);
    event Rebound(address indexed from, address indexed to, uint256 balanceMoved);

    error MonthNotClosed();
    error ZeroRoot();
    error RootAlreadySet();
    error NoClaimRoot();
    error AlreadyClaimed();
    error NotHolder();
    error BadProof();
    error ExceedsMonthTotal();
    error ZeroUnits();
    error SameAddress();
    error AlreadyRebound();
    error TargetInUse();
    error TooManyRebinds();

    constructor(address initialOwner, address ledgerAddress) Owned(initialOwner) {
        if (ledgerAddress == address(0)) revert ZeroAddress();
        ledger = ILedger(ledgerAddress);
    }

    /// @notice The month's total units as `Ledger` recorded them; zero if the month is not closed.
    function monthTotal(uint32 yyyymm) public view returns (uint256 totalUnits) {
        (, totalUnits,,) = ledger.months(yyyymm);
    }

    /// @notice Set a closed month's claim root. Owner only, once per month.
    function setClaimRoot(uint32 yyyymm, bytes32 root) external onlyOwner {
        if (root == bytes32(0)) revert ZeroRoot();
        (bytes32 ledgerRoot, uint256 totalUnits,,) = ledger.months(yyyymm);
        if (ledgerRoot == bytes32(0)) revert MonthNotClosed();
        if (claimRoot[yyyymm] != bytes32(0)) revert RootAlreadySet();
        claimRoot[yyyymm] = root;
        emit ClaimRootSet(yyyymm, root, totalUnits);
    }

    /// @notice Whether (month, account, units) is a leaf of the month's claim tree. False if no root is set.
    function verifyClaim(uint32 yyyymm, address account, uint256 units, bytes32[] calldata proof)
        public
        view
        returns (bool)
    {
        bytes32 root = claimRoot[yyyymm];
        if (root == bytes32(0)) return false;
        return Merkle.verify(root, Merkle.claimLeaf(yyyymm, account, units), proof);
    }

    /// @notice Who may act for the account in a leaf: the account itself, or the wallet it was rebound to.
    function holderOf(address account) public view returns (address holder) {
        holder = account;
        address next = successor[holder];
        while (next != address(0)) {
            holder = next;
            next = successor[holder];
        }
    }

    /// @notice Claim a month's units for the account named in a leaf. Once per leaf.
    /// @dev The caller must be that account's holder. The balance goes to the caller.
    function claim(uint32 yyyymm, address account, uint256 units, bytes32[] calldata proof) external whenNotPaused {
        if (claimRoot[yyyymm] == bytes32(0)) revert NoClaimRoot();
        if (msg.sender != holderOf(account)) revert NotHolder();
        if (claimed[yyyymm][account]) revert AlreadyClaimed();
        if (units == 0) revert ZeroUnits();
        if (!verifyClaim(yyyymm, account, units, proof)) revert BadProof();
        uint256 after_ = claimedUnits[yyyymm] + units;
        if (after_ > monthTotal(yyyymm)) revert ExceedsMonthTotal();
        claimed[yyyymm][account] = true;
        claimedUnits[yyyymm] = after_;
        balanceOf[msg.sender] += units;
        totalSupply += units;
        emit Claimed(yyyymm, account, msg.sender, units);
    }

    /// @notice Move a lost wallet to a new one: its balance, and its right to claim every month it
    /// is named in, past or future. Owner only.
    /// @dev "Claim status" needs no copy: it is keyed by the account in the leaf, so a month already
    /// claimed stays claimed and cannot be claimed again by the new wallet. `from` stops being able
    /// to claim. `to` must never have been in a rebind (so chains cannot loop) and may hold nothing.
    function rebind(address from, address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        if (from == to) revert SameAddress();
        if (successor[from] != address(0)) revert AlreadyRebound();
        if (_used[to] || balanceOf[to] != 0) revert TargetInUse();
        uint8 hops = _hops[from] + 1;
        if (hops > MAX_HOPS) revert TooManyRebinds();
        _hops[to] = hops;
        _used[from] = true;
        _used[to] = true;
        successor[from] = to;
        uint256 moved = balanceOf[from];
        if (moved != 0) {
            balanceOf[from] = 0;
            balanceOf[to] = moved;
        }
        emit Rebound(from, to, moved);
    }
}
