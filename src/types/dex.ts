import type { Timestamp } from 'firebase/firestore';

export const HEDERA_ID_PATTERN = /^0\.0\.[0-9]+$/;
export const DOC_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const FIELD_LIMITS = {
  symbolMax: 24,
  nameMax: 64,
  descriptionMax: 280,
  hederaIdMax: 32,
  totalSupplyMax: 32,
  uidMax: 128,
} as const;

export type HederaNetwork = 'mainnet' | 'testnet';
export type OrderSide = 'buy' | 'sell';
export type OrderStatus = 'open' | 'partial' | 'filled' | 'cancelled';
export type CurveMode = 'linear' | 'exponential' | 'bonding';

export interface HederaToken {
  id: string; // Firestore doc ID (e.g., 0_0_456858)
  hederaTokenId: string; // 0.0.456858
  symbol: string;
  name: string;
  decimals: number;
  totalSupply: string;
  treasuryAccountId: string;
  referencePriceHbar: number;
  priceSetByUid: string;
  priceSetByAccountId: string;
  listedByUid: string;
  listedByAccountId: string;
  network: HederaNetwork;
  isListed: boolean;
  description: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface LimitOrder {
  id: string;
  makerUid: string;
  makerAccountId: string;
  tokenDocId: string;
  hederaTokenId: string;
  tokenSymbol: string;
  side: OrderSide;
  priceHbar: number;
  amount: number;
  remainingAmount: number;
  totalHbar: number;
  status: OrderStatus;
  lastTakerUid: string;
  lastTakerAccountId: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ExecutedTrade {
  id: string;
  orderId: string;
  tokenDocId: string;
  hederaTokenId: string;
  tokenSymbol: string;
  side: OrderSide;
  makerUid: string;
  makerAccountId: string;
  takerUid: string;
  takerAccountId: string;
  priceHbar: number;
  amount: number;
  totalHbar: number;
  makerClaimed: boolean;
  createdAt: Timestamp | null;
}

export interface DexWallet {
  id: string;
  ownerId: string;
  hederaAccountId: string;
  hbarBalance: number;
  tokenBalances: Record<string, number>;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PriceConfig {
  id: string;
  ownerId: string;
  ownerAccountId: string;
  tokenDocId: string;
  hederaTokenId: string;
  anchorPriceHbar: number;
  hbarUsdRate: number;
  spreadPct: number;
  levels: number;
  stepPct: number;
  baseOrderSize: number;
  curveMode: CurveMode;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PremiumPass {
  id: string;
  ownerId: string;
  accountId: string;
  status: 'active' | 'expired';
  hbarPaid: number;
  paymentMethod: 'escrow_hbar' | 'mirror_tx';
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AutoTradeStrategy {
  id: string;
  ownerId: string;
  ownerAccountId: string;
  tokenDocId: string;
  hederaTokenId: string;
  tokenSymbol: string;
  allocatedHbar: number;
  minReturnPct: number;
  maxOrderHbar: number;
  status: 'active' | 'paused';
  positionTokens: number;
  entryPriceHbar: number;
  entryCostHbar: number;
  realizedProfitHbar: number;
  cyclesCompleted: number;
  lastActionNote: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export function toTokenDocId(hederaTokenId: string): string {
  return hederaTokenId.trim().replace(/\./g, '_');
}

export function roundNum(value: number, decimals = 6): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function formatNumber(value: number, maxDecimals = 6): string {
  if (!Number.isFinite(value)) return '0';
  if (value === 0) return '0';
  if (Math.abs(value) < 0.0001) return value.toFixed(6);
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

export function formatSupply(rawSupply: string, decimals: number): string {
  const numeric = Number(rawSupply);
  if (!Number.isFinite(numeric)) return rawSupply;
  const adjusted = decimals > 0 ? numeric / Math.pow(10, Math.min(decimals, 12)) : numeric;
  if (adjusted >= 1_000_000_000) return `${(adjusted / 1_000_000_000).toFixed(2)}B`;
  if (adjusted >= 1_000_000) return `${(adjusted / 1_000_000).toFixed(2)}M`;
  if (adjusted >= 1_000) return `${(adjusted / 1_000).toFixed(2)}K`;
  return adjusted.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
