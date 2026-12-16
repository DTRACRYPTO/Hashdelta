# HashDelta Hedera Smart Contracts

These Solidity contracts (`^0.8.24`) target the **Hedera Smart Contract Service (HSCS)** and integrate natively with the **Hedera Token Service (HTS) System Contract** at `0x0000000000000000000000000000000000000167`.

## Contracts
- **`HashDeltaExchange.sol`**: Non-custodial EtherDelta-style order book exchange for HBAR and any self-listed HTS token (`0.0.x`).
- **`PriceDeskOracle.sol`**: On-chain reference price & spread oracle for self-listed tokens.
- **`interfaces/IHederaTokenService.sol`**: Hedera HTS precompile (`0x167`) interface.

## Built-In Exploit Protections
1. **Checks-Effects-Interactions + Reentrancy Mutex**: All escrow deposits, withdrawals, self-listings, and order fills run under a strict `nonReentrant` state lock and update balances before external calls.
2. **Always-Open Withdrawals**: `tradingPaused` only halts new deposits/trades; `withdrawHbar` and `withdrawToken` can never be frozen.
3. **Tinybar Alignment Guard**: Enforces `msg.value % 10_000_000_000 == 0` on HBAR deposits/withdrawals so Hedera's 8-decimal tinybar ledger never silently truncates 18-decimal EVM weibar dust.
4. **Fee-on-Transfer / Hook Resistance**: `depositToken` measures actual contract balance delta before crediting user escrow.
5. **EIP-712 Domain Separation & EIP-2 Low-`s` ECDSA**: Blocks cross-chain/cross-contract replay and signature malleability; includes `invalidateNoncesUpTo` for instant mass-cancellation.
6. **Dust Rounding Rejection**: Rejects partial fills where proportional `tradeAmountGive` truncates to `0`.
7. **Commit-Reveal Front-Running Shield**: `commitTrade` + `tradeWithReveal` binds `keccak256(orderHash, fillAmount, revealSalt, taker)` at least 1 block prior to reveal, paired with AES-256-GCM encrypted off-chain order memos.

## Converting Hedera `0.0.x` IDs to EVM Addresses
Every Hedera Token ID `0.0.N` maps deterministically to a 20-byte EVM address by encoding `N` as big-endian uint64 in the lower bytes (e.g., `0.0.731861` -> `0x00000000000000000000000000000000000b2ad5`). Use the **Contracts & Encryption** panel inside HashDelta to compute addresses and generate encrypted order memos.
