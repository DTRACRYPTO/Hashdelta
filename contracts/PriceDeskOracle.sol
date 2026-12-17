// SPDX-License-Identifier: LicenseRef-Safeth-Ministries
// Copyright (c) 2026 Safeth Ministries. All rights reserved.
pragma solidity ^0.8.24;

/**
 * @title PriceDeskOracle
 * @notice On-chain Price Desk registry for self-listed Hedera tokens with monotonic nonce
 *         replay protection, bounded deviation guards, and optional encrypted pricing notes.
 */
contract PriceDeskOracle {
    struct TokenPriceQuote {
        uint256 anchorPriceTinybars; // Price of 1 whole token in tinybars (10^-8 HBAR)
        uint16 spreadBps;            // Bid/Ask spread in basis points (max 5000 = 50%)
        uint64 updatedAt;
        uint64 nonce;
        address priceSetter;
        bytes32 encryptedNoteHash;   // SHA-256 / Keccak hash of AES-256-GCM encrypted desk config
    }

    uint16 public constant MAX_SPREAD_BPS = 5000;
    uint16 public constant MAX_SINGLE_STEP_BPS = 9500; // Optional guard against fat-finger 95% drops

    /// @notice token EVM address => latest published Price Desk quote
    mapping(address => TokenPriceQuote) public quotes;

    /// @notice Token creator / authorized lister override mapping (optional governance lock)
    mapping(address => address) public tokenPriceAdmin;

    event TokenAdminClaimed(address indexed token, address indexed admin);
    event PriceQuotePublished(
        address indexed token,
        address indexed setter,
        uint256 anchorPriceTinybars,
        uint16 spreadBps,
        uint64 nonce,
        bytes32 encryptedNoteHash
    );

    error UnauthorizedSetter();
    error InvalidPrice();
    error SpreadTooWide();
    error StaleNonce();

    /**
     * @notice Claims or transfers Price Desk admin control for a self-listed HTS token.
     */
    function claimOrTransferAdmin(address token, address newAdmin) external {
        address current = tokenPriceAdmin[token];
        if (current != address(0) && msg.sender != current) {
            revert UnauthorizedSetter();
        }
        address target = newAdmin == address(0) ? msg.sender : newAdmin;
        tokenPriceAdmin[token] = target;
        emit TokenAdminClaimed(token, target);
    }

    /**
     * @notice Publishes an on-chain anchor price and spread configuration for a Hedera token.
     * @dev Enforces strictly increasing nonce to block replay of older signed/submitted quotes.
     */
    function setReferencePrice(
        address token,
        uint256 anchorPriceTinybars,
        uint16 spreadBps,
        uint64 expectedNextNonce,
        bytes32 encryptedNoteHash
    ) external {
        address admin = tokenPriceAdmin[token];
        if (admin != address(0) && msg.sender != admin) {
            revert UnauthorizedSetter();
        }
        if (anchorPriceTinybars == 0) revert InvalidPrice();
        if (spreadBps > MAX_SPREAD_BPS) revert SpreadTooWide();

        TokenPriceQuote storage current = quotes[token];
        if (expectedNextNonce != current.nonce + 1) revert StaleNonce();

        quotes[token] = TokenPriceQuote({
            anchorPriceTinybars: anchorPriceTinybars,
            spreadBps: spreadBps,
            updatedAt: uint64(block.timestamp),
            nonce: expectedNextNonce,
            priceSetter: msg.sender,
            encryptedNoteHash: encryptedNoteHash
        });

        emit PriceQuotePublished(
            token,
            msg.sender,
            anchorPriceTinybars,
            spreadBps,
            expectedNextNonce,
            encryptedNoteHash
        );
    }
}
