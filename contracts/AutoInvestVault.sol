// SPDX-License-Identifier: LicenseRef-Safeth-Ministries
// Copyright (c) 2026 Safeth Ministries. All rights reserved.
pragma solidity ^0.8.24;

import {IHederaTokenService} from "./interfaces/IHederaTokenService.sol";
import {QuantumVaultAuth} from "./QuantumVaultAuth.sol";

interface IERC20BalanceReader {
    function balanceOf(address account) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
}

/**
 * @title AutoInvestVault
 * @notice Non-custodial Hedera HSCS vault for AI-guided auto-trading / auto-investing cycles.
 * @dev Enforces on-chain minimum target return bounds (3.00% to 10.00%, i.e., 300-1000 bps)
 *      on every automated take-profit settlement. A delegated aiExecutor can ONLY initiate
 *      entry/take-profit swaps through the approved HashDeltaExchange contract and can
 *      NEVER withdraw funds. Owners always retain unilateral & post-quantum WOTS+ withdrawal.
 */
contract AutoInvestVault is QuantumVaultAuth {
    address public constant HTS_PRECOMPILE = address(0x167);
    uint256 public constant WEIBAR_PER_TINYBAR = 10_000_000_000;

    uint16 public constant MIN_TARGET_RETURN_BPS = 300;   // 3.00% minimum return target
    uint16 public constant MAX_TARGET_RETURN_BPS = 1000;  // 10.00% upper bound
    uint64 public constant MIN_COOLDOWN_SECONDS = 30;

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _reentrancyStatus = _NOT_ENTERED;

    address public immutable exchange;

    struct Strategy {
        address owner;
        address aiExecutor;
        address token;
        uint256 hbarBudget;
        uint256 tokenPosition;
        uint256 entryCostHbar;
        uint256 maxPerCycleHbar;
        uint256 realizedProfitHbar;
        uint16 minReturnBps;
        uint64 cooldownSeconds;
        uint64 lastCycleTimestamp;
        uint64 cyclesCompleted;
        bool active;
    }

    mapping(bytes32 => Strategy) public strategies;

    event StrategyCreated(
        bytes32 indexed strategyId,
        address indexed owner,
        address indexed token,
        address aiExecutor,
        uint256 hbarBudget,
        uint16 minReturnBps
    );
    event StrategyStatusChanged(bytes32 indexed strategyId, bool active);
    event AutoEntryExecuted(
        bytes32 indexed strategyId,
        uint256 spendHbar,
        uint256 tokensAcquired
    );
    event AutoTakeProfitSettled(
        bytes32 indexed strategyId,
        uint256 tokensSold,
        uint256 hbarProceeds,
        uint256 profitHbar
    );
    event OwnerWithdrawn(
        bytes32 indexed strategyId,
        address indexed recipient,
        uint256 hbarReturned,
        uint256 tokensReturned
    );

    error ReentrancyBlocked();
    error UnauthorizedCaller();
    error StrategyAlreadyExists();
    error StrategyNotFound();
    error StrategyInactive();
    error InvalidTinybarAmount();
    error ReturnTargetOutOfRange(uint16 requestedBps);
    error CooldownActive(uint64 nextAllowedTimestamp);
    error PositionAlreadyOpen();
    error NoOpenPosition();
    error SlippageOrExchangeFailure();
    error MinimumReturnNotMet(uint256 actualHbar, uint256 requiredHbar);
    error NativeTransferFailed();
    error HtsTransferFailed(int64 responseCode);

    modifier nonReentrant() {
        if (_reentrancyStatus == _ENTERED) revert ReentrancyBlocked();
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    constructor(address _exchange) {
        if (_exchange == address(0)) revert UnauthorizedCaller();
        exchange = _exchange;
    }

    receive() external payable {
        // Accept HBAR proceeds returned strictly from the HashDeltaExchange contract
        if (msg.sender != exchange) revert UnauthorizedCaller();
    }

    function computeStrategyId(
        address owner,
        address token,
        uint256 salt
    ) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("HASHDELTA_AUTOINVEST_V1", owner, token, salt));
    }

    /**
     * @notice Deposits HBAR and creates an owner-controlled AI Auto-Invest vault.
     * @param token HTS token EVM address to accumulate & flip.
     * @param aiExecutor Delegated automation address (cannot withdraw funds).
     * @param minReturnBps Enforced take-profit target in basis points (300 = 3%, 1000 = 10%).
     * @param maxPerCycleHbar Max HBAR deployed per automated entry cycle.
     * @param cooldownSeconds Minimum seconds between entry cycles.
     * @param salt User-chosen uniqueness salt.
     */
    function depositAndCreateStrategy(
        address token,
        address aiExecutor,
        uint16 minReturnBps,
        uint256 maxPerCycleHbar,
        uint64 cooldownSeconds,
        uint256 salt
    ) external payable nonReentrant returns (bytes32 strategyId) {
        if (token == address(0) || aiExecutor == address(0)) revert UnauthorizedCaller();
        if (msg.value == 0 || msg.value % WEIBAR_PER_TINYBAR != 0) revert InvalidTinybarAmount();
        if (maxPerCycleHbar == 0 || maxPerCycleHbar % WEIBAR_PER_TINYBAR != 0) {
            revert InvalidTinybarAmount();
        }
        if (
            minReturnBps < MIN_TARGET_RETURN_BPS ||
            minReturnBps > MAX_TARGET_RETURN_BPS
        ) {
            revert ReturnTargetOutOfRange(minReturnBps);
        }

        strategyId = computeStrategyId(msg.sender, token, salt);
        if (strategies[strategyId].owner != address(0)) revert StrategyAlreadyExists();

        int64 assocCode = IHederaTokenService(HTS_PRECOMPILE).associateToken(
            address(this),
            token
        );
        if (assocCode != 22 && assocCode != 194) {
            revert HtsTransferFailed(assocCode);
        }

        uint64 safeCooldown = cooldownSeconds < MIN_COOLDOWN_SECONDS
            ? MIN_COOLDOWN_SECONDS
            : cooldownSeconds;

        strategies[strategyId] = Strategy({
            owner: msg.sender,
            aiExecutor: aiExecutor,
            token: token,
            hbarBudget: msg.value,
            tokenPosition: 0,
            entryCostHbar: 0,
            maxPerCycleHbar: maxPerCycleHbar,
            realizedProfitHbar: 0,
            minReturnBps: minReturnBps,
            cooldownSeconds: safeCooldown,
            lastCycleTimestamp: 0,
            cyclesCompleted: 0,
            active: true
        });

        emit StrategyCreated(
            strategyId,
            msg.sender,
            token,
            aiExecutor,
            msg.value,
            minReturnBps
        );
    }

    function setStrategyActive(bytes32 strategyId, bool active) external {
        Strategy storage s = strategies[strategyId];
        if (s.owner == address(0)) revert StrategyNotFound();
        if (msg.sender != s.owner) revert UnauthorizedCaller();
        s.active = active;
        emit StrategyStatusChanged(strategyId, active);
    }

    /**
     * @notice Executes an AI-timed entry swap against HashDeltaExchange using vault HBAR.
     */
    function executeAutoEntry(
        bytes32 strategyId,
        uint256 spendHbar,
        uint256 minTokensOut,
        bytes calldata exchangeCallData
    ) external nonReentrant {
        Strategy storage s = strategies[strategyId];
        if (s.owner == address(0)) revert StrategyNotFound();
        if (!s.active) revert StrategyInactive();
        if (msg.sender != s.owner && msg.sender != s.aiExecutor) {
            revert UnauthorizedCaller();
        }
        if (s.tokenPosition > 0) revert PositionAlreadyOpen();
        if (spendHbar == 0 || spendHbar > s.hbarBudget || spendHbar > s.maxPerCycleHbar) {
            revert InvalidTinybarAmount();
        }
        uint64 nextAllowed = s.lastCycleTimestamp + s.cooldownSeconds;
        if (s.lastCycleTimestamp != 0 && block.timestamp < nextAllowed) {
            revert CooldownActive(nextAllowed);
        }

        uint256 tokBefore = IERC20BalanceReader(s.token).balanceOf(address(this));

        // Debit effects prior to external exchange interaction
        s.hbarBudget -= spendHbar;
        s.lastCycleTimestamp = uint64(block.timestamp);

        (bool ok, ) = exchange.call{value: spendHbar}(exchangeCallData);
        if (!ok) revert SlippageOrExchangeFailure();

        uint256 tokAfter = IERC20BalanceReader(s.token).balanceOf(address(this));
        if (tokAfter <= tokBefore) revert SlippageOrExchangeFailure();
        uint256 acquired = tokAfter - tokBefore;
        if (acquired < minTokensOut) revert SlippageOrExchangeFailure();

        s.tokenPosition = acquired;
        s.entryCostHbar = spendHbar;

        emit AutoEntryExecuted(strategyId, spendHbar, acquired);
    }

    /**
     * @notice Settles an open position ONLY if returned HBAR yields >= minReturnBps (3% to 10%).
     * @dev Reverts atomically at the EVM layer if market proceeds fall short of the configured minimum return.
     */
    function executeAutoTakeProfit(
        bytes32 strategyId,
        bytes calldata exchangeCallData
    ) external nonReentrant {
        Strategy storage s = strategies[strategyId];
        if (s.owner == address(0)) revert StrategyNotFound();
        if (!s.active) revert StrategyInactive();
        if (msg.sender != s.owner && msg.sender != s.aiExecutor) {
            revert UnauthorizedCaller();
        }
        if (s.tokenPosition == 0 || s.entryCostHbar == 0) revert NoOpenPosition();

        uint256 minRequiredHbar = (s.entryCostHbar * (10_000 + uint256(s.minReturnBps))) / 10_000;
        uint256 tokensToSell = s.tokenPosition;
        uint256 costBasis = s.entryCostHbar;
        uint256 hbarBefore = address(this).balance;

        // Clear position before interaction
        s.tokenPosition = 0;
        s.entryCostHbar = 0;

        IERC20BalanceReader(s.token).approve(exchange, tokensToSell);
        (bool ok, ) = exchange.call(exchangeCallData);
        IERC20BalanceReader(s.token).approve(exchange, 0);
        if (!ok) revert SlippageOrExchangeFailure();

        uint256 hbarAfter = address(this).balance;
        if (hbarAfter <= hbarBefore) revert MinimumReturnNotMet(0, minRequiredHbar);

        uint256 proceeds = hbarAfter - hbarBefore;
        if (proceeds < minRequiredHbar) {
            revert MinimumReturnNotMet(proceeds, minRequiredHbar);
        }

        uint256 profit = proceeds - costBasis;
        s.hbarBudget += proceeds;
        s.realizedProfitHbar += profit;
        s.cyclesCompleted += 1;

        emit AutoTakeProfitSettled(strategyId, tokensToSell, proceeds, profit);
    }

    /**
     * @notice Unilateral owner withdrawal of all remaining HBAR & HTS tokens.
     */
    function withdrawOwner(
        bytes32 strategyId,
        address payable recipient
    ) external nonReentrant {
        Strategy storage s = strategies[strategyId];
        if (s.owner == address(0)) revert StrategyNotFound();
        if (msg.sender != s.owner) revert UnauthorizedCaller();
        if (quantumStrictMode[s.owner]) revert QuantumStrictModeActive();
        _settleOwnerExit(strategyId, s, recipient);
    }

    /**
     * @notice Post-quantum WOTS+ Merkle authorized vault withdrawal.
     */
    function withdrawOwnerQuantum(
        bytes32 strategyId,
        address payable recipient,
        uint256 nonce,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof
    ) external nonReentrant {
        Strategy storage s = strategies[strategyId];
        if (s.owner == address(0)) revert StrategyNotFound();

        bytes32 digest = sha256(
            abi.encodePacked(
                "HASHDELTA_AUTOINVEST_EXIT",
                block.chainid,
                address(this),
                strategyId,
                recipient,
                nonce
            )
        );
        _consumeQuantumSignature(s.owner, digest, leafIndex, wotsSig, merkleProof);
        _settleOwnerExit(strategyId, s, recipient);
    }

    function _settleOwnerExit(
        bytes32 strategyId,
        Strategy storage s,
        address payable recipient
    ) internal {
        if (recipient == address(0)) revert UnauthorizedCaller();

        uint256 hbarOut = s.hbarBudget;
        uint256 tokOut = s.tokenPosition;
        address tokenAddr = s.token;

        s.hbarBudget = 0;
        s.tokenPosition = 0;
        s.entryCostHbar = 0;
        s.active = false;

        if (tokOut > 0) {
            if (tokOut > uint256(uint64(type(int64).max))) revert InvalidTinybarAmount();
            int64 code = IHederaTokenService(HTS_PRECOMPILE).transferToken(
                tokenAddr,
                address(this),
                recipient,
                int64(uint64(tokOut))
            );
            if (code != 22) revert HtsTransferFailed(code);
        }

        if (hbarOut > 0) {
            (bool sent, ) = recipient.call{value: hbarOut}("");
            if (!sent) revert NativeTransferFailed();
        }

        emit OwnerWithdrawn(strategyId, recipient, hbarOut, tokOut);
    }
}
