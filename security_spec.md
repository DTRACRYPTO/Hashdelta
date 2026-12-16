# Security Specification: HashDelta Hedera P2P DEX

## 1. Data Invariants
1. **Token Integrity**: Every document in `/tokens/{tokenDocId}` must match `^[a-zA-Z0-9_\-]+$`, contain a valid `0.0.\d+` `hederaTokenId`, positive `referencePriceHbar`, and attribute `listedByUid == request.auth.uid` on create. `hederaTokenId`, `listedByUid`, and `createdAt` are immutable after creation.
2. **Order Book Integrity**: An order in `/orders/{orderId}` cannot exist without referencing an existing `/tokens/{tokenDocId}` document. `makerUid` must equal `request.auth.uid` on create. Once `status` reaches `'filled'` or `'cancelled'`, no further updates are permitted (terminal state locking).
3. **Atomic Trade Settlement**: A trade in `/trades/{tradeId}` must reference an existing order and token, set `takerUid == request.auth.uid` on create, and atomically verify the order exists via `existsAfter()`. Only `makerUid` can flip `makerClaimed` from `false` to `true`.
4. **Wallet Isolation**: `/wallets/{walletId}` is strictly restricted to `walletId == request.auth.uid` and `ownerId == request.auth.uid` for all reads and writes. No user can inspect or mutate another user's escrow wallet.
5. **Price Config Isolation**: `/priceConfigs/{configId}` is strictly owned by `ownerId == request.auth.uid` and must reference an existing token.
6. **Temporal Integrity**: `createdAt` and `updatedAt` must strictly equal `request.time`.

## 2. Dirty Dozen Adversarial Payloads
1. **Unverified Email Write**: Create `/tokens/0_0_999` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Identity Spoofing on Order**: Create `/orders/ord_1` with `makerUid: "victim_uid"` while authenticated as `"attacker_uid"` -> `PERMISSION_DENIED`.
3. **Shadow Ghost Field on Token**: Create `/tokens/0_0_888` with extra field `isOfficial: true` -> `PERMISSION_DENIED`.
4. **Path ID Poisoning**: Create `/orders/invalid.id.with.dots` or 200-char ID -> `PERMISSION_DENIED`.
5. **Orphan Order Creation**: Create `/orders/ord_orphan` referencing nonexistent `tokenDocId: "0_0_000000"` -> `PERMISSION_DENIED`.
6. **Terminal State Resurrection**: Update an order with `status: "filled"` back to `status: "open"` -> `PERMISSION_DENIED`.
7. **Other User Order Cancellation**: Cancel `/orders/ord_bob` while signed in as Alice -> `PERMISSION_DENIED`.
8. **Invalid Fill Math**: Update `/orders/ord_1` setting `remainingAmount` higher than `existing().remainingAmount` -> `PERMISSION_DENIED`.
9. **Spoofed Taker Trade**: Create `/trades/tr_1` with `takerUid: "someone_else"` -> `PERMISSION_DENIED`.
10. **Unauthorized Wallet Read/Write**: Read or write `/wallets/bob_uid` while signed in as Alice -> `PERMISSION_DENIED`.
11. **Negative Escrow Balance**: Update `/wallets/alice_uid` with `hbarBalance: -50` -> `PERMISSION_DENIED`.
12. **Client Timestamp Forgery**: Create `/tokens/0_0_777` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
