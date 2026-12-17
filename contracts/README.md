# HashDelta Hedera Quantum-Resistant Smart Contracts

These Solidity contracts (`^0.8.24`) target the **Hedera Smart Contract Service (HSCS)** and integrate natively with the **Hedera Token Service (HTS) System Contract** at `0x0000000000000000000000000000000000000167`.

## Contracts
- **`HashDeltaExchange.sol`**: Non-custodial EtherDelta-style order book exchange for HBAR and any self-listed HTS token (`0.0.x`), supporting both **Post-Quantum WOTS+ Merkle trading** and strict-mode account locking.
- **`QuantumVaultAuth.sol`**: Pure hash-based Winternitz One-Time Signature (`WOTS+`, `w = 16`, 67 `SHA-256` chains) + Indexed Merkle Tree authentication module immune to Shor's algorithm.
- **`PriceDeskOracle.sol`**: On-chain reference price & spread oracle for self-listed tokens.
- **`interfaces/IHederaTokenService.sol`**: Hedera HTS precompile (`0x167`) interface.

## Quantum-Resistance & Exploit Protections
1. **Shor-Resistant Hash-Based Signatures (`WOTS+` + Merkle Tree)**: `tradeQuantum`, `cancelOrderQuantum`, `withdrawHbarQuantum`, and `withdrawTokenQuantum` verify pure `SHA-256` Winternitz one-time signatures with zero elliptic-curve dependency, burning each leaf index immediately upon use and supporting tree rotation (`rotateQuantumRoot`).
2. **Quantum Strict Mode (`quantumStrictMode`)**: Accounts can permanently lock out legacy ECDSA (`secp256k1`) order fills and withdrawals so even a future quantum attacker cracking ECDSA keys cannot drain funds.
3. **Grover-Resistant 256-Bit Security**: `SHA-256` commitments, domain-separated WOTS+ chain steps (`"PQV1"`), and client-side `AES-256-GCM` (`PBKDF2-SHA-512`) provide 128-bit post-quantum security margin.
4. **Reentrancy Mutex & Always-Open Withdrawals**: Strict CEI state transitions; `tradingPaused` never freezes withdrawals.
5. **Tinybar & Dust Guards**: Enforces `10_000_000_000` weibar alignment and rejects zero-output dust rounding fills.
