// SPDX-License-Identifier: SSPL-1.0
pragma solidity 0.8.39;

/// @title Merkle
/// @notice The tree rule of `Ledger` and `.claude/scripts/ledger.mjs`, for the per-contributor claim tree.
/// @dev leaf = sha256(0x00 || month || account || units); parent = sha256(0x01 || the two children,
/// the smaller first). The two prefix bytes keep a leaf and an inner node apart. An odd node is
/// carried up unchanged, so a proof simply has no sibling at that level.
library Merkle {
    /// @notice The leaf for one contributor's units in one month.
    /// @param yyyymm The month, e.g. 202611.
    /// @param account The wallet the claim names.
    /// @param units The contributor's whole units (milli-points) for that month.
    function claimLeaf(uint32 yyyymm, address account, uint256 units) internal pure returns (bytes32) {
        return sha256(abi.encodePacked(bytes1(0x00), yyyymm, account, units));
    }

    /// @notice Whether a proof leads from a leaf to a root.
    function verify(bytes32 root, bytes32 leaf, bytes32[] calldata proof) internal pure returns (bool) {
        bytes32 h = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 p = proof[i];
            h = h <= p ? sha256(abi.encodePacked(bytes1(0x01), h, p)) : sha256(abi.encodePacked(bytes1(0x01), p, h));
        }
        return h == root;
    }
}
