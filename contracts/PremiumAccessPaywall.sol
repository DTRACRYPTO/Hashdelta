// SPDX-License-Identifier: LicenseRef-Safeth-Ministries
// Copyright (c) 2026 Safeth Ministries. All rights reserved.
pragma solidity ^0.8.24;

import {QuantumVaultAuth} from "./QuantumVaultAuth.sol";

/**
 * @title PremiumAccessPaywall
 * @notice Handles on-chain 1 HBAR payments unlocking HashDelta Predictive Analysis & Deep Research GPT.
 */
contract PremiumAccessPaywall is QuantumVaultAuth {
    uint256 public constant PREMIUM_FEE_WEIBAR = 1 ether; // 1 HBAR on Hedera EVM (10^18 weibar / 10^8 tinybar)
    uint64 public constant PASS_DURATION_SECONDS = 30 days;

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _reentrancyStatus = _NOT_ENTERED;

    address public treasury;
    uint256 public treasuryBalance;

    mapping(address => uint64) public passExpiresAt;
    mapping(address => uint256) public totalHbarPaid;

    event PremiumPassActivated(
        address indexed subscriber,
        uint64 expiresAt,
        uint256 feePaid,
        bytes32 promptSalt
    );
    event TreasuryWithdrawn(address indexed recipient, uint256 amount);
    event TreasuryUpdated(address indexed newTreasury);

    error ReentrancyBlocked();
    error Unauthorized();
    error ExactOneHbarRequired();
    error InsufficientTreasuryBalance();
    error NativeTransferFailed();

    modifier nonReentrant() {
        if (_reentrancyStatus == _ENTERED) revert ReentrancyBlocked();
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    modifier onlyTreasury() {
        if (msg.sender != treasury) revert Unauthorized();
        _;
    }

    constructor(address _treasury) {
        if (_treasury == address(0)) revert Unauthorized();
        treasury = _treasury;
    }

    receive() external payable {
        revert Unauthorized(); // Must call unlockWithOneHbar()
    }

    function unlockWithOneHbar(bytes32 promptSalt) external payable nonReentrant {
        if (msg.value != PREMIUM_FEE_WEIBAR) revert ExactOneHbarRequired();

        uint64 baseTime = passExpiresAt[msg.sender] > block.timestamp
            ? passExpiresAt[msg.sender]
            : uint64(block.timestamp);
        uint64 nextExpiry = baseTime + PASS_DURATION_SECONDS;

        passExpiresAt[msg.sender] = nextExpiry;
        totalHbarPaid[msg.sender] += msg.value;
        treasuryBalance += msg.value;

        emit PremiumPassActivated(msg.sender, nextExpiry, msg.value, promptSalt);
    }

    function hasActivePass(address subscriber) external view returns (bool) {
        return passExpiresAt[subscriber] > block.timestamp;
    }

    function updateTreasury(address newTreasury) external onlyTreasury {
        if (newTreasury == address(0)) revert Unauthorized();
        treasury = newTreasury;
        emit TreasuryUpdated(newTreasury);
    }

    function withdrawTreasury(
        address payable recipient,
        uint256 amount
    ) external nonReentrant onlyTreasury {
        if (quantumStrictMode[treasury]) revert QuantumStrictModeActive();
        _withdraw(recipient, amount);
    }

    function withdrawTreasuryQuantum(
        address payable recipient,
        uint256 amount,
        uint256 nonce,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof
    ) external nonReentrant {
        bytes32 digest = sha256(
            abi.encodePacked(
                "HASHDELTA_PAYWALL_WITHDRAW",
                block.chainid,
                address(this),
                treasury,
                recipient,
                amount,
                nonce
            )
        );
        _consumeQuantumSignature(treasury, digest, leafIndex, wotsSig, merkleProof);
        _withdraw(recipient, amount);
    }

    function _withdraw(address payable recipient, uint256 amount) internal {
        if (recipient == address(0)) revert Unauthorized();
        if (amount == 0 || amount > treasuryBalance) {
            revert InsufficientTreasuryBalance();
        }
        treasuryBalance -= amount;
        (bool sent, ) = recipient.call{value: amount}("");
        if (!sent) revert NativeTransferFailed();
        emit TreasuryWithdrawn(recipient, amount);
    }
}
