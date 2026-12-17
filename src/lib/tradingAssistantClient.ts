import { sanitizeExternalUrl } from './cryptoSecurity';
import type { ExecutedTrade, HederaNetwork, HederaToken, LimitOrder } from '../types/dex';

export interface AiMarketContext {
  hederaTokenId: string;
  symbol: string;
  name: string;
  network: HederaNetwork;
  referencePriceHbar: number;
  lastTradePriceHbar: number | null;
  bestBidHbar: number | null;
  bestAskHbar: number | null;
  spreadPct: number | null;
  totalBidDepth: number;
  totalAskDepth: number;
  topBids: Array<{ priceHbar: number; amount: number }>;
  topAsks: Array<{ priceHbar: number; amount: number }>;
  recentTrades: Array<{ side: string; priceHbar: number; amount: number }>;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  tier: 'free' | 'premium';
  text: string;
  citations?: Array<{ title: string; url: string }>;
  createdAtLabel: string;
}

export interface MirrorTokenAudit {
  tokenId: string;
  network: HederaNetwork;
  treasuryAccountId: string;
  decimals: number;
  totalSupplyFormatted: string;
  maxSupplyFormatted: string;
  supplyType: string;
  pauseStatus: string;
  freezeDefault: boolean;
  hasAdminKey: boolean;
  hasSupplyKey: boolean;
  hasFreezeKey: boolean;
  hasWipeKey: boolean;
  hasFeeScheduleKey: boolean;
  customFeeCount: number;
  recentTxCount: number;
  riskSummary: string[];
}

export interface HorizonForecast {
  bullTargetHbar: number;
  baseTargetHbar: number;
  bearTargetHbar: number;
  bullProbPct: number;
  baseProbPct: number;
  bearProbPct: number;
}

export interface PredictiveResearchReport {
  marketRegime: string;
  convictionScore: number;
  predictiveSummary: string;
  horizon24h: HorizonForecast;
  horizon7d: HorizonForecast;
  technicalSignals: string[];
  catalystsAndRisks: string[];
  executionPlan: {
    suggestedBidZoneHbar: string;
    suggestedAskZoneHbar: string;
    invalidationHbar: string;
    liquidityWarning: string;
  };
}

export interface PremiumResearchResponse {
  report: PredictiveResearchReport;
  mirrorAudit: MirrorTokenAudit;
  researchNotes: string;
  searchQueries: string[];
  citations: Array<{ title: string; url: string }>;
  generatedAtIso: string;
}

export interface AiPublicConfig {
  treasuryAccountId: string;
  premiumFeeHbar: number;
  freeModelLabel: string;
  premiumModelLabel: string;
}

export function buildMarketContext(params: {
  token: HederaToken;
  orders: LimitOrder[];
  trades: ExecutedTrade[];
}): AiMarketContext {
  const { token, orders, trades } = params;
  const active = orders.filter(
    (o) =>
      o.tokenDocId === token.id &&
      (o.status === 'open' || o.status === 'partial')
  );
  const bids = active
    .filter((o) => o.side === 'buy')
    .sort((a, b) => b.priceHbar - a.priceHbar);
  const asks = active
    .filter((o) => o.side === 'sell')
    .sort((a, b) => a.priceHbar - b.priceHbar);

  const bestBidHbar = bids[0]?.priceHbar ?? null;
  const bestAskHbar = asks[0]?.priceHbar ?? null;
  const spreadPct =
    bestBidHbar && bestAskHbar && bestAskHbar > 0
      ? ((bestAskHbar - bestBidHbar) / bestAskHbar) * 100
      : null;

  const tokenTrades = [...trades]
    .filter((t) => t.tokenDocId === token.id)
    .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));

  return {
    hederaTokenId: token.hederaTokenId,
    symbol: token.symbol,
    name: token.name,
    network: token.network,
    referencePriceHbar: token.referencePriceHbar,
    lastTradePriceHbar: tokenTrades[0]?.priceHbar ?? null,
    bestBidHbar,
    bestAskHbar,
    spreadPct,
    totalBidDepth: bids.reduce((sum, b) => sum + b.remainingAmount, 0),
    totalAskDepth: asks.reduce((sum, a) => sum + a.remainingAmount, 0),
    topBids: bids.slice(0, 8).map((b) => ({
      priceHbar: b.priceHbar,
      amount: b.remainingAmount,
    })),
    topAsks: asks.slice(0, 8).map((a) => ({
      priceHbar: a.priceHbar,
      amount: a.remainingAmount,
    })),
    recentTrades: tokenTrades.slice(0, 10).map((t) => ({
      side: t.side,
      priceHbar: t.priceHbar,
      amount: t.amount,
    })),
  };
}

export async function fetchAiConfig(): Promise<AiPublicConfig> {
  const res = await fetch('/api/ai/config');
  if (!res.ok) {
    throw new Error('Unable to load AI service configuration.');
  }
  return (await res.json()) as AiPublicConfig;
}

