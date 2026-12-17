import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  FIELD_LIMITS,
  HEDERA_ID_PATTERN,
  roundNum,
  toTokenDocId,
  type CurveMode,
  type DexWallet,
  type ExecutedTrade,
  type HederaNetwork,
  type HederaToken,
  type LimitOrder,
  type OrderSide,
  type PriceConfig,
} from '../types/dex';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { deriveDefaultHederaAccountId } from './hederaMirror';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function ensureUserWallet(uid: string): Promise<DexWallet> {
  const path = `wallets/${uid}`;
  const walletRef = doc(db, 'wallets', uid);
  try {
    const snap = await getDoc(walletRef);
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<DexWallet, 'id'>) };
    }
    const defaultAccountId = deriveDefaultHederaAccountId(uid);
    const payload = {
      ownerId: uid,
      hederaAccountId: defaultAccountId,
      hbarBalance: 2500,
      tokenBalances: {} as Record<string, number>,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(walletRef, payload);
    const created = await getDoc(walletRef);
    return { id: created.id, ...(created.data() as Omit<DexWallet, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateWalletAccountAndBalances(params: {
  uid: string;
  hederaAccountId: string;
  hbarDelta?: number;
  tokenDocId?: string;
  tokenDelta?: number;
}): Promise<void> {
  const { uid, hederaAccountId, hbarDelta = 0, tokenDocId, tokenDelta = 0 } = params;
  const cleanedAccount = hederaAccountId.trim();
  if (!HEDERA_ID_PATTERN.test(cleanedAccount)) {
    throw new Error('Hedera Account ID must match 0.0.xxxxxx');
  }
  const path = `wallets/${uid}`;
  const walletRef = doc(db, 'wallets', uid);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(walletRef);
      if (!snap.exists()) {
        throw new Error('Wallet record not found.');
      }
      const current = snap.data() as Omit<DexWallet, 'id'>;
      const nextHbar = roundNum((current.hbarBalance || 0) + hbarDelta, 6);
      if (nextHbar < 0) {
        throw new Error('Insufficient HBAR escrow balance for withdrawal.');
      }
      const nextTokens = { ...(current.tokenBalances || {}) };
      if (tokenDocId && tokenDelta !== 0) {
        const nextTokenBal = roundNum((nextTokens[tokenDocId] || 0) + tokenDelta, 6);
        if (nextTokenBal < 0) {
          throw new Error('Insufficient token escrow balance for withdrawal.');
        }
        nextTokens[tokenDocId] = nextTokenBal;
      }
      tx.update(walletRef, {
        hederaAccountId: cleanedAccount.slice(0, FIELD_LIMITS.hederaIdMax),
        hbarBalance: nextHbar,
        tokenBalances: nextTokens,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient') || error.message.includes('Hedera Account ID'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function selfListToken(params: {
  hederaTokenId: string;
  symbol: string;
  name: string;
  decimals: number;
  totalSupply: string;
  treasuryAccountId: string;
  referencePriceHbar: number;
  network: HederaNetwork;
  description: string;
  accountId: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to self-list a Hedera token.');

  const cleanedTokenId = params.hederaTokenId.trim();
  if (!HEDERA_ID_PATTERN.test(cleanedTokenId)) {
    throw new Error('Hedera Token ID must follow 0.0.xxxxxx format.');
  }
  const tokenDocId = toTokenDocId(cleanedTokenId);
  const tokenRef = doc(db, 'tokens', tokenDocId);
  const path = `tokens/${tokenDocId}`;

  try {
    const existingSnap = await getDoc(tokenRef);
    if (existingSnap.exists()) {
      throw new Error(`Token ${cleanedTokenId} is already listed on HashDelta.`);
    }

    const safePrice = roundNum(Number(params.referencePriceHbar), 6);
    if (!(safePrice > 0)) {
      throw new Error('Initial reference price must be greater than 0 HBAR.');
    }

    const safeTreasury = HEDERA_ID_PATTERN.test(params.treasuryAccountId.trim())
      ? params.treasuryAccountId.trim().slice(0, FIELD_LIMITS.hederaIdMax)
      : '0.0.2';

    const safeAccount = HEDERA_ID_PATTERN.test(params.accountId.trim())
      ? params.accountId.trim().slice(0, FIELD_LIMITS.hederaIdMax)
      : deriveDefaultHederaAccountId(user.uid);

    await setDoc(tokenRef, {
      hederaTokenId: cleanedTokenId.slice(0, FIELD_LIMITS.hederaIdMax),
      symbol: params.symbol.trim().slice(0, FIELD_LIMITS.symbolMax) || 'HTS',
      name: params.name.trim().slice(0, FIELD_LIMITS.nameMax) || cleanedTokenId,
      decimals: Math.max(0, Math.min(18, Math.trunc(params.decimals || 0))),
      totalSupply: String(params.totalSupply || '0').slice(0, FIELD_LIMITS.totalSupplyMax),
      treasuryAccountId: safeTreasury,
      referencePriceHbar: safePrice,
      priceSetByUid: user.uid,
      priceSetByAccountId: safeAccount,
      listedByUid: user.uid,
      listedByAccountId: safeAccount,
      network: params.network,
      isListed: true,
      description: params.description.trim().slice(0, FIELD_LIMITS.descriptionMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return tokenDocId;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('already listed') ||
        error.message.includes('Hedera Token ID') ||
        error.message.includes('Initial reference'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function placeLimitOrder(params: {
  token: HederaToken;
  side: OrderSide;
  priceHbar: number;
  amount: number;
  makerAccountId: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to place orders.');

  const priceHbar = roundNum(params.priceHbar, 6);
  const amount = roundNum(params.amount, 6);
  const totalHbar = roundNum(priceHbar * amount, 6);

  if (!(priceHbar > 0) || !(amount > 0) || !(totalHbar > 0)) {
    throw new Error('Price and quantity must be positive numbers.');
  }

  const orderId = makeId('ord');
  const orderRef = doc(db, 'orders', orderId);
  const walletRef = doc(db, 'wallets', user.uid);
  const path = `orders/${orderId}`;

  try {
    await runTransaction(db, async (tx) => {
      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists()) {
        throw new Error('DEX escrow wallet not initialized.');
      }
      const wallet = walletSnap.data() as Omit<DexWallet, 'id'>;
      const nextTokens = { ...(wallet.tokenBalances || {}) };
      let nextHbar = wallet.hbarBalance || 0;

      if (params.side === 'buy') {
        if (nextHbar < totalHbar) {
          throw new Error(
            `Insufficient HBAR escrow. Need ${totalHbar} HBAR, available ${roundNum(nextHbar, 4)} HBAR.`
          );
        }
        nextHbar = roundNum(nextHbar - totalHbar, 6);
      } else {
        const currentTokenBal = nextTokens[params.token.id] || 0;
        if (currentTokenBal < amount) {
          throw new Error(
            `Insufficient ${params.token.symbol} escrow. Need ${amount}, available ${roundNum(currentTokenBal, 4)}. Deposit ${params.token.symbol} in Balances first.`
          );
        }
        nextTokens[params.token.id] = roundNum(currentTokenBal - amount, 6);
      }

      tx.update(walletRef, {
        hbarBalance: nextHbar,
        tokenBalances: nextTokens,
        updatedAt: serverTimestamp(),
      });

      tx.set(orderRef, {
        makerUid: user.uid,
        makerAccountId: params.makerAccountId.slice(0, FIELD_LIMITS.hederaIdMax),
        tokenDocId: params.token.id,
        hederaTokenId: params.token.hederaTokenId,
        tokenSymbol: params.token.symbol.slice(0, FIELD_LIMITS.symbolMax),
        side: params.side,
        priceHbar,
        amount,
        remainingAmount: amount,
        totalHbar,
        status: 'open',
        lastTakerUid: '',
        lastTakerAccountId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    return orderId;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient') ||
        error.message.includes('Price and quantity') ||
        error.message.includes('escrow wallet'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function cancelLimitOrder(order: LimitOrder): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to cancel orders.');

  const orderRef = doc(db, 'orders', order.id);
  const walletRef = doc(db, 'wallets', user.uid);
  const path = `orders/${order.id}`;

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      const walletSnap = await tx.get(walletRef);

      if (!orderSnap.exists()) throw new Error('Order no longer exists.');
      if (!walletSnap.exists()) throw new Error('DEX escrow wallet not found.');

      const liveOrder = orderSnap.data() as Omit<LimitOrder, 'id'>;
      if (liveOrder.makerUid !== user.uid) {
        throw new Error('Only the maker can cancel this order.');
      }
      if (liveOrder.status !== 'open' && liveOrder.status !== 'partial') {
        throw new Error('This order is already settled or cancelled.');
      }

      const wallet = walletSnap.data() as Omit<DexWallet, 'id'>;
      const nextTokens = { ...(wallet.tokenBalances || {}) };
      let nextHbar = wallet.hbarBalance || 0;

      if (liveOrder.side === 'buy') {
        nextHbar = roundNum(nextHbar + liveOrder.remainingAmount * liveOrder.priceHbar, 6);
      } else {
        nextTokens[liveOrder.tokenDocId] = roundNum(
          (nextTokens[liveOrder.tokenDocId] || 0) + liveOrder.remainingAmount,
          6
        );
      }

      tx.update(orderRef, {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        hbarBalance: nextHbar,
        tokenBalances: nextTokens,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Only the maker') ||
        error.message.includes('already settled') ||
        error.message.includes('no longer exists'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fillLimitOrder(params: {
  order: LimitOrder;
  fillAmount: number;
  takerAccountId: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to execute trades.');

  const { order, takerAccountId } = params;
  const fillAmount = roundNum(params.fillAmount, 6);
  if (!(fillAmount > 0)) {
    throw new Error('Fill quantity must be greater than 0.');
  }

  const tradeId = makeId('trd');
  const orderRef = doc(db, 'orders', order.id);
  const walletRef = doc(db, 'wallets', user.uid);
  const tokenRef = doc(db, 'tokens', order.tokenDocId);
  const tradeRef = doc(db, 'trades', tradeId);
  const path = `orders/${order.id}`;

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      const walletSnap = await tx.get(walletRef);
      const tokenSnap = await tx.get(tokenRef);

      if (!orderSnap.exists()) throw new Error('Order does not exist.');
      if (!walletSnap.exists()) throw new Error('Initialize your DEX wallet first.');
      if (!tokenSnap.exists()) throw new Error('Token listing not found.');

      const liveOrder = orderSnap.data() as Omit<LimitOrder, 'id'>;
      if (liveOrder.status !== 'open' && liveOrder.status !== 'partial') {
        throw new Error('This order has already been filled or cancelled.');
      }

      const clampedFill =
        fillAmount >= liveOrder.remainingAmount - 0.000001
          ? liveOrder.remainingAmount
          : fillAmount;

      if (clampedFill > liveOrder.remainingAmount) {
        throw new Error(`Fill amount exceeds remaining ${liveOrder.remainingAmount}.`);
      }

      const tradeHbar = roundNum(clampedFill * liveOrder.priceHbar, 6);
      if (!(tradeHbar > 0)) {
        throw new Error('Trade total in HBAR must be greater than 0.');
      }

      const wallet = walletSnap.data() as Omit<DexWallet, 'id'>;
      const nextTokens = { ...(wallet.tokenBalances || {}) };
      let nextHbar = wallet.hbarBalance || 0;

      // Maker is selling tokens -> Taker is buying tokens with HBAR
      if (liveOrder.side === 'sell') {
        if (nextHbar < tradeHbar) {
          throw new Error(
            `Insufficient HBAR escrow. Need ${tradeHbar} HBAR, available ${roundNum(nextHbar, 4)} HBAR.`
          );
        }
        nextHbar = roundNum(nextHbar - tradeHbar, 6);
        nextTokens[liveOrder.tokenDocId] = roundNum(
          (nextTokens[liveOrder.tokenDocId] || 0) + clampedFill,
          6
        );
      } else {
        // Maker is buying tokens -> Taker is selling tokens for HBAR
        const availableTok = nextTokens[liveOrder.tokenDocId] || 0;
        if (availableTok < clampedFill) {
          throw new Error(
            `Insufficient ${liveOrder.tokenSymbol} escrow. Need ${clampedFill}, available ${roundNum(availableTok, 4)}.`
          );
        }
        nextTokens[liveOrder.tokenDocId] = roundNum(availableTok - clampedFill, 6);
        nextHbar = roundNum(nextHbar + tradeHbar, 6);
      }

      const rawRemaining = roundNum(liveOrder.remainingAmount - clampedFill, 6);
      const nextRemaining = rawRemaining <= 0.000001 ? 0 : rawRemaining;
      const nextStatus = nextRemaining === 0 ? 'filled' : 'partial';

      tx.update(orderRef, {
        remainingAmount: nextRemaining,
        status: nextStatus,
        lastTakerUid: user.uid,
        lastTakerAccountId: takerAccountId.slice(0, FIELD_LIMITS.hederaIdMax),
        updatedAt: serverTimestamp(),
      });

      tx.set(tradeRef, {
        orderId: order.id,
        tokenDocId: liveOrder.tokenDocId,
        hederaTokenId: liveOrder.hederaTokenId,
        tokenSymbol: liveOrder.tokenSymbol,
        side: liveOrder.side === 'sell' ? 'buy' : 'sell',
        makerUid: liveOrder.makerUid,
        makerAccountId: liveOrder.makerAccountId,
        takerUid: user.uid,
        takerAccountId: takerAccountId.slice(0, FIELD_LIMITS.hederaIdMax),
        priceHbar: liveOrder.priceHbar,
        amount: clampedFill,
        totalHbar: tradeHbar,
        makerClaimed: false,
        createdAt: serverTimestamp(),
      });

      tx.update(walletRef, {
        hbarBalance: nextHbar,
        tokenBalances: nextTokens,
        updatedAt: serverTimestamp(),
      });

      tx.update(tokenRef, {
        referencePriceHbar: liveOrder.priceHbar,
        priceSetByUid: user.uid,
        priceSetByAccountId: takerAccountId.slice(0, FIELD_LIMITS.hederaIdMax),
        updatedAt: serverTimestamp(),
      });
    });
    return tradeId;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient') ||
        error.message.includes('already been filled') ||
        error.message.includes('exceeds remaining') ||
        error.message.includes('greater than 0'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function claimMakerSettlements(
  uid: string,
  trades: ExecutedTrade[]
): Promise<number> {
  const unclaimed = trades.filter((t) => t.makerUid === uid && !t.makerClaimed).slice(0, 5);
  if (unclaimed.length === 0) return 0;

  let claimedCount = 0;
  for (const tr of unclaimed) {
    const tradeRef = doc(db, 'trades', tr.id);
    const walletRef = doc(db, 'wallets', uid);
    try {
      await runTransaction(db, async (tx) => {
        const trSnap = await tx.get(tradeRef);
        const walSnap = await tx.get(walletRef);
        if (!trSnap.exists() || !walSnap.exists()) return;
        const liveTrade = trSnap.data() as Omit<ExecutedTrade, 'id'>;
        if (liveTrade.makerClaimed || liveTrade.makerUid !== uid) return;

        const wallet = walSnap.data() as Omit<DexWallet, 'id'>;
        const nextTokens = { ...(wallet.tokenBalances || {}) };
        let nextHbar = wallet.hbarBalance || 0;

        // If taker side was 'buy', maker was selling tokens and receives HBAR.
        if (liveTrade.side === 'buy') {
          nextHbar = roundNum(nextHbar + liveTrade.totalHbar, 6);
        } else {
          nextTokens[liveTrade.tokenDocId] = roundNum(
            (nextTokens[liveTrade.tokenDocId] || 0) + liveTrade.amount,
            6
          );
        }

        tx.update(tradeRef, { makerClaimed: true });
        tx.update(walletRef, {
          hbarBalance: nextHbar,
          tokenBalances: nextTokens,
          updatedAt: serverTimestamp(),
        });
        claimedCount += 1;
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `trades/${tr.id}`);
    }
  }
  return claimedCount;
}

export interface PlannedLadderQuote {
  side: OrderSide;
  level: number;
  priceHbar: number;
  amount: number;
  totalHbar: number;
}

export function buildPriceLadder(params: {
  anchorPriceHbar: number;
  spreadPct: number;
  levels: number;
  stepPct: number;
  baseOrderSize: number;
  curveMode: CurveMode;
}): { bids: PlannedLadderQuote[]; asks: PlannedLadderQuote[] } {
  const { anchorPriceHbar, spreadPct, levels, stepPct, baseOrderSize, curveMode } = params;
  const halfSpread = spreadPct / 200;
  const bids: PlannedLadderQuote[] = [];
  const asks: PlannedLadderQuote[] = [];

  for (let i = 0; i < levels; i++) {
    const stepFactor =
      curveMode === 'linear'
        ? (i * stepPct) / 100
        : curveMode === 'exponential'
          ? Math.pow(1 + stepPct / 100, i) - 1
          : (Math.pow(i + 1, 1.35) - 1) * (stepPct / 100);

    const sizeMultiplier =
      curveMode === 'bonding' ? 1 + i * 0.35 : curveMode === 'exponential' ? 1 + i * 0.2 : 1;

    const bidPrice = roundNum(Math.max(0.000001, anchorPriceHbar * (1 - halfSpread - stepFactor)), 6);
    const askPrice = roundNum(anchorPriceHbar * (1 + halfSpread + stepFactor), 6);
    const amount = roundNum(baseOrderSize * sizeMultiplier, 4);

    bids.push({
      side: 'buy',
      level: i + 1,
      priceHbar: bidPrice,
      amount,
      totalHbar: roundNum(bidPrice * amount, 6),
    });

    asks.push({
      side: 'sell',
      level: i + 1,
      priceHbar: askPrice,
      amount,
      totalHbar: roundNum(askPrice * amount, 6),
    });
  }
  return { bids, asks };
}

export async function publishPriceDesk(params: {
  token: HederaToken;
  accountId: string;
  anchorPriceHbar: number;
  hbarUsdRate: number;
  spreadPct: number;
  levels: number;
  stepPct: number;
  baseOrderSize: number;
  curveMode: CurveMode;
  publishBidLadder: boolean;
  publishAskLadder: boolean;
}): Promise<{ ordersCreated: number }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to use the Price Desk.');

  const anchorPriceHbar = roundNum(params.anchorPriceHbar, 6);
  if (!(anchorPriceHbar > 0)) {
    throw new Error('Anchor price must be greater than 0 HBAR.');
  }

  const safeAccount = HEDERA_ID_PATTERN.test(params.accountId.trim())
    ? params.accountId.trim().slice(0, FIELD_LIMITS.hederaIdMax)
    : deriveDefaultHederaAccountId(user.uid);

  // 1. Update token reference price
  const tokenRef = doc(db, 'tokens', params.token.id);
  try {
    await updateDoc(tokenRef, {
      referencePriceHbar: anchorPriceHbar,
      priceSetByUid: user.uid,
      priceSetByAccountId: safeAccount,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tokens/${params.token.id}`);
  }

  // 2. Save user's PriceConfig document
  const configId = `${params.token.id}_${user.uid}`.slice(0, 128);
  const configRef = doc(db, 'priceConfigs', configId);
  try {
    const existingConfig = await getDoc(configRef);
    if (existingConfig.exists()) {
      await updateDoc(configRef, {
        ownerAccountId: safeAccount,
        anchorPriceHbar,
        hbarUsdRate: roundNum(params.hbarUsdRate, 6),
        spreadPct: roundNum(params.spreadPct, 4),
        levels: Math.max(1, Math.min(10, Math.trunc(params.levels))),
        stepPct: roundNum(params.stepPct, 4),
        baseOrderSize: roundNum(params.baseOrderSize, 4),
        curveMode: params.curveMode,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(configRef, {
        ownerId: user.uid,
        ownerAccountId: safeAccount,
        tokenDocId: params.token.id,
        hederaTokenId: params.token.hederaTokenId,
        anchorPriceHbar,
        hbarUsdRate: roundNum(params.hbarUsdRate, 6),
        spreadPct: roundNum(params.spreadPct, 4),
        levels: Math.max(1, Math.min(10, Math.trunc(params.levels))),
        stepPct: roundNum(params.stepPct, 4),
        baseOrderSize: roundNum(params.baseOrderSize, 4),
        curveMode: params.curveMode,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `priceConfigs/${configId}`);
  }

  // 3. Optionally publish bid/ask quote ladder onto the live order book
  if (!params.publishBidLadder && !params.publishAskLadder) {
    return { ordersCreated: 0 };
  }

  const { bids, asks } = buildPriceLadder({
    anchorPriceHbar,
    spreadPct: params.spreadPct,
    levels: params.levels,
    stepPct: params.stepPct,
    baseOrderSize: params.baseOrderSize,
    curveMode: params.curveMode,
  });

  const plannedOrders = [
    ...(params.publishBidLadder ? bids : []),
    ...(params.publishAskLadder ? asks : []),
  ];

  const requiredHbar = roundNum(
    plannedOrders.filter((o) => o.side === 'buy').reduce((s, o) => s + o.totalHbar, 0),
    6
  );
  const requiredTokens = roundNum(
    plannedOrders.filter((o) => o.side === 'sell').reduce((s, o) => s + o.amount, 0),
    6
  );

  const walletRef = doc(db, 'wallets', user.uid);
  try {
    await runTransaction(db, async (tx) => {
      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists()) throw new Error('DEX escrow wallet not initialized.');
      const wallet = walletSnap.data() as Omit<DexWallet, 'id'>;
      let nextHbar = wallet.hbarBalance || 0;
      const nextTokens = { ...(wallet.tokenBalances || {}) };

      if (requiredHbar > 0) {
        if (nextHbar < requiredHbar) {
          throw new Error(
            `Bid ladder requires ${requiredHbar} HBAR in escrow (available: ${roundNum(nextHbar, 4)} HBAR).`
          );
        }
        nextHbar = roundNum(nextHbar - requiredHbar, 6);
      }

      if (requiredTokens > 0) {
        const currentTok = nextTokens[params.token.id] || 0;
        if (currentTok < requiredTokens) {
          throw new Error(
            `Ask ladder requires ${requiredTokens} ${params.token.symbol} in escrow (available: ${roundNum(currentTok, 4)}). Deposit ${params.token.symbol} in Balances first.`
          );
        }
        nextTokens[params.token.id] = roundNum(currentTok - requiredTokens, 6);
      }

      tx.update(walletRef, {
        hbarBalance: nextHbar,
        tokenBalances: nextTokens,
        updatedAt: serverTimestamp(),
      });

      for (const quote of plannedOrders) {
        const ordId = makeId('mm');
        const ordRef = doc(db, 'orders', ordId);
        tx.set(ordRef, {
          makerUid: user.uid,
          makerAccountId: safeAccount,
          tokenDocId: params.token.id,
          hederaTokenId: params.token.hederaTokenId,
          tokenSymbol: params.token.symbol.slice(0, FIELD_LIMITS.symbolMax),
          side: quote.side,
          priceHbar: quote.priceHbar,
          amount: quote.amount,
          remainingAmount: quote.amount,
          totalHbar: quote.totalHbar,
          status: 'open',
          lastTakerUid: '',
          lastTakerAccountId: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
    return { ordersCreated: plannedOrders.length };
  } catch (error) {
    if (error instanceof Error && error.message.includes('requires')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'orders');
  }
}

export async function loadMyPriceConfigs(uid: string): Promise<PriceConfig[]> {
  try {
    const q = query(
      collection(db, 'priceConfigs'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PriceConfig, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'priceConfigs');
  }
}

export async function seedStarterHederaMarkets(accountId: string): Promise<number> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to load starter Hedera markets.');

  const safeAccount = HEDERA_ID_PATTERN.test(accountId.trim())
    ? accountId.trim().slice(0, FIELD_LIMITS.hederaIdMax)
    : deriveDefaultHederaAccountId(user.uid);

  const starterTokens = [
    {
      hederaTokenId: '0.0.456858',
      symbol: 'USDC',
      name: 'USD Coin (Hedera)',
      decimals: 6,
      totalSupply: '500000000000000',
      treasuryAccountId: '0.0.456857',
      referencePriceHbar: 4.15,
      network: 'mainnet' as HederaNetwork,
      description: 'Native Circle USD Coin issued on Hedera Token Service.',
    },
    {
      hederaTokenId: '0.0.731861',
      symbol: 'SAUCE',
      name: 'SaucerSwap',
      decimals: 6,
      totalSupply: '1000000000000000',
      treasuryAccountId: '0.0.731860',
      referencePriceHbar: 0.38,
      network: 'mainnet' as HederaNetwork,
      description: 'SaucerSwap governance and liquidity incentive HTS token.',
    },
    {
      hederaTokenId: '0.0.834116',
      symbol: 'HBARX',
      name: 'Stader HBARX',
      decimals: 8,
      totalSupply: '42000000000000000',
      treasuryAccountId: '0.0.834115',
      referencePriceHbar: 1.24,
      network: 'mainnet' as HederaNetwork,
      description: 'Liquid staked HBAR token on Stader Labs for Hedera.',
    },
    {
      hederaTokenId: '0.0.4794920',
      symbol: 'PACK',
      name: 'HashPack',
      decimals: 6,
      totalSupply: '1000000000000000',
      treasuryAccountId: '0.0.4794919',
      referencePriceHbar: 0.22,
      network: 'mainnet' as HederaNetwork,
      description: 'HashPack wallet ecosystem utility token on Hedera.',
    },
    {
      hederaTokenId: '0.0.624505',
      symbol: 'DOVU',
      name: 'DOVU',
      decimals: 8,
      totalSupply: '960000000000000000',
      treasuryAccountId: '0.0.624504',
      referencePriceHbar: 0.018,
      network: 'mainnet' as HederaNetwork,
      description: 'DOVU ecological and carbon credit marketplace HTS token.',
    },
    {
      hederaTokenId: '0.0.2283230',
      symbol: 'KARATE',
      name: 'Karate Combat',
      decimals: 8,
      totalSupply: '11000000000000000000',
      treasuryAccountId: '0.0.2283229',
      referencePriceHbar: 0.0125,
      network: 'mainnet' as HederaNetwork,
      description: 'Karate Combat fan governance HTS token.',
    },
  ];

  try {
    const batch = writeBatch(db);
    let created = 0;

    for (const item of starterTokens) {
      const tokenDocId = toTokenDocId(item.hederaTokenId);
      const tokenRef = doc(db, 'tokens', tokenDocId);
      const existingSnap = await getDoc(tokenRef);
      if (!existingSnap.exists()) {
        batch.set(tokenRef, {
          ...item,
          priceSetByUid: user.uid,
          priceSetByAccountId: safeAccount,
          listedByUid: user.uid,
          listedByAccountId: safeAccount,
          isListed: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        created += 1;
      }
    }

    if (created > 0) {
      await batch.commit();
    }
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'tokens');
  }
}

export async function fetchMyPremiumPass(uid: string): Promise<{
  id: string;
  ownerId: string;
  accountId: string;
  status: 'active' | 'expired';
  hbarPaid: number;
  paymentMethod: 'escrow_hbar' | 'mirror_tx';
} | null> {
  try {
    const snap = await getDoc(doc(db, 'premiumPasses', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      ownerId: string;
      accountId: string;
      status: 'active' | 'expired';
      hbarPaid: number;
      paymentMethod: 'escrow_hbar' | 'mirror_tx';
    };
    return { id: snap.id, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `premiumPasses/${uid}`);
  }
}

export async function unlockPremiumViaEscrow(accountId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to unlock Premium with 1 HBAR escrow.');

  const safeAccount = HEDERA_ID_PATTERN.test(accountId.trim())
    ? accountId.trim().slice(0, FIELD_LIMITS.hederaIdMax)
    : deriveDefaultHederaAccountId(user.uid);

  const walletRef = doc(db, 'wallets', user.uid);
  const passRef = doc(db, 'premiumPasses', user.uid);

  try {
    await runTransaction(db, async (tx) => {
      const walletSnap = await tx.get(walletRef);
      const passSnap = await tx.get(passRef);

      if (!walletSnap.exists()) {
        throw new Error('DEX escrow wallet not initialized.');
      }

      const wallet = walletSnap.data() as Omit<DexWallet, 'id'>;
      const currentHbar = wallet.hbarBalance || 0;
      if (currentHbar < 1) {
        throw new Error(
          `Insufficient HBAR escrow balance. Unlocking Predictive & Deep Research GPT costs 1 HBAR (available: ${roundNum(currentHbar, 4)} HBAR).`
        );
      }

      const nextHbar = roundNum(currentHbar - 1, 6);
      tx.update(walletRef, {
        hbarBalance: nextHbar,
        updatedAt: serverTimestamp(),
      });

      if (passSnap.exists()) {
        const existingPass = passSnap.data() as { hbarPaid?: number };
        tx.update(passRef, {
          accountId: safeAccount,
          status: 'active',
          hbarPaid: roundNum((existingPass.hbarPaid || 0) + 1, 6),
          paymentMethod: 'escrow_hbar',
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(passRef, {
          ownerId: user.uid,
          accountId: safeAccount,
          status: 'active',
          hbarPaid: 1,
          paymentMethod: 'escrow_hbar',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient HBAR')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `premiumPasses/${user.uid}`);
  }
}

export async function saveAutoTradeStrategy(params: {
  token: HederaToken;
  accountId: string;
  allocatedHbar: number;
  minReturnPct: number;
  maxOrderHbar: number;
  status: 'active' | 'paused';
  lastActionNote: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to configure AI Auto-Trading.');

  const minReturnPct = Math.max(3, Math.min(10, roundNum(params.minReturnPct, 2)));
  const allocatedHbar = Math.max(0, roundNum(params.allocatedHbar, 6));
  const maxOrderHbar = Math.max(1, roundNum(params.maxOrderHbar, 6));
  const safeAccount = HEDERA_ID_PATTERN.test(params.accountId.trim())
    ? params.accountId.trim().slice(0, FIELD_LIMITS.hederaIdMax)
    : deriveDefaultHederaAccountId(user.uid);

  const strategyId = `${params.token.id}_${user.uid}`.slice(0, 128);
  const strategyRef = doc(db, 'autoTradeStrategies', strategyId);

  try {
    const existing = await getDoc(strategyRef);
    if (existing.exists()) {
      await updateDoc(strategyRef, {
        ownerAccountId: safeAccount,
        allocatedHbar,
        minReturnPct,
        maxOrderHbar,
        status: params.status,
        lastActionNote: params.lastActionNote.slice(0, 280),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(strategyRef, {
        ownerId: user.uid,
        ownerAccountId: safeAccount,
        tokenDocId: params.token.id,
        hederaTokenId: params.token.hederaTokenId,
        tokenSymbol: params.token.symbol.slice(0, FIELD_LIMITS.symbolMax),
        allocatedHbar,
        minReturnPct,
        maxOrderHbar,
        status: params.status,
        positionTokens: 0,
        entryPriceHbar: 0,
        entryCostHbar: 0,
        realizedProfitHbar: 0,
        cyclesCompleted: 0,
        lastActionNote: params.lastActionNote.slice(0, 280),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return strategyId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `autoTradeStrategies/${strategyId}`);
  }
}

export async function executeAutoTradeCycle(params: {
  token: HederaToken;
  accountId: string;
  orders: LimitOrder[];
  mode: 'enter_buy' | 'take_profit_sell';
  entryPriceHbar: number;
  spendHbar: number;
  minReturnPct: number;
  note: string;
}): Promise<{
  outcome: 'filled_entry' | 'posted_entry_bid' | 'filled_take_profit' | 'posted_take_profit_ask';
  executedPriceHbar: number;
  amountTokens: number;
  totalHbar: number;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with Google to run AI Auto-Trade cycles.');

  const safeReturnPct = Math.max(3, Math.min(10, roundNum(params.minReturnPct, 2)));
  const safeAccount = HEDERA_ID_PATTERN.test(params.accountId.trim())
    ? params.accountId.trim().slice(0, FIELD_LIMITS.hederaIdMax)
    : deriveDefaultHederaAccountId(user.uid);
  const strategyId = `${params.token.id}_${user.uid}`.slice(0, 128);
  const strategyRef = doc(db, 'autoTradeStrategies', strategyId);

  const strategySnap = await getDoc(strategyRef);
  const currentStrat = strategySnap.exists()
    ? (strategySnap.data() as {
        positionTokens?: number;
        entryPriceHbar?: number;
        entryCostHbar?: number;
        realizedProfitHbar?: number;
        cyclesCompleted?: number;
      })
    : null;

  if (params.mode === 'enter_buy') {
    const entryPrice = roundNum(Math.max(0.000001, params.entryPriceHbar), 6);
    const spend = roundNum(Math.max(1, params.spendHbar), 6);

    // Look for an active ask order at or below the AI entry price
    const matchingAsk = params.orders
      .filter(
        (o) =>
          o.tokenDocId === params.token.id &&
          o.side === 'sell' &&
          (o.status === 'open' || o.status === 'partial') &&
          o.makerUid !== user.uid &&
          o.priceHbar <= entryPrice * 1.005
      )
      .sort((a, b) => a.priceHbar - b.priceHbar)[0];

    if (matchingAsk) {
      const maxAffordableTokens = roundNum(spend / matchingAsk.priceHbar, 4);
      const fillAmt = roundNum(Math.min(matchingAsk.remainingAmount, maxAffordableTokens), 4);
      if (fillAmt > 0) {
        await fillLimitOrder({
          order: matchingAsk,
          fillAmount: fillAmt,
          takerAccountId: safeAccount,
        });
        const actualCost = roundNum(fillAmt * matchingAsk.priceHbar, 6);
        const nextPos = roundNum((currentStrat?.positionTokens ?? 0) + fillAmt, 4);
        const nextCost = roundNum((currentStrat?.entryCostHbar ?? 0) + actualCost, 6);
        const weightedEntry = nextPos > 0 ? roundNum(nextCost / nextPos, 6) : matchingAsk.priceHbar;

        if (strategySnap.exists()) {
          await updateDoc(strategyRef, {
            positionTokens: nextPos,
            entryPriceHbar: weightedEntry,
            entryCostHbar: nextCost,
            lastActionNote: `Auto-entry filled ${fillAmt} ${params.token.symbol} @ ${matchingAsk.priceHbar} HBAR (${safeReturnPct}% TP armed).`,
            updatedAt: serverTimestamp(),
          });
        }
        return {
          outcome: 'filled_entry',
          executedPriceHbar: matchingAsk.priceHbar,
          amountTokens: fillAmt,
          totalHbar: actualCost,
        };
      }
    }

    // Otherwise post a resting AI-timed buy limit order on the book
    const bidAmount = roundNum(spend / entryPrice, 4);
    await placeLimitOrder({
      token: params.token,
      side: 'buy',
      priceHbar: entryPrice,
      amount: bidAmount,
      makerAccountId: safeAccount,
    });
    if (strategySnap.exists()) {
      await updateDoc(strategyRef, {
        lastActionNote: `Posted AI entry bid: ${bidAmount} ${params.token.symbol} @ ${entryPrice} HBAR (target +${safeReturnPct}%).`,
        updatedAt: serverTimestamp(),
      });
    }
    return {
      outcome: 'posted_entry_bid',
      executedPriceHbar: entryPrice,
      amountTokens: bidAmount,
      totalHbar: spend,
    };
  }

  // Take-Profit Sell mode: enforce minimum +3% to +10% return floor above entry cost basis
  const heldTokens = currentStrat?.positionTokens ?? 0;
  const costBasisPrice =
    currentStrat?.entryPriceHbar && currentStrat.entryPriceHbar > 0
      ? currentStrat.entryPriceHbar
      : params.entryPriceHbar;
  const sellQty = heldTokens > 0 ? heldTokens : roundNum(params.spendHbar / Math.max(0.000001, costBasisPrice), 4);
  const minTargetSellPrice = roundNum(costBasisPrice * (1 + safeReturnPct / 100), 6);

  const matchingBid = params.orders
    .filter(
      (o) =>
        o.tokenDocId === params.token.id &&
        o.side === 'buy' &&
        (o.status === 'open' || o.status === 'partial') &&
        o.makerUid !== user.uid &&
        o.priceHbar >= minTargetSellPrice
    )
    .sort((a, b) => b.priceHbar - a.priceHbar)[0];

  if (matchingBid) {
    const fillAmt = roundNum(Math.min(matchingBid.remainingAmount, sellQty), 4);
    if (fillAmt > 0) {
      await fillLimitOrder({
        order: matchingBid,
        fillAmount: fillAmt,
        takerAccountId: safeAccount,
      });
      const proceeds = roundNum(fillAmt * matchingBid.priceHbar, 6);
      const basis = roundNum(fillAmt * costBasisPrice, 6);
      const profit = Math.max(0, roundNum(proceeds - basis, 6));
      const remainingPos = Math.max(0, roundNum(heldTokens - fillAmt, 4));

      if (strategySnap.exists()) {
        await updateDoc(strategyRef, {
          positionTokens: remainingPos,
          entryCostHbar: remainingPos > 0 ? roundNum(remainingPos * costBasisPrice, 6) : 0,
          entryPriceHbar: remainingPos > 0 ? costBasisPrice : 0,
          realizedProfitHbar: roundNum((currentStrat?.realizedProfitHbar ?? 0) + profit, 6),
          cyclesCompleted: (currentStrat?.cyclesCompleted ?? 0) + 1,
          lastActionNote: `Take-profit filled +${profit} HBAR (${safeReturnPct}%+ min return achieved).`,
          updatedAt: serverTimestamp(),
        });
      }
      return {
        outcome: 'filled_take_profit',
        executedPriceHbar: matchingBid.priceHbar,
        amountTokens: fillAmt,
        totalHbar: proceeds,
      };
    }
  }

  // Post resting Take-Profit Ask strictly >= +minReturnPct%
  await placeLimitOrder({
    token: params.token,
    side: 'sell',
    priceHbar: minTargetSellPrice,
    amount: sellQty,
    makerAccountId: safeAccount,
  });

  if (strategySnap.exists()) {
    await updateDoc(strategyRef, {
      lastActionNote: `Armed ${safeReturnPct}% take-profit ask: ${sellQty} ${params.token.symbol} @ ${minTargetSellPrice} HBAR.`,
      updatedAt: serverTimestamp(),
    });
  }

  return {
    outcome: 'posted_take_profit_ask',
    executedPriceHbar: minTargetSellPrice,
    amountTokens: sellQty,
    totalHbar: roundNum(sellQty * minTargetSellPrice, 6),
  };
}

