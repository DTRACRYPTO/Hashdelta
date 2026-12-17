// SPDX-License-Identifier: LicenseRef-Safeth-Ministries
// Copyright (c) 2026 Safeth Ministries. All rights reserved.
pragma solidity ^0.8.24;

/**
 * @title IHederaTokenService
 * @notice Minimal Hedera Token Service (HTS) System Contract interface at address(0x167).
 * @dev Reference: Hedera HIP-206 / HIP-376 system contract precompile.
 */
interface IHederaTokenService {
    /// @notice Associates the calling contract/account with an HTS token.
    /// @return responseCode 22 = SUCCESS, 194 = TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT
    function associateToken(address account, address token) external returns (int64 responseCode);

    /// @notice Transfers HTS fungible tokens between accounts.
    /// @param token The EVM address representation of the Hedera Token ID (0.0.x)
    /// @param sender Sending account EVM address
    /// @param receiver Receiving account EVM address
    /// @param amount Amount in token smallest units (int64 bounded by HTS)
    function transferToken(
        address token,
        address sender,
        address receiver,
        int64 amount
    ) external returns (int64 responseCode);

    /// @notice Queries whether a token is valid HTS token on the Hedera network.
    function isToken(address token) external returns (int64 responseCode, bool isTokenFlag);
}