export async function verifyHederaTxForPremium(params: {
  txId: string;
  network: HederaNetwork;
}): Promise<{
  premiumToken: string;
  expiresAtIso: string;
  payerAccountId: string;
  treasuryAccountId: string;
  hbarVerified: number;
}> {
  const res = await fetch('/api/ai/premium/verify-tx', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string'
        ? data.error
        : 'Hedera 1 HBAR transaction verification failed.'
    );
  }
  return data as {
    premiumToken: string;
    expiresAtIso: string;
    payerAccountId: string;
    treasuryAccountId: string;
    hbarVerified: number;
  };
}

async function readSseResponse(
  res: Response,
  onDelta: (chunk: string) => void,
  onComplete?: (meta: {
    citations?: Array<{ title: string; url: string }>;
  }) => void
): Promise<void> {
  if (!res.ok) {
    let errText = `Server returned HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // Ignore JSON parse errors
    }
    throw new Error(errText);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Streaming response body is unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr) continue;

      const payload = JSON.parse(jsonStr) as {
        type?: string;
        text?: string;
        error?: string;
        citations?: Array<{ title: string; url: string }>;
      };

      if (payload.type === 'error') {
        throw new Error(payload.error || 'AI stream error.');
      }
      if (payload.type === 'delta' && payload.text) {
        onDelta(payload.text);
      }
      if (payload.type === 'done' && onComplete) {
        const safeCitations = (payload.citations ?? [])
          .map((c) => {
            const safeUrl = sanitizeExternalUrl(c.url);
            return safeUrl ? { title: c.title, url: safeUrl } : null;
          })
          .filter((x): x is { title: string; url: string } => Boolean(x));
        onComplete({ citations: safeCitations });
      }
    }
  }
}

export async function streamFreeChartAssistant(params: {
  prompt: string;
  marketContext: AiMarketContext;
  chartImageBase64: string | null;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const res = await fetch('/api/ai/free', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: params.prompt,
      marketContext: params.marketContext,
      chartImageBase64: params.chartImageBase64,
      history: params.history,
    }),
    signal: params.signal,
  });

  await readSseResponse(res, params.onDelta);
}

export async function runPremiumDeepResearch(params: {
  marketContext: AiMarketContext;
  chartImageBase64: string | null;
  focusNote?: string;
  firebaseIdToken?: string | null;
  premiumToken?: string | null;
}): Promise<PremiumResearchResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.firebaseIdToken) {
    headers.Authorization = `Bearer ${params.firebaseIdToken}`;
  }
  if (params.premiumToken) {
    headers['x-premium-token'] = params.premiumToken;
  }

  const res = await fetch('/api/ai/premium/research', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      marketContext: params.marketContext,
      chartImageBase64: params.chartImageBase64,
      focusNote: params.focusNote || '',
    }),
  });

  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string'
        ? data.error
        : 'Premium Deep Research failed.'
    );
  }

  const parsed = data as unknown as PremiumResearchResponse;
  const safeCitations = (parsed.citations ?? [])
    .map((c) => {
      const safeUrl = sanitizeExternalUrl(c.url);
      return safeUrl ? { title: c.title, url: safeUrl } : null;
    })
    .filter((x): x is { title: string; url: string } => Boolean(x));

  return {
    ...parsed,
    citations: safeCitations,
  };
}

export async function streamPremiumAssistant(params: {
  prompt: string;
  marketContext: AiMarketContext;
  chartImageBase64: string | null;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  researchContext: string;
  firebaseIdToken?: string | null;
  premiumToken?: string | null;
  onDelta: (text: string) => void;
  onComplete: (meta: { citations?: Array<{ title: string; url: string }> }) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.firebaseIdToken) {
    headers.Authorization = `Bearer ${params.firebaseIdToken}`;
  }
  if (params.premiumToken) {
    headers['x-premium-token'] = params.premiumToken;
  }

  const res = await fetch('/api/ai/premium/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      prompt: params.prompt,
      marketContext: params.marketContext,
      chartImageBase64: params.chartImageBase64,
      history: params.history,
      researchContext: params.researchContext,
    }),
    signal: params.signal,
  });

  await readSseResponse(res, params.onDelta, params.onComplete);
}

export interface AutoTradeSignal {
  recommendedAction: 'enter_buy' | 'take_profit_sell' | 'hold_wait';
  suggestedEntryHbar: number;
  targetTakeProfitHbar: number;
  projectedReturnPct: number;
  suggestedSpendHbar: number;
  confidencePct: number;
  rationale: string;
  riskCaution: string;
}

export async function requestAutoTradeSignal(params: {
  marketContext: AiMarketContext;
  chartImageBase64: string | null;
  minReturnPct: number;
  maxOrderHbar: number;
  positionTokens: number;
  entryPriceHbar: number;
}): Promise<{ signal: AutoTradeSignal; generatedAtIso: string }> {
  const res = await fetch('/api/ai/autotrade-signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string'
        ? data.error
        : 'Unable to compute AI Auto-Trade signal.'
    );
  }
  return data as unknown as { signal: AutoTradeSignal; generatedAtIso: string };
}
