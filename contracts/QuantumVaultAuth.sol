// SPDX-License-Identifier: LicenseRef-Safeth-Ministries
// Copyright (c) 2026 Safeth Ministries. All rights reserved.
pragma solidity ^0.8.24;

/**
 * @title QuantumVaultAuth
 * @notice Pure hash-based Post-Quantum Authentication using Winternitz One-Time Signatures
 *         (WOTS+, w = 16, 67 SHA-256 chains) inside an indexed Merkle Tree.
 * @dev Immune to Shor's algorithm (zero reliance on ECDSA / secp256k1 / elliptic curves).
 *      Maintains 128-bit post-quantum security under Grover's algorithm via 256-bit SHA-256
 *      and domain-separated chain steps.
 */
abstract contract QuantumVaultAuth {
    uint256 internal constant WOTS_W = 16;
    uint256 internal constant WOTS_MAX_STEP = 15;
    uint256 internal constant WOTS_LEN_1 = 64;
    uint256 internal constant WOTS_LEN_2 = 3;
    uint256 internal constant WOTS_TOTAL_LEN = 67;
    bytes4 internal constant PQ_DOMAIN_TAG = 0x50515631; // "PQV1"

    /// @notice Active Merkle root of unused WOTS+ public key leaves for each trader
    mapping(address => bytes32) public pqMerkleRoot;

    /// @notice Tracks spent one-time leaf indices per trader + root epoch to prevent key reuse
    mapping(address => mapping(uint256 => mapping(uint32 => bool))) public usedQuantumLeaf;

    /// @notice Epoch counter incremented whenever a user rotates their Merkle root
    mapping(address => uint256) public pqEpoch;

    /// @notice When true, standard ECDSA (secp256k1) orders/withdraws are blocked for this account
    mapping(address => bool) public quantumStrictMode;

    event QuantumRootRegistered(address indexed account, bytes32 indexed merkleRoot, uint256 epoch, bool strictMode);
    event QuantumLeafSpent(address indexed account, uint256 indexed epoch, uint32 indexed leafIndex);

    error QuantumRootNotSet();
    error QuantumLeafAlreadySpent();
    error InvalidQuantumSignature();
    error QuantumStrictModeActive();

    /**
     * @notice Registers an initial post-quantum Merkle root for msg.sender.
     * @param merkleRoot Root of the WOTS+ SHA-256 Merkle tree.
     * @param enableStrictMode If true, permanently locks this account to post-quantum auth for orders.
     */
    function registerQuantumRoot(bytes32 merkleRoot, bool enableStrictMode) external {
        if (merkleRoot == bytes32(0)) revert InvalidQuantumSignature();
        if (quantumStrictMode[msg.sender] && pqMerkleRoot[msg.sender] != bytes32(0)) {
            // Once strict mode is enabled with an active root, rotation MUST use rotateQuantumRoot
            // authorized by a valid WOTS+ signature from the current tree.
            revert QuantumStrictModeActive();
        }
        uint256 nextEpoch = pqEpoch[msg.sender] + 1;
        pqEpoch[msg.sender] = nextEpoch;
        pqMerkleRoot[msg.sender] = merkleRoot;
        if (enableStrictMode) {
            quantumStrictMode[msg.sender] = true;
        }
        emit QuantumRootRegistered(msg.sender, merkleRoot, nextEpoch, quantumStrictMode[msg.sender]);
    }

    /**
     * @notice Rotates to a fresh post-quantum Merkle root authorized by an unspent leaf in the current tree.
     */
    function rotateQuantumRoot(
        address account,
        bytes32 newMerkleRoot,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof
    ) external {
        if (newMerkleRoot == bytes32(0)) revert InvalidQuantumSignature();
        bytes32 rotateDigest = sha256(
            abi.encodePacked(
                "HASHDELTA_PQ_ROTATE",
                block.chainid,
                address(this),
                account,
                pqEpoch[account],
                newMerkleRoot
            )
        );
        _consumeQuantumSignature(account, rotateDigest, leafIndex, wotsSig, merkleProof);

        uint256 nextEpoch = pqEpoch[account] + 1;
        pqEpoch[account] = nextEpoch;
        pqMerkleRoot[account] = newMerkleRoot;
        emit QuantumRootRegistered(account, newMerkleRoot, nextEpoch, quantumStrictMode[account]);
    }

    /**
     * @notice Verifies a WOTS+ SHA-256 signature and Merkle proof, and immediately burns the leaf.
     */
    function _consumeQuantumSignature(
        address account,
        bytes32 digest,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof
    ) internal {
        bytes32 root = pqMerkleRoot[account];
        if (root == bytes32(0)) revert QuantumRootNotSet();

        uint256 epoch = pqEpoch[account];
        if (usedQuantumLeaf[account][epoch][leafIndex]) revert QuantumLeafAlreadySpent();

        // Burn leaf before heavy verification (strict state hygiene)
        usedQuantumLeaf[account][epoch][leafIndex] = true;

        bytes32 computedLeaf = _recoverWotsLeaf(digest, leafIndex, wotsSig);
        if (!_verifyIndexedMerkleProof(computedLeaf, leafIndex, merkleProof, root)) {
            revert InvalidQuantumSignature();
        }

        emit QuantumLeafSpent(account, epoch, leafIndex);
    }

    function _recoverWotsLeaf(
        bytes32 digest,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig
    ) internal pure returns (bytes32) {
        uint8[67] memory nibbles = _digestToNibblesWithChecksum(digest);
        bytes memory packedPks = new bytes(67 * 32);

        for (uint256 i = 0; i < WOTS_TOTAL_LEN; i++) {
            bytes32 cur = wotsSig[i];
            uint8 startStep = nibbles[i];
            for (uint8 step = startStep; step < WOTS_MAX_STEP; step++) {
                cur = sha256(abi.encodePacked(PQ_DOMAIN_TAG, leafIndex, uint8(i), step, cur));
            }
            uint256 offset = i * 32;
            assembly {
                mstore(add(add(packedPks, 32), offset), cur)
            }
        }
        return sha256(packedPks);
    }

    function _digestToNibblesWithChecksum(bytes32 digest) internal pure returns (uint8[67] memory out) {
        uint256 csum = 0;
        for (uint256 b = 0; b < 32; b++) {
            uint8 byteVal = uint8(digest[b]);
            uint8 hi = byteVal >> 4;
            uint8 lo = byteVal & 0x0f;
            out[b * 2] = hi;
            out[b * 2 + 1] = lo;
            csum += (WOTS_MAX_STEP - hi) + (WOTS_MAX_STEP - lo);
        }
        out[64] = uint8((csum >> 8) & 0x0f);
        out[65] = uint8((csum >> 4) & 0x0f);
        out[66] = uint8(csum & 0x0f);
    }

    function _verifyIndexedMerkleProof(
        bytes32 leaf,
        uint32 leafIndex,
        bytes32[] calldata proof,
        bytes32 root
    ) internal pure returns (bool) {
        if (proof.length > 32) return false;
        bytes32 computed = leaf;
        uint32 idx = leafIndex;
        for (uint256 i = 0; i < proof.length; i++) {
            if ((idx & 1) == 0) {
                computed = sha256(abi.encodePacked(computed, proof[i]));
            } else {
                computed = sha256(abi.encodePacked(proof[i], computed));
            }
            idx >>= 1;
        }
        return computed == root;
    }
}
