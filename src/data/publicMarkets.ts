import type { ExecutedTrade, HederaToken, LimitOrder } from '../types/dex';

/**
 * Public read-only market baseline so visitors can view the full EtherDelta / ForkDelta
 * order book, price charts, and trade tape immediately before signing in or connecting a wallet.
 * Once Firestore tokens/orders/trades exist, live Firestore data takes precedence seamlessly.
 */
export const PUBLIC_BASELINE_TOKENS: HederaToken[] = [
  {
    id: '0_0_731861',
    hederaTokenId: '0.0.731861',
    symbol: 'SAUCE',
    name: 'SaucerSwap',
    decimals: 6,
    totalSupply: '1000000000000000',
    treasuryAccountId: '0.0.731860',
    referencePriceHbar: 0.382,
    priceSetByUid: 'public_baseline',
    priceSetByAccountId: '0.0.731860',
    listedByUid: 'public_baseline',
    listedByAccountId: '0.0.731860',
    network: 'mainnet',
    isListed: true,
    description: 'SaucerSwap governance and liquidity incentive HTS token.',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: '0_0_456858',
    hederaTokenId: '0.0.456858',
    symbol: 'USDC',
    name: 'USD Coin (Hedera)',
    decimals: 6,
    totalSupply: '500000000000000',
    treasuryAccountId: '0.0.456857',
    referencePriceHbar: 4.15,
    priceSetByUid: 'public_baseline',
    priceSetByAccountId: '0.0.456857',
    listedByUid: 'public_baseline',
    listedByAccountId: '0.0.456857',
    network: 'mainnet',
    isListed: true,
    description: 'Native Circle USD Coin issued on Hedera Token Service.',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: '0_0_834116',
    hederaTokenId: '0.0.834116',
    symbol: 'HBARX',
    name: 'Stader HBARX',
    decimals: 8,
    totalSupply: '42000000000000000',
    treasuryAccountId: '0.0.834115',
    referencePriceHbar: 1.24,
    priceSetByUid: 'public_baseline',
    priceSetByAccountId: '0.0.834115',
    listedByUid: 'public_baseline',
    listedByAccountId: '0.0.834115',
    network: 'mainnet',
    isListed: true,
    description: 'Liquid staked HBAR token on Stader Labs for Hedera.',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: '0_0_4794920',
    hederaTokenId: '0.0.4794920',
    symbol: 'PACK',
    name: 'HashPack',
    decimals: 6,
    totalSupply: '1000000000000000',
    treasuryAccountId: '0.0.4794919',
    referencePriceHbar: 0.224,
    priceSetByUid: 'public_baseline',
    priceSetByAccountId: '0.0.4794919',
    listedByUid: 'public_baseline',
    listedByAccountId: '0.0.4794919',
    network: 'mainnet',
    isListed: true,
    description: 'HashPack wallet ecosystem utility token on Hedera.',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: '0_0_624505',
    hederaTokenId: '0.0.624505',
    symbol: 'DOVU',
    name: 'DOVU',
    decimals: 8,
    totalSupply: '960000000000000000',
    treasuryAccountId: '0.0.624504',
    referencePriceHbar: 0.0182,
    priceSetByUid: 'public_baseline',
    priceSetByAccountId: '0.0.624504',
    listedByUid: 'public_baseline',
    listedByAccountId: '0.0.624504',
    network: 'mainnet',
    isListed: true,
    description: 'DOVU ecological and carbon credit marketplace HTS token.',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: '0_0_2283230',
    hederaTokenId: '0.0.2283230',
    symbol: 'KARATE',
    name: 'Karate Combat',
    decimals: 8,
    totalSupply: '11000000000000000000',
    treasuryAccountId: '0.0.2283229',
    referencePriceHbar: 0.0125,
    priceSetByUid: 'public_baseline',
    priceSetByAccountId: '0.0.2283229',
    listedByUid: 'public_baseline',
    listedByAccountId: '0.0.2283229',
    network: 'mainnet',
    isListed: true,
    description: 'Karate Combat fan governance HTS token.',
    createdAt: null,
    updatedAt: null,
  },
];

export function buildPublicBaselineOrders(tokens: HederaToken[]): LimitOrder[] {
  const result: LimitOrder[] = [];
  for (const tok of tokens) {
    const p = tok.referencePriceHbar;
    const askSteps = [1.01, 1.025, 1.045, 1.07];
    const bidSteps = [0.99, 0.975, 0.955, 0.93];
    const baseAmt = p < 0.05 ? 25000 : p < 0.5 ? 2500 : 400;

    askSteps.forEach((mult, idx) => {
      const price = Number((p * mult).toFixed(6));
      const amt = Number((baseAmt * (1 + idx * 0.4)).toFixed(2));
      result.push({
        id: `pub_ask_${tok.id}_${idx}`,
        makerUid: 'public_baseline',
        makerAccountId: `0.0.${510200 + idx * 17}`,
        tokenDocId: tok.id,
        hederaTokenId: tok.hederaTokenId,
        tokenSymbol: tok.symbol,
        side: 'sell',
        priceHbar: price,
        amount: amt,
        remainingAmount: amt,
        totalHbar: Number((price * amt).toFixed(4)),
        status: 'open',
        lastTakerUid: '',
        lastTakerAccountId: '',
        createdAt: null,
        updatedAt: null,
      });
    });

    bidSteps.forEach((mult, idx) => {
      const price = Number((p * mult).toFixed(6));
      const amt = Number((baseAmt * (1 + idx * 0.35)).toFixed(2));
      result.push({
        id: `pub_bid_${tok.id}_${idx}`,
        makerUid: 'public_baseline',
        makerAccountId: `0.0.${610400 + idx * 23}`,
        tokenDocId: tok.id,
        hederaTokenId: tok.hederaTokenId,
        tokenSymbol: tok.symbol,
        side: 'buy',
        priceHbar: price,
        amount: amt,
        remainingAmount: amt,
        totalHbar: Number((price * amt).toFixed(4)),
        status: 'open',
        lastTakerUid: '',
        lastTakerAccountId: '',
        createdAt: null,
        updatedAt: null,
      });
    });
  }
  return result;
}

export function buildPublicBaselineTrades(tokens: HederaToken[]): ExecutedTrade[] {
  const result: ExecutedTrade[] = [];
  for (const tok of tokens) {
    const p = tok.referencePriceHbar;
    const baseAmt = p < 0.05 ? 8500 : p < 0.5 ? 950 : 140;
    const offsets = [0.975, 0.985, 0.992, 1.004, 0.998, 1.002];
    offsets.forEach((mult, idx) => {
      const price = Number((p * mult).toFixed(6));
      const amt = Number((baseAmt * (0.7 + idx * 0.15)).toFixed(2));
      result.push({
        id: `pub_trd_${tok.id}_${idx}`,
        orderId: `pub_ord_${tok.id}_${idx}`,
        tokenDocId: tok.id,
        hederaTokenId: tok.hederaTokenId,
        tokenSymbol: tok.symbol,
        side: idx % 2 === 0 ? 'buy' : 'sell',
        makerUid: 'public_baseline',
        makerAccountId: `0.0.${510200 + idx * 11}`,
        takerUid: 'public_baseline',
        takerAccountId: `0.0.${720100 + idx * 19}`,
        priceHbar: price,
        amount: amt,
        totalHbar: Number((price * amt).toFixed(4)),
        makerClaimed: true,
        createdAt: null,
      });
    });
  }
  return result;
}
