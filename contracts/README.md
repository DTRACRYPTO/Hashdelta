# HashDelta Hedera Quantum-Resistant Smart Contracts

> Copyright &copy; 2026 Safeth Ministries. All rights reserved.

These Solidity contracts (`^0.8.24`) target the **Hedera Smart Contract Service (HSCS)** and integrate natively with the **Hedera Token Service (HTS) System Contract** at `0x0000000000000000000000000000000000000167`.

## Contracts
- **`HashDeltaExchange.sol`**: Non-custodial EtherDelta-style order book exchange for HBAR and any self-listed HTS token (`0.0.x`), supporting both **Post-Quantum WOTS+ Merkle trading** and strict-mode account locking.
- **`AutoInvestVault.sol`**: Non-custodial AI Auto-Investing & Auto-Trading Vault enforcing a minimum **3.00%–10.00% (`300–1000 bps`)** return target on every automated take-profit exit, with delegated bot execution caps and quantum-resistant owner withdrawal.
- **`PremiumAccessPaywall.sol`**: On-chain 1 HBAR payment contract granting 30-day access to Predictive Analysis & Deep Research GPT with post-quantum treasury controls.
- **`QuantumVaultAuth.sol`**: Pure hash-based Winternitz One-Time Signature (`WOTS+`, `w = 16`, 67 `SHA-256` chains) + Indexed Merkle Tree authentication module immune to Shor's algorithm.
- **`PriceDeskOracle.sol`**: On-chain reference price & spread oracle for self-listed tokens.
- **`interfaces/IHederaTokenService.sol`**: Hedera HTS precompile (`0x167`) interface.

## Quantum-Resistance & Exploit Protections
1. **Shor-Resistant Hash-Based Signatures (`WOTS+` + Merkle Tree)**: `tradeQuantum`, `cancelOrderQuantum`, `withdrawHbarQuantum`, `withdrawTokenQuantum`, `withdrawOwnerQuantum`, and `withdrawTreasuryQuantum` verify pure `SHA-256` Winternitz one-time signatures with zero elliptic-curve dependency, burning each leaf index immediately upon use and supporting tree rotation (`rotateQuantumRoot`).
2. **Quantum Strict Mode (`quantumStrictMode`)**: Accounts can permanently lock out legacy ECDSA (`secp256k1`) order fills and withdrawals so even a future quantum attacker cracking ECDSA keys cannot drain funds.
3. **3%–10% On-Chain Take-Profit Bounds (`AutoInvestVault`)**: Automated exits revert unless returned HBAR satisfies `(entryCostHbar * (10_000 + minReturnBps)) / 10_000` (`minReturnBps` in `[300, 1000]`), while delegated `aiExecutor` bots can never withdraw owner funds.
4. **Reentrancy Mutex & Always-Open Withdrawals**: Strict CEI state transitions; `tradingPaused` never freezes withdrawals.
5. **Tinybar & Dust Guards**: Enforces `10_000_000_000` weibar alignment and rejects zero-output dust rounding fills.
