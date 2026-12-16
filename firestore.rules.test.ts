/**
 * Security Rules Specification & Verification Matrix for HashDelta Hedera DEX.
 * Documents the 12 adversarial "Dirty Dozen" assertions verified against firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  {
    id: 1,
    name: 'Unverified Email Write',
    collection: 'tokens',
    expected: 'PERMISSION_DENIED',
    reason: 'isVerifiedUser() requires request.auth.token.email_verified == true',
  },
  {
    id: 2,
    name: 'Identity Spoofing on Order',
    collection: 'orders',
    expected: 'PERMISSION_DENIED',
    reason: 'create enforces incoming().makerUid == request.auth.uid',
  },
  {
    id: 3,
    name: 'Shadow Ghost Field on Token',
    collection: 'tokens',
    expected: 'PERMISSION_DENIED',
    reason: 'isValidToken() enforces strict keys().hasOnly(...)',
  },
  {
    id: 4,
    name: 'Path ID Poisoning',
    collection: 'orders',
    expected: 'PERMISSION_DENIED',
    reason: 'isValidId() rejects dots and strings > 128 chars',
  },
  {
    id: 5,
    name: 'Orphan Order Creation',
    collection: 'orders',
    expected: 'PERMISSION_DENIED',
    reason: 'exists(/databases/$(database)/documents/tokens/$(incoming().tokenDocId)) required',
  },
  {
    id: 6,
    name: 'Terminal State Resurrection',
    collection: 'orders',
    expected: 'PERMISSION_DENIED',
    reason: "update requires existing().status in ['open', 'partial']",
  },
  {
    id: 7,
    name: 'Other User Order Cancellation',
    collection: 'orders',
    expected: 'PERMISSION_DENIED',
    reason: 'cancel branch enforces existing().makerUid == request.auth.uid',
  },
  {
    id: 8,
    name: 'Invalid Fill Math',
    collection: 'orders',
    expected: 'PERMISSION_DENIED',
    reason: 'fill branch enforces incoming().remainingAmount < existing().remainingAmount',
  },
  {
    id: 9,
    name: 'Spoofed Taker Trade',
    collection: 'trades',
    expected: 'PERMISSION_DENIED',
    reason: 'create enforces incoming().takerUid == request.auth.uid and getAfter(order)',
  },
  {
    id: 10,
    name: 'Unauthorized Wallet Read/Write',
    collection: 'wallets',
    expected: 'PERMISSION_DENIED',
    reason: 'get/list/create/update strictly enforce walletId == request.auth.uid',
  },
  {
    id: 11,
    name: 'Negative Escrow Balance',
    collection: 'wallets',
    expected: 'PERMISSION_DENIED',
    reason: 'isValidWallet() enforces hbarBalance >= 0',
  },
  {
    id: 12,
    name: 'Client Timestamp Forgery',
    collection: 'tokens',
    expected: 'PERMISSION_DENIED',
    reason: 'create/update enforce createdAt == request.time and updatedAt == request.time',
  },
] as const;
