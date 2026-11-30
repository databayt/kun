// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

import {Owned} from "./lib/Owned.sol";
import {IERC20, Token} from "./lib/Token.sol";

interface IPoints {
    function monthTotal(uint32 yyyymm) external view returns (uint256);
    function claimRoot(uint32 yyyymm) external view returns (bytes32);
    function verifyClaim(uint32 yyyymm, address account, uint256 units, bytes32[] calldata proof)
        external
        view
        returns (bool);
    function holderOf(address account) external view returns (address);
}

/// @title Payout
/// @notice The monthly score-shared money: each month the owner funds an amount, and a contributor
/// claims amount * theirUnits / monthTotalUnits, proven against that month's claim root.
/// @dev Rounding: integer division, rounded down. The contributors' shares of a month sum to at
/// most the funded amount, so the contract can never owe more than it was given; the leftover
/// (under one smallest unit per contributor, plus anything never claimed) stays in the contract.
/// A month is funded once, so a share never changes after anyone has claimed.
contract Payout is Owned {
    /// @notice The stable asset paid out. Set once at deploy.
    address public immutable token;
    /// @notice Where claim proofs and months come from. Set once at deploy.
    IPoints public immutable points;
    /// @notice The most the contract may hold, in the token's smallest unit. Only the owner changes it.
    uint256 public cap;

    /// @notice What the owner put in for a month; zero until funded.
    mapping(uint32 => uint256) public funded;
    /// @notice Paid out so far for a month.
    mapping(uint32 => uint256) public paidOut;
    /// @notice Units paid so far for a month. Never above the month's total.
    mapping(uint32 => uint256) public paidUnits;
    mapping(uint32 => mapping(address => bool)) public claimed;

    event Funded(uint32 indexed yyyymm, uint256 amount);
    event PaidOut(uint32 indexed yyyymm, address indexed account, address indexed to, uint256 units, uint256 amount);
    event CapChanged(uint256 previousCap, uint256 newCap);

    error NotAContract();
    error ZeroAmount();
    error NoClaimRoot();
    error AlreadyFunded();
    error NotFunded();
    error CapExceeded();
    error NotHolder();
    error AlreadyClaimed();
    error BadProof();
    error ExceedsMonthTotal();
    error NothingToPay();

    constructor(address initialOwner, address asset, address pointsAddress, uint256 initialCap) Owned(initialOwner) {
        if (asset == address(0) || pointsAddress == address(0)) revert ZeroAddress();
        if (asset.code.length == 0) revert NotAContract();
        token = asset;
        points = IPoints(pointsAddress);
        cap = initialCap;
        emit CapChanged(0, initialCap);
    }

    /// @notice What the contract holds now.
    function held() public view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    /// @notice Fund a month, once. Owner only; the owner must have approved this contract first.
    /// @dev The month needs a claim root in `Points`, so nobody funds a month nobody can claim.
    function fund(uint32 yyyymm, uint256 amount) external onlyOwner whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        if (points.claimRoot(yyyymm) == bytes32(0)) revert NoClaimRoot();
        if (funded[yyyymm] != 0) revert AlreadyFunded();
        funded[yyyymm] = amount;
        Token.pull(token, msg.sender, address(this), amount);
        if (held() > cap) revert CapExceeded();
        emit Funded(yyyymm, amount);
    }

    /// @notice What a leaf's units are worth in a funded month: floor(funded * units / monthTotal).
    function shareOf(uint32 yyyymm, uint256 units) public view returns (uint256) {
        uint256 total = points.monthTotal(yyyymm);
        if (total == 0) return 0;
        return funded[yyyymm] * units / total;
    }

    /// @notice Claim a month's money for the account named in a leaf. Once per leaf; paid to the caller.
    function claim(uint32 yyyymm, address account, uint256 units, bytes32[] calldata proof) external whenNotPaused {
        if (funded[yyyymm] == 0) revert NotFunded();
        if (msg.sender != points.holderOf(account)) revert NotHolder();
        if (claimed[yyyymm][account]) revert AlreadyClaimed();
        if (!points.verifyClaim(yyyymm, account, units, proof)) revert BadProof();
        uint256 unitsAfter = paidUnits[yyyymm] + units;
        if (unitsAfter > points.monthTotal(yyyymm)) revert ExceedsMonthTotal();
        uint256 amount = shareOf(yyyymm, units);
        if (amount == 0) revert NothingToPay();
        claimed[yyyymm][account] = true;
        paidUnits[yyyymm] = unitsAfter;
        paidOut[yyyymm] += amount;
        Token.push(token, msg.sender, amount);
        emit PaidOut(yyyymm, account, msg.sender, units, amount);
    }

    /// @notice Set the cap on what the contract holds. Owner only.
    function setCap(uint256 newCap) external onlyOwner {
        emit CapChanged(cap, newCap);
        cap = newCap;
    }
}
