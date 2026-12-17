// SPDX-License-Identifier: LicenseRef-Safeth-Ministries
// Copyright (c) 2026 Safeth Ministries. All rights reserved.
pragma solidity ^0.8.24;

import {IHederaTokenService} from "./interfaces/IHederaTokenService.sol";
import {QuantumVaultAuth} from "./QuantumVaultAuth.sol";

/**
 * @title HashDeltaExchange
 * @notice Non-custodial, EtherDelta-style peer-to-peer order book exchange for Hedera HBAR and HTS tokens.
 * @dev Hardened against reentrancy, signature malleability, cross-chain/contract replay,
 *      tinybar/dust rounding drains, fee-on-transfer balance desync, front-running (commit-reveal),
 *      and quantum attacks (Shor-resistant WOTS+ SHA-256 Merkle Vault authentication).
 */
contract HashDeltaExchange is QuantumVaultAuth {
    // =========================================================================
    // Constants & Immutables
    // =========================================================================

    address public constant HTS_PRECOMPILE = address(0x167);
    address public constant HBAR_TOKEN = address(0);

    int64 internal constant HTS_SUCCESS = 22;
    int64 internal constant HTS_ALREADY_ASSOCIATED = 194;

    // Hedera EVM converts 1 HBAR = 10^18 weibars, while native HTS accounts use 10^8 tinybars.
    // All HBAR deposits/withdrawals are quantized to whole tinybars (10^10 weibar) to prevent dust truncation.
    uint256 public constant WEIBAR_PER_TINYBAR = 10_000_000_000;

    // Secp256k1 half-order bound for EIP-2 strict low-s signature malleability protection.
    uint256 internal constant SECP256K1N_HALF =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    bytes32 public immutable DOMAIN_SEPARATOR;

    bytes32 public constant ORDER_TYPEHASH = keccak256(
        "Order(address tokenGet,uint256 amountGet,address tokenGive,uint256 amountGive,uint256 expires,uint256 nonce,address maker,bytes32 encryptedMemoHash)"
    );

    // =========================================================================
    // State & Reentrancy Mutex
    // =========================================================================

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _reentrancyStatus = _NOT_ENTERED;

    address public owner;
    bool public tradingPaused;

    /// @notice Escrowed balances: tokenAddress (address(0) = HBAR) => user => amount
    mapping(address => mapping(address => uint256)) public balances;

    /// @notice Permissionlessly self-listed HTS tokens associated with this contract
    mapping(address => bool) public listedTokens;

    /// @notice Tracks filled amountGet for each canonical EIP-712 orderHash
    mapping(bytes32 => uint256) public orderFills;

    /// @notice Tracks explicitly cancelled orders
    mapping(bytes32 => bool) public orderCancelled;

    /// @notice Per-maker minimum valid nonce for instant mass-cancellation of stale orders
    mapping(address => uint256) public minValidNonce;

    /// @notice Commit-reveal sealing for front-running / MEV protection
    mapping(bytes32 => uint256) public tradeCommitments;

    // =========================================================================
    // Events
    // =========================================================================

    event TokenSelfListed(address indexed token, address indexed lister);
    event Deposit(address indexed token, address indexed user, uint256 amount, uint256 newBalance);
    event Withdraw(address indexed token, address indexed user, uint256 amount, uint256 newBalance);
    event OrderCommitted(bytes32 indexed commitment, address indexed taker, uint256 timestamp);
    event OrderCancelled(bytes32 indexed orderHash, address indexed maker);
    event NoncesInvalidated(address indexed maker, uint256 newMinValidNonce);
    event TradeExecuted(
        bytes32 indexed orderHash,
        address indexed maker,
        address indexed taker,
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        bytes32 encryptedMemoHash
    );
    event TradingPauseToggled(bool paused);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // =========================================================================
    // Errors
    // =========================================================================

    error ReentrancyBlocked();
    error Unauthorized();
    error TradingIsPaused();
    error InvalidAmount();
    error InvalidTokenPair();
    error InvalidTinybarAlignment();
    error TokenNotListed();
    error HtsCallFailed(int64 responseCode);
    error InsufficientEscrowBalance();
    error OrderExpired();
    error OrderAlreadyCancelled();
    error NonceTooLow();
    error InvalidSignature();
    error FillExceedsRemaining();
    error DustTradeRejected();
    error CommitmentMissingOrTooFresh();
    error NativeTransferFailed();

    // =========================================================================
    // Modifiers
    // =========================================================================

    modifier nonReentrant() {
        if (_reentrancyStatus == _ENTERED) revert ReentrancyBlocked();
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier whenTradingActive() {
        if (tradingPaused) revert TradingIsPaused();
        _;
    }

    // =========================================================================
    // Constructor
    // =========================================================================

    constructor() {
        owner = msg.sender;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256(bytes("HashDeltaExchange")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    receive() external payable {
        revert Unauthorized(); // Must call depositHbar() explicitly
    }

    // =========================================================================
    // Circuit Breaker (Withdrawals ALWAYS remain open)
    // =========================================================================

    function setTradingPaused(bool _paused) external onlyOwner {
        tradingPaused = _paused;
        emit TradingPauseToggled(_paused);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert Unauthorized();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    // =========================================================================
    // Permissionless HTS Token Self-Listing
    // =========================================================================

    /**
     * @notice Self-list any Hedera Token Service (HTS) token by its EVM address (from 0.0.x).
     * @dev Associates this exchange contract with the HTS token via precompile 0x167.
     */
    function selfListToken(address token) external nonReentrant whenTradingActive {
        if (token == HBAR_TOKEN) revert InvalidTokenPair();
        if (listedTokens[token]) return;

        (int64 checkCode, bool validHts) = IHederaTokenService(HTS_PRECOMPILE).isToken(token);
        if (checkCode != HTS_SUCCESS || !validHts) {
            revert HtsCallFailed(checkCode);
        }

        int64 assocCode = IHederaTokenService(HTS_PRECOMPILE).associateToken(address(this), token);
        if (assocCode != HTS_SUCCESS && assocCode != HTS_ALREADY_ASSOCIATED) {
            revert HtsCallFailed(assocCode);
        }

        listedTokens[token] = true;
        emit TokenSelfListed(token, msg.sender);
    }

    // =========================================================================
    // Non-Custodial Escrow Deposits & Withdrawals
    // =========================================================================

    function depositHbar() external payable nonReentrant whenTradingActive {
        if (msg.value == 0) revert InvalidAmount();
        if (msg.value % WEIBAR_PER_TINYBAR != 0) revert InvalidTinybarAlignment();

        balances[HBAR_TOKEN][msg.sender] += msg.value;
        emit Deposit(HBAR_TOKEN, msg.sender, msg.value, balances[HBAR_TOKEN][msg.sender]);
    }

    /// @notice Always enabled even when tradingPaused == true so users never lose access to funds.
    function withdrawHbar(uint256 amount) external nonReentrant {
        if (quantumStrictMode[msg.sender]) revert QuantumStrictModeActive();
        if (amount == 0) revert InvalidAmount();
        if (amount % WEIBAR_PER_TINYBAR != 0) revert InvalidTinybarAlignment();

        uint256 userBal = balances[HBAR_TOKEN][msg.sender];
        if (userBal < amount) revert InsufficientEscrowBalance();

        // Effects before interaction (CEI)
        balances[HBAR_TOKEN][msg.sender] = userBal - amount;
        emit Withdraw(HBAR_TOKEN, msg.sender, amount, balances[HBAR_TOKEN][msg.sender]);

        (bool sent, ) = payable(msg.sender).call{value: amount}("");
        if (!sent) revert NativeTransferFailed();
    }

    /**
     * @notice Post-quantum WOTS+ authorized HBAR withdrawal to any safe recipient address.
     * @dev Protects escrowed HBAR even if the owner's ECDSA key is compromised by a quantum attacker.
     */
    function withdrawHbarQuantum(
        address account,
        address payable recipient,
        uint256 amount,
        uint256 nonce,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof
    ) external nonReentrant {
        if (recipient == address(0)) revert Unauthorized();
        if (amount == 0) revert InvalidAmount();
        if (amount % WEIBAR_PER_TINYBAR != 0) revert InvalidTinybarAlignment();
        if (nonce < minValidNonce[account]) revert NonceTooLow();

        bytes32 digest = sha256(
            abi.encodePacked(
                "HASHDELTA_PQ_WITHDRAW_HBAR",
                block.chainid,
                address(this),
                account,
                recipient,
                amount,
                nonce
            )
        );
        _consumeQuantumSignature(account, digest, leafIndex, wotsSig, merkleProof);

        uint256 userBal = balances[HBAR_TOKEN][account];
        if (userBal < amount) revert InsufficientEscrowBalance();

        balances[HBAR_TOKEN][account] = userBal - amount;
        emit Withdraw(HBAR_TOKEN, account, amount, balances[HBAR_TOKEN][account]);

        (bool sent, ) = recipient.call{value: amount}("");
        if (!sent) revert NativeTransferFailed();
    }

    /**
     * @notice Deposit HTS tokens into exchange escrow.
     * @dev Measures actual received balance delta to resist fee-on-transfer or custom token hooks.
     */
    function depositToken(address token, int64 amount) external nonReentrant whenTradingActive {
        if (token == HBAR_TOKEN) revert InvalidTokenPair();
        if (!listedTokens[token]) revert TokenNotListed();
        if (amount <= 0) revert InvalidAmount();

        uint256 balBefore = _erc20BalanceOf(token, address(this));
        int64 code = IHederaTokenService(HTS_PRECOMPILE).transferToken(
            token,
            msg.sender,
            address(this),
            amount
        );
        if (code != HTS_SUCCESS) revert HtsCallFailed(code);

        uint256 balAfter = _erc20BalanceOf(token, address(this));
        uint256 received = balAfter - balBefore;
        if (received == 0) revert InvalidAmount();

        balances[token][msg.sender] += received;
        emit Deposit(token, msg.sender, received, balances[token][msg.sender]);
    }

    /// @notice Always enabled even when tradingPaused == true.
    function withdrawToken(address token, int64 amount) external nonReentrant {
        if (quantumStrictMode[msg.sender]) revert QuantumStrictModeActive();
        if (token == HBAR_TOKEN) revert InvalidTokenPair();
        if (amount <= 0) revert InvalidAmount();

        uint256 uAmount = uint256(uint64(amount));
        uint256 userBal = balances[token][msg.sender];
        if (userBal < uAmount) revert InsufficientEscrowBalance();

        // Effects before interaction (CEI)
        balances[token][msg.sender] = userBal - uAmount;
        emit Withdraw(token, msg.sender, uAmount, balances[token][msg.sender]);

        int64 code = IHederaTokenService(HTS_PRECOMPILE).transferToken(
            token,
            address(this),
            msg.sender,
            amount
        );
        if (code != HTS_SUCCESS) revert HtsCallFailed(code);
    }

    /**
     * @notice Post-quantum WOTS+ authorized HTS token withdrawal to a safe recipient address.
     */
    function withdrawTokenQuantum(
        address account,
        address recipient,
        address token,
        int64 amount,
        uint256 nonce,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof
    ) external nonReentrant {
        if (recipient == address(0)) revert Unauthorized();
        if (token == HBAR_TOKEN) revert InvalidTokenPair();
        if (amount <= 0) revert InvalidAmount();
        if (nonce < minValidNonce[account]) revert NonceTooLow();

        bytes32 digest = sha256(
            abi.encodePacked(
                "HASHDELTA_PQ_WITHDRAW_TOKEN",
                block.chainid,
                address(this),
                account,
                recipient,
                token,
                amount,
                nonce
            )
        );
        _consumeQuantumSignature(account, digest, leafIndex, wotsSig, merkleProof);

        uint256 uAmount = uint256(uint64(amount));
        uint256 userBal = balances[token][account];
        if (userBal < uAmount) revert InsufficientEscrowBalance();

        balances[token][account] = userBal - uAmount;
        emit Withdraw(token, account, uAmount, balances[token][account]);

        int64 code = IHederaTokenService(HTS_PRECOMPILE).transferToken(
            token,
            address(this),
            recipient,
            amount
        );
        if (code != HTS_SUCCESS) revert HtsCallFailed(code);
    }

    // =========================================================================
    // Commit-Reveal Anti-Frontrunning & Order Cancellation
    // =========================================================================

    /**
     * @notice Optional privacy & MEV shield: taker commits keccak256(abi.encode(orderHash, amount, salt, msg.sender))
     *         at least 1 block/second before revealing so searchers cannot sandwich the fill.
     */
    function commitTrade(bytes32 commitment) external whenTradingActive {
        tradeCommitments[commitment] = block.timestamp;
        emit OrderCommitted(commitment, msg.sender, block.timestamp);
    }

    function cancelOrder(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        bytes32 encryptedMemoHash
    ) external nonReentrant {
        bytes32 orderHash = getOrderHash(
            tokenGet,
            amountGet,
            tokenGive,
            amountGive,
            expires,
            nonce,
            msg.sender,
            encryptedMemoHash
        );
        orderCancelled[orderHash] = true;
        emit OrderCancelled(orderHash, msg.sender);
    }

    function invalidateNoncesUpTo(uint256 newMinValidNonce) external {
        if (newMinValidNonce <= minValidNonce[msg.sender]) revert NonceTooLow();
        minValidNonce[msg.sender] = newMinValidNonce;
        emit NoncesInvalidated(msg.sender, newMinValidNonce);
    }

    // =========================================================================
    // Atomic Peer-to-Peer Order Execution
    // =========================================================================

    function trade(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        address maker,
        bytes32 encryptedMemoHash,
        uint8 v,
        bytes32 r,
        bytes32 s,
        uint256 fillAmountGet
    ) external nonReentrant whenTradingActive {
        _executeTrade(
            tokenGet,
            amountGet,
            tokenGive,
            amountGive,
            expires,
            nonce,
            maker,
            encryptedMemoHash,
            v,
            r,
            s,
            fillAmountGet
        );
    }

    function tradeWithReveal(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        address maker,
        bytes32 encryptedMemoHash,
        uint8 v,
        bytes32 r,
        bytes32 s,
        uint256 fillAmountGet,
        bytes32 revealSalt
    ) external nonReentrant whenTradingActive {
        bytes32 orderHash = getOrderHash(
            tokenGet,
            amountGet,
            tokenGive,
            amountGive,
            expires,
            nonce,
            maker,
            encryptedMemoHash
        );
        bytes32 commitment = keccak256(abi.encode(orderHash, fillAmountGet, revealSalt, msg.sender));
        uint256 committedAt = tradeCommitments[commitment];
        if (committedAt == 0 || block.timestamp <= committedAt) {
            revert CommitmentMissingOrTooFresh();
        }
        delete tradeCommitments[commitment];

        _executeTrade(
            tokenGet,
            amountGet,
            tokenGive,
            amountGive,
            expires,
            nonce,
            maker,
            encryptedMemoHash,
            v,
            r,
            s,
            fillAmountGet
        );
    }

    /**
     * @notice Pure Post-Quantum peer-to-peer order fill verified via WOTS+ SHA-256 Merkle signature.
     * @dev Zero reliance on ECDSA / secp256k1; immune to Shor's algorithm.
     */
    function tradeQuantum(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        address maker,
        bytes32 encryptedMemoHash,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof,
        uint256 fillAmountGet
    ) external nonReentrant whenTradingActive {
        if (tokenGet == tokenGive) revert InvalidTokenPair();
        if (amountGet == 0 || amountGive == 0 || fillAmountGet == 0) revert InvalidAmount();
        if (block.timestamp > expires) revert OrderExpired();
        if (nonce < minValidNonce[maker]) revert NonceTooLow();

        bytes32 pqOrderHash = getQuantumOrderDigest(
            tokenGet,
            amountGet,
            tokenGive,
            amountGive,
            expires,
            nonce,
            maker,
            encryptedMemoHash
        );
        if (orderCancelled[pqOrderHash]) revert OrderAlreadyCancelled();

        _consumeQuantumSignature(maker, pqOrderHash, leafIndex, wotsSig, merkleProof);

        uint256 alreadyFilled = orderFills[pqOrderHash];
        if (fillAmountGet > amountGet - alreadyFilled) revert FillExceedsRemaining();

        uint256 tradeAmountGive = (amountGive * fillAmountGet) / amountGet;
        if (tradeAmountGive == 0) revert DustTradeRejected();

        if (balances[tokenGet][msg.sender] < fillAmountGet) revert InsufficientEscrowBalance();
        if (balances[tokenGive][maker] < tradeAmountGive) revert InsufficientEscrowBalance();

        orderFills[pqOrderHash] = alreadyFilled + fillAmountGet;

        balances[tokenGet][msg.sender] -= fillAmountGet;
        balances[tokenGet][maker] += fillAmountGet;

        balances[tokenGive][maker] -= tradeAmountGive;
        balances[tokenGive][msg.sender] += tradeAmountGive;

        emit TradeExecuted(
            pqOrderHash,
            maker,
            msg.sender,
            tokenGet,
            fillAmountGet,
            tokenGive,
            tradeAmountGive,
            encryptedMemoHash
        );
    }

    function cancelOrderQuantum(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        address maker,
        bytes32 encryptedMemoHash,
        uint32 leafIndex,
        bytes32[67] calldata wotsSig,
        bytes32[] calldata merkleProof
    ) external nonReentrant {
        bytes32 pqOrderHash = getQuantumOrderDigest(
            tokenGet,
            amountGet,
            tokenGive,
            amountGive,
            expires,
            nonce,
            maker,
            encryptedMemoHash
        );
        bytes32 cancelDigest = sha256(abi.encodePacked("HASHDELTA_PQ_CANCEL", pqOrderHash));
        _consumeQuantumSignature(maker, cancelDigest, leafIndex, wotsSig, merkleProof);

        orderCancelled[pqOrderHash] = true;
        emit OrderCancelled(pqOrderHash, maker);
    }

    // =========================================================================
    // View Helpers & Internal Settlement
    // =========================================================================

    function getOrderHash(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        address maker,
        bytes32 encryptedMemoHash
    ) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                ORDER_TYPEHASH,
                tokenGet,
                amountGet,
                tokenGive,
                amountGive,
                expires,
                nonce,
                maker,
                encryptedMemoHash
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
    }

    function getQuantumOrderDigest(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        address maker,
        bytes32 encryptedMemoHash
    ) public view returns (bytes32) {
        return sha256(
            abi.encodePacked(
                "HASHDELTA_PQ_ORDER_V1",
                block.chainid,
                address(this),
                tokenGet,
                amountGet,
                tokenGive,
                amountGive,
                expires,
                nonce,
                maker,
                encryptedMemoHash
            )
        );
    }

    function _executeTrade(
        address tokenGet,
        uint256 amountGet,
        address tokenGive,
        uint256 amountGive,
        uint256 expires,
        uint256 nonce,
        address maker,
        bytes32 encryptedMemoHash,
        uint8 v,
        bytes32 r,
        bytes32 s,
        uint256 fillAmountGet
    ) internal {
        if (quantumStrictMode[maker]) revert QuantumStrictModeActive();
        if (tokenGet == tokenGive) revert InvalidTokenPair();
        if (amountGet == 0 || amountGive == 0 || fillAmountGet == 0) revert InvalidAmount();
        if (block.timestamp > expires) revert OrderExpired();
        if (nonce < minValidNonce[maker]) revert NonceTooLow();

        bytes32 orderHash = getOrderHash(
            tokenGet,
            amountGet,
            tokenGive,
            amountGive,
            expires,
            nonce,
            maker,
            encryptedMemoHash
        );
        if (orderCancelled[orderHash]) revert OrderAlreadyCancelled();

        _verifyStrictEcdsa(orderHash, maker, v, r, s);

        uint256 alreadyFilled = orderFills[orderHash];
        if (fillAmountGet > amountGet - alreadyFilled) revert FillExceedsRemaining();

        // Exact proportional fill; reject zero-output dust rounding exploits
        uint256 tradeAmountGive = (amountGive * fillAmountGet) / amountGet;
        if (tradeAmountGive == 0) revert DustTradeRejected();

        if (balances[tokenGet][msg.sender] < fillAmountGet) revert InsufficientEscrowBalance();
        if (balances[tokenGive][maker] < tradeAmountGive) revert InsufficientEscrowBalance();

        // Effects (no external calls during settlement)
        orderFills[orderHash] = alreadyFilled + fillAmountGet;

        balances[tokenGet][msg.sender] -= fillAmountGet;
        balances[tokenGet][maker] += fillAmountGet;

        balances[tokenGive][maker] -= tradeAmountGive;
        balances[tokenGive][msg.sender] += tradeAmountGive;

        emit TradeExecuted(
            orderHash,
            maker,
            msg.sender,
            tokenGet,
            fillAmountGet,
            tokenGive,
            tradeAmountGive,
            encryptedMemoHash
        );
    }

    function _verifyStrictEcdsa(
        bytes32 digest,
        address expectedSigner,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) internal pure {
        if (expectedSigner == address(0)) revert InvalidSignature();
        if (v != 27 && v != 28) revert InvalidSignature();
        if (uint256(s) > SECP256K1N_HALF) revert InvalidSignature();
        address recovered = ecrecover(digest, v, r, s);
        if (recovered == address(0) || recovered != expectedSigner) {
            revert InvalidSignature();
        }
    }

    function _erc20BalanceOf(address token, address account) internal view returns (uint256) {
        (bool ok, bytes memory data) = token.staticcall(
            abi.encodeWithSignature("balanceOf(address)", account)
        );
        if (!ok || data.length < 32) return 0;
        return abi.decode(data, (uint256));
    }
}
