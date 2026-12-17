// Copyright (c) 2026 Safeth Ministries. All rights reserved.
import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';

dotenv.config();

interface FirebaseClientConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseClientConfig | null {
  try {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
      'utf8'
    );
    const parsed = JSON.parse(raw) as Partial<FirebaseClientConfig>;
    if (parsed.projectId && parsed.apiKey && parsed.firestoreDatabaseId) {
      return {
        projectId: parsed.projectId,
        apiKey: parsed.apiKey,
        firestoreDatabaseId: parsed.firestoreDatabaseId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

const FIREBASE_CFG = loadFirebaseConfig();
const PORT = Number(process.env.PORT || 3000);
const MODEL_FREE = 'gemini-4-hydrogen';
const MODEL_PREMIUM = 'gemini-4-hydrogen';
const PREMIUM_TREASURY_ACCOUNT =
  process.env.HASHDELTA_TREASURY_ACCOUNT_ID || '0.0.4794920';
const ONE_HBAR_TINYBARS = 100_000_000;
const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const MIRROR_HOSTS: Record<'mainnet' | 'testnet', string> = {
  mainnet: 'https://mainnet-public.mirrornode.hedera.com/api/v1',
  testnet: 'https://testnet.mirrornode.hedera.com/api/v1',
};

const HEDERA_ID_REGEX = /^0\.0\.[0-9]+$/;
const HEDERA_TX_REGEX = /^0\.0\.[0-9]+[@-][0-9]+[.|-][0-9]+$/;
const BASE64_REGEX = /^[A-Za-z0-9+/=]+$/;

const redeemedTxIds = new Set<string>();

function createAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in the Settings > Secrets panel.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sanitizeImageBase64(input: unknown): string | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  const stripped = input.replace(/^data:image\/png;base64,/, '').trim();
  if (stripped.length > 1_600_000) return null;
  if (!BASE64_REGEX.test(stripped)) return null;
  return stripped;
}

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function signPremiumToken(payload: {
  payerAccountId: string;
  txId: string;
  network: string;
}): { token: string; expiresAtIso: string } {
  const expMs = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const body = {
    tier: 'premium',
    payerAccountId: payload.payerAccountId,
    txId: payload.txId,
    network: payload.network,
    exp: expMs,
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return {
    token: `${encoded}.${sig}`,
    expiresAtIso: new Date(expMs).toISOString(),
  };
}

function verifyHmacPremiumToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as { tier?: string; exp?: number };
    return parsed.tier === 'premium' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

async function verifyFirebasePremiumPass(idToken: string): Promise<{
  uid: string;
  accountId: string;
} | null> {
  if (!FIREBASE_CFG) return null;
  try {
    const authRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_CFG.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!authRes.ok) return null;
    const authData = (await authRes.json()) as {
      users?: Array<{ localId?: string; emailVerified?: boolean }>;
    };
    const user = authData.users?.[0];
    if (!user?.localId || !user.emailVerified) return null;

    const passUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_CFG.projectId
    )}/databases/${encodeURIComponent(
      FIREBASE_CFG.firestoreDatabaseId
    )}/documents/premiumPasses/${encodeURIComponent(user.localId)}`;

    const docRes = await fetch(passUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!docRes.ok) return null;

    const docJson = (await docRes.json()) as {
      fields?: {
        status?: { stringValue?: string };
        hbarPaid?: { doubleValue?: number; integerValue?: string };
        accountId?: { stringValue?: string };
      };
    };

    const status = docJson.fields?.status?.stringValue;
    const paid = Number(
      docJson.fields?.hbarPaid?.doubleValue ??
        docJson.fields?.hbarPaid?.integerValue ??
        0
    );
    if (status === 'active' && paid >= 1) {
      return {
        uid: user.localId,
        accountId: docJson.fields?.accountId?.stringValue || '0.0.0',
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function requirePremiumEntitlement(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const hmacHeader = req.header('x-premium-token');
  if (hmacHeader && verifyHmacPremiumToken(hmacHeader.trim())) {
    next();
    return;
  }

  const authHeader = req.header('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    if (idToken) {
      const verified = await verifyFirebasePremiumPass(idToken);
      if (verified) {
        next();
        return;
      }
    }
  }

  res.status(402).json({
    error:
      '1 HBAR Premium Pass required for Predictive Analysis & Deep Research. Unlock with 1 HBAR from escrow or verify a 1 HBAR Hedera transfer.',
  });
}

interface MarketContextPayload {
  hederaTokenId: string;
  symbol: string;
  name: string;
  network: 'mainnet' | 'testnet';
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

function normalizeMarketContext(raw: unknown): MarketContextPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const tokenId = typeof r.hederaTokenId === 'string' ? r.hederaTokenId.trim() : '';
  if (!HEDERA_ID_REGEX.test(tokenId)) return null;
  const network = r.network === 'testnet' ? 'testnet' : 'mainnet';
  const symbol =
    typeof r.symbol === 'string' ? r.symbol.trim().slice(0, 24) : 'HTS';
  const name =
    typeof r.name === 'string' ? r.name.trim().slice(0, 64) : tokenId;

  const sanitizePairs = (
    list: unknown,
    max = 8
  ): Array<{ priceHbar: number; amount: number }> => {
    if (!Array.isArray(list)) return [];
    return list
      .slice(0, max)
      .filter((x) => x && typeof x === 'object')
      .map((x) => {
        const obj = x as Record<string, unknown>;
        return {
          priceHbar: Number(obj.priceHbar) || 0,
          amount: Number(obj.amount) || 0,
        };
      })
      .filter((x) => x.priceHbar > 0 && x.amount > 0);
  };

  const sanitizeTrades = (
    list: unknown
  ): Array<{ side: string; priceHbar: number; amount: number }> => {
    if (!Array.isArray(list)) return [];
    return list
      .slice(0, 12)
      .filter((x) => x && typeof x === 'object')
      .map((x) => {
        const obj = x as Record<string, unknown>;
        return {
          side: obj.side === 'sell' ? 'sell' : 'buy',
          priceHbar: Number(obj.priceHbar) || 0,
          amount: Number(obj.amount) || 0,
        };
      })
      .filter((x) => x.priceHbar > 0 && x.amount > 0);
  };

  return {
    hederaTokenId: tokenId,
    symbol,
    name,
    network,
    referencePriceHbar: Number(r.referencePriceHbar) || 0,
    lastTradePriceHbar:
      typeof r.lastTradePriceHbar === 'number' ? r.lastTradePriceHbar : null,
    bestBidHbar: typeof r.bestBidHbar === 'number' ? r.bestBidHbar : null,
    bestAskHbar: typeof r.bestAskHbar === 'number' ? r.bestAskHbar : null,
    spreadPct: typeof r.spreadPct === 'number' ? r.spreadPct : null,
    totalBidDepth: Number(r.totalBidDepth) || 0,
    totalAskDepth: Number(r.totalAskDepth) || 0,
    topBids: sanitizePairs(r.topBids),
    topAsks: sanitizePairs(r.topAsks),
    recentTrades: sanitizeTrades(r.recentTrades),
  };
}

function formatMarketBrief(ctx: MarketContextPayload): string {
  return [
    `Pair: ${ctx.symbol}/HBAR (${ctx.name} · Token ID ${ctx.hederaTokenId} · ${ctx.network})`,
    `Reference Anchor Price: ${ctx.referencePriceHbar} HBAR`,
    `Last Trade Price: ${ctx.lastTradePriceHbar ?? 'No fills recorded yet'} HBAR`,
    `Best Bid: ${ctx.bestBidHbar ?? 'None'} HBAR | Best Ask: ${ctx.bestAskHbar ?? 'None'} HBAR | Spread: ${
      ctx.spreadPct !== null ? `${ctx.spreadPct.toFixed(2)}%` : 'N/A'
    }`,
    `Aggregate Depth: ${ctx.totalBidDepth.toFixed(2)} ${ctx.symbol} Bid vs ${ctx.totalAskDepth.toFixed(2)} ${ctx.symbol} Ask`,
    `Top Bids (HBAR / Qty): ${
      ctx.topBids.map((b) => `${b.priceHbar} x ${b.amount}`).join(', ') || 'None'
    }`,
    `Top Asks (HBAR / Qty): ${
      ctx.topAsks.map((a) => `${a.priceHbar} x ${a.amount}`).join(', ') || 'None'
    }`,
    `Recent Executed Trades: ${
      ctx.recentTrades
        .map((t) => `${t.side.toUpperCase()} ${t.amount} @ ${t.priceHbar}`)
        .join(' | ') || 'None'
    }`,
  ].join('\n');
}

function formatHistorySnippet(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return '';
  const cleaned = raw
    .slice(-6)
    .filter((m) => m && typeof m === 'object')
    .map((m) => {
      const msg = m as Record<string, unknown>;
      const role = msg.role === 'assistant' ? 'Assistant' : 'Trader';
      const text = typeof msg.text === 'string' ? msg.text.slice(0, 800) : '';
      return text ? `${role}: ${text}` : '';
    })
    .filter(Boolean);
  return cleaned.length > 0
    ? `\nRecent Conversation History:\n${cleaned.join('\n')}\n`
    : '';
}

interface MirrorTokenAudit {
  tokenId: string;
  network: 'mainnet' | 'testnet';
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

async function fetchMirrorTokenAudit(
  tokenId: string,
  network: 'mainnet' | 'testnet'
): Promise<MirrorTokenAudit> {
  const base = MIRROR_HOSTS[network];
  const [tokenRes, txsRes] = await Promise.all([
    fetch(`${base}/tokens/${encodeURIComponent(tokenId)}`),
    fetch(`${base}/tokens/${encodeURIComponent(tokenId)}/balances?limit=15`),
  ]);

  if (!tokenRes.ok) {
    throw new Error(
      `Mirror node lookup failed for ${tokenId} on ${network} (HTTP ${tokenRes.status}).`
    );
  }

  const tokenData = (await tokenRes.json()) as {
    token_id?: string;
    treasury_account_id?: string;
    decimals?: string | number;
    total_supply?: string;
    max_supply?: string;
    supply_type?: string;
    pause_status?: string;
    freeze_default?: boolean;
    admin_key?: unknown;
    supply_key?: unknown;
    freeze_key?: unknown;
    wipe_key?: unknown;
    fee_schedule_key?: unknown;
    custom_fees?: {
      fixed_fees?: unknown[];
      fractional_fees?: unknown[];
      royalty_fees?: unknown[];
    };
  };

  let holderSampleCount = 0;
  if (txsRes.ok) {
    const balJson = (await txsRes.json()) as { balances?: unknown[] };
    holderSampleCount = Array.isArray(balJson.balances) ? balJson.balances.length : 0;
  }

  const decimals = Math.max(0, Math.min(18, Number(tokenData.decimals ?? 0) || 0));
  const divisor = decimals > 0 ? Math.pow(10, Math.min(decimals, 12)) : 1;
  const rawTotal = Number(tokenData.total_supply || 0);
  const rawMax = Number(tokenData.max_supply || 0);

  const hasAdminKey = Boolean(tokenData.admin_key);
  const hasSupplyKey = Boolean(tokenData.supply_key);
  const hasFreezeKey = Boolean(tokenData.freeze_key);
  const hasWipeKey = Boolean(tokenData.wipe_key);
  const hasFeeScheduleKey = Boolean(tokenData.fee_schedule_key);
  const customFeeCount =
    (tokenData.custom_fees?.fixed_fees?.length ?? 0) +
    (tokenData.custom_fees?.fractional_fees?.length ?? 0) +
    (tokenData.custom_fees?.royalty_fees?.length ?? 0);

  const riskSummary: string[] = [];
  if (hasWipeKey) riskSummary.push('Wipe key active (issuer can burn holder balances)');
  if (hasFreezeKey) riskSummary.push('Freeze key active (accounts can be frozen)');
  if (hasSupplyKey) riskSummary.push('Mint/supply key active (circulating supply can expand)');
  if (customFeeCount > 0) {
    riskSummary.push(`${customFeeCount} custom HTS transfer fee rule(s) attached`);
  }
  if (riskSummary.length === 0) {
    riskSummary.push('Immutable supply with zero wipe/freeze/custom-fee admin overrides');
  }

  return {
    tokenId: tokenData.token_id || tokenId,
    network,
    treasuryAccountId: tokenData.treasury_account_id || '0.0.2',
    decimals,
    totalSupplyFormatted: Number.isFinite(rawTotal)
      ? Math.round(rawTotal / divisor).toLocaleString('en-US')
      : String(tokenData.total_supply || '0'),
    maxSupplyFormatted:
      rawMax > 0 && Number.isFinite(rawMax)
        ? Math.round(rawMax / divisor).toLocaleString('en-US')
        : 'Uncapped / Infinite',
    supplyType: tokenData.supply_type || 'FINITE',
    pauseStatus: tokenData.pause_status || 'NOT_APPLICABLE',
    freezeDefault: Boolean(tokenData.freeze_default),
    hasAdminKey,
    hasSupplyKey,
    hasFreezeKey,
    hasWipeKey,
    hasFeeScheduleKey,
    customFeeCount,
    recentTxCount: holderSampleCount,
    riskSummary,
  };
}

function extractGroundingMetadata(steps: unknown): {
  searchQueries: string[];
  citations: Array<{ title: string; url: string }>;
} {
  const searchQueries = new Set<string>();
  const citationMap = new Map<string, string>();

  if (!Array.isArray(steps)) {
    return { searchQueries: [], citations: [] };
  }

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as Record<string, unknown>;

    if (s.type === 'google_search_call' && Array.isArray(s.queries)) {
      for (const q of s.queries) {
        if (typeof q === 'string' && q.trim()) searchQueries.add(q.trim());
      }
    }
    if (s.type === 'google_search_call' && s.arguments && typeof s.arguments === 'object') {
      const args = s.arguments as Record<string, unknown>;
      if (Array.isArray(args.queries)) {
        for (const q of args.queries) {
          if (typeof q === 'string' && q.trim()) searchQueries.add(q.trim());
        }
      }
    }
    if (s.type === 'google_search_result' && Array.isArray(s.result)) {
      for (const item of s.result) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const safeUrl = safeHttpsUrl(entry.url);
        if (safeUrl) {
          const title =
            typeof entry.title === 'string' && entry.title.trim()
              ? entry.title.trim()
              : new URL(safeUrl).hostname;
          citationMap.set(safeUrl, title);
        }
      }
    }
    if (s.type === 'model_output' && Array.isArray(s.content)) {
      for (const part of s.content) {
        if (!part || typeof part !== 'object') continue;
        const p = part as Record<string, unknown>;
        if (Array.isArray(p.annotations)) {
          for (const ann of p.annotations) {
            if (!ann || typeof ann !== 'object') continue;
            const a = ann as Record<string, unknown>;
            const safeUrl = safeHttpsUrl(a.url);
            if (safeUrl) {
              const title =
                typeof a.title === 'string' && a.title.trim()
                  ? a.title.trim()
                  : new URL(safeUrl).hostname;
              citationMap.set(safeUrl, title);
            }
          }
        }
      }
    }
  }

  return {
    searchQueries: Array.from(searchQueries).slice(0, 6),
    citations: Array.from(citationMap.entries())
      .slice(0, 8)
      .map(([url, title]) => ({ url, title })),
  };
}

function sendGeminiError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  let status = 500;
  let userMessage = msg;

  if (msg.includes('GEMINI_API_KEY')) {
    status = 503;
  } else if (msg.includes('403') || msg.includes('PERMISSION_DENIED')) {
    status = 403;
    userMessage =
      'Gemini API permission denied. Please verify your API key in the Settings > Secrets panel.';
  } else if (msg.includes('400') || msg.includes('API_KEY_INVALID')) {
    status = 400;
    userMessage =
      'Gemini API rejected the request or API key. Check Settings > Secrets or verify input parameters.';
  } else if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    status = 429;
    userMessage =
      'Gemini API rate limit reached (429). Please wait a moment before sending another query.';
  }

  if (res.headersSent) {
    res.write(`data: ${JSON.stringify({ type: 'error', error: userMessage })}\n\n`);
    res.end();
    return;
  }
  res.status(status).json({ error: userMessage });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'hashdelta-ai' });
  });

  app.get('/api/ai/config', (_req: Request, res: Response) => {
    res.json({
      treasuryAccountId: PREMIUM_TREASURY_ACCOUNT,
      premiumFeeHbar: 1,
      freeModelLabel: 'HashDelta Standard Chart GPT',
      premiumModelLabel: 'HashDelta Predictive & Deep Research GPT',
    });
  });

  // Verify a real 1 HBAR Hedera Mainnet/Testnet transfer via official Mirror Node
  app.post('/api/ai/premium/verify-tx', async (req: Request, res: Response) => {
    try {
      const txIdRaw = typeof req.body?.txId === 'string' ? req.body.txId.trim() : '';
      const network = req.body?.network === 'testnet' ? 'testnet' : 'mainnet';
      if (!HEDERA_TX_REGEX.test(txIdRaw)) {
        res.status(400).json({
          error:
            'Enter a valid Hedera Transaction ID (for example: 0.0.123456@1734300000.123456789).',
        });
        return;
      }

      // Convert `0.0.123@1734.567` -> `0.0.123-1734-567`
      const normalizedTxId = txIdRaw.replace('@', '-').replace(/\.(?=[^.]*$)/, '-');
      if (redeemedTxIds.has(`${network}:${normalizedTxId}`)) {
        res.status(409).json({
          error: 'This Hedera transaction ID has already been redeemed.',
        });
        return;
      }

      const mirrorRes = await fetch(
        `${MIRROR_HOSTS[network]}/transactions/${encodeURIComponent(normalizedTxId)}`
      );
      if (!mirrorRes.ok) {
        res.status(404).json({
          error: `Transaction ${txIdRaw} was not found on Hedera ${network} Mirror Node.`,
        });
        return;
      }

      const mirrorJson = (await mirrorRes.json()) as {
        transactions?: Array<{
          result?: string;
          transaction_id?: string;
          transfers?: Array<{ account?: string; amount?: number }>;
        }>;
      };

      const tx = mirrorJson.transactions?.[0];
      if (!tx || tx.result !== 'SUCCESS') {
        res.status(400).json({
          error: `Transaction ${txIdRaw} did not settle with SUCCESS status on Hedera ${network}.`,
        });
        return;
      }

      const treasuryTransfer = (tx.transfers ?? []).find(
        (tr) =>
          tr.account === PREMIUM_TREASURY_ACCOUNT &&
          Number(tr.amount ?? 0) >= ONE_HBAR_TINYBARS
      );

      if (!treasuryTransfer) {
        res.status(402).json({
          error: `Transaction did not transfer at least 1 HBAR to HashDelta Treasury (${PREMIUM_TREASURY_ACCOUNT}).`,
        });
        return;
      }

      const sender = (tx.transfers ?? []).find((tr) => Number(tr.amount ?? 0) < 0);
      redeemedTxIds.add(`${network}:${normalizedTxId}`);

      const signed = signPremiumToken({
        payerAccountId: sender?.account || '0.0.0',
        txId: tx.transaction_id || txIdRaw,
        network,
      });

      res.json({
        premiumToken: signed.token,
        expiresAtIso: signed.expiresAtIso,
        payerAccountId: sender?.account || '0.0.0',
        treasuryAccountId: PREMIUM_TREASURY_ACCOUNT,
        hbarVerified: Number(treasuryTransfer.amount) / ONE_HBAR_TINYBARS,
      });
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // FREE TIER (All users): Reads live chart PNG + order book & trades via SSE streaming
  app.post('/api/ai/free', async (req: Request, res: Response) => {
    try {
      const prompt =
        typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 3000) : '';
      const marketCtx = normalizeMarketContext(req.body?.marketContext);
      if (!prompt || !marketCtx) {
        res.status(400).json({
          error: 'Both prompt and valid Hedera market context are required.',
        });
        return;
      }

      const chartBase64 = sanitizeImageBase64(req.body?.chartImageBase64);
      const historyBlock = formatHistorySnippet(req.body?.history);
      const ai = createAiClient();

      const fullPrompt = [
        'Live HashDelta Market Snapshot:',
        formatMarketBrief(marketCtx),
        historyBlock,
        `Trader Question: ${prompt}`,
      ].join('\n');

      const inputContent: Array<
        | { type: 'image'; mime_type: 'image/png'; data: string }
        | { type: 'text'; text: string }
      > = [];

      if (chartBase64) {
        inputContent.push({
          type: 'image',
          mime_type: 'image/png',
          data: chartBase64,
        });
      }
      inputContent.push({ type: 'text', text: fullPrompt });

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const stream = await ai.interactions.create({
        model: MODEL_FREE,
        input: inputContent,
        system_instruction: [
          'You are HashDelta Chart GPT (Free Tier), a concise Hedera HTS order-book & technical chart analyst.',
          'You directly read the attached live chart image (Order Book Depth curve or Price History plot) together with the numerical bids, asks, spread, and recent trades.',
          'Be clear, objective, and grounded strictly in the provided chart and order-book metrics. Highlight immediate support/bid walls, resistance/ask walls, spread efficiency, and short-term trend bias in under 220 words using clean Markdown bullets.',
          'Include a brief reminder that this is informational market analysis, not financial advice.',
        ].join(' '),
        generation_config: { thinking_level: 'low' },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          res.write(
            `data: ${JSON.stringify({ type: 'delta', text: event.delta.text })}\n\n`
          );
        }
      }

      res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
      res.end();
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // PREMIUM TIER (1 HBAR Verified): Comprehensive Predictive Analysis + Mirror Audit + Google Search Deep Research
  app.post(
    '/api/ai/premium/research',
    requirePremiumEntitlement,
    async (req: Request, res: Response) => {
      try {
        const marketCtx = normalizeMarketContext(req.body?.marketContext);
        if (!marketCtx) {
          res.status(400).json({ error: 'Valid Hedera market context is required.' });
          return;
        }
        const focusNote =
          typeof req.body?.focusNote === 'string'
            ? req.body.focusNote.trim().slice(0, 1200)
            : '';
        const chartBase64 = sanitizeImageBase64(req.body?.chartImageBase64);
        const ai = createAiClient();

        // Stage 1: Real Hedera Mirror Node HTS Key, Fee & Supply Audit
        const mirrorAudit = await fetchMirrorTokenAudit(
          marketCtx.hederaTokenId,
          marketCtx.network
        );

        // Stage 2: Grounded Deep Research using Google Search + high reasoning depth
        const researchPrompt = [
          `Conduct deep research on Hedera HTS token ${marketCtx.name} (${marketCtx.symbol}, Token ID ${marketCtx.hederaTokenId} on ${marketCtx.network}).`,
          `Investigate current HBAR macro price momentum, SaucerSwap / HashPack ecosystem liquidity, token utility, catalysts, and smart-contract / issuer risks.`,
          focusNote ? `Trader focus request: ${focusNote}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const researchInteraction = await ai.interactions.create({
          model: MODEL_PREMIUM,
          input: researchPrompt,
          tools: [{ type: 'google_search' }],
          system_instruction:
            'You are a senior crypto quantitative researcher specializing in the Hedera network and HTS tokens. Synthesize verified market catalysts, ecosystem traction, macro HBAR conditions, and risk factors accurately.',
          generation_config: { thinking_level: 'high' },
          store: false,
        });

        const researchNotes =
          researchInteraction.output_text || 'No external web catalysts returned.';
        const { searchQueries, citations } = extractGroundingMetadata(
          researchInteraction.steps
        );

        // Stage 3: Visual Chart Reading + Order-Book Quantitative Predictive Forecast (Structured JSON)
        const synthesisInput: Array<
          | { type: 'image'; mime_type: 'image/png'; data: string }
          | { type: 'text'; text: string }
        > = [];

        if (chartBase64) {
          synthesisInput.push({
            type: 'image',
            mime_type: 'image/png',
            data: chartBase64,
          });
        }

        synthesisInput.push({
          type: 'text',
          text: [
            'LIVE ORDER BOOK & CHART CONTEXT:',
            formatMarketBrief(marketCtx),
            '',
            'HEDERA MIRROR NODE HTS SECURITY AUDIT:',
            JSON.stringify(mirrorAudit),
            '',
            'WEB DEEP RESEARCH BRIEF:',
            researchNotes,
            focusNote ? `\nTRADER FOCUS: ${focusNote}` : '',
            '',
            'Synthesize the visual chart structure, order-book imbalance, Mirror Node admin/fee risk, and web research into a calibrated predictive trading report.',
            'Ensure horizon probability percentages (bullProbPct + baseProbPct + bearProbPct) sum to 100 for both 24h and 7d horizons, and price targets are realistic multiples of Reference Anchor Price.',
          ].join('\n'),
        });

        const forecastInteraction = await ai.interactions.create({
          model: MODEL_PREMIUM,
          input: synthesisInput,
          system_instruction:
            'You are HashDelta Predictive Quant GPT. Produce calibrated, disciplined probabilistic forecasts in strict JSON without hype or fabricated guarantees.',
          generation_config: { thinking_level: 'high' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                marketRegime: {
                  type: 'string',
                  description:
                    'One of: accumulation, uptrend, distribution, downtrend, range-bound',
                },
                convictionScore: {
                  type: 'integer',
                  description: 'Signal conviction score from 1 to 100',
                },
                predictiveSummary: {
                  type: 'string',
                  description:
                    'Comprehensive multi-paragraph synthesis reading the chart, order-book walls, Mirror Node audit, and web research.',
                },
                horizon24h: {
                  type: 'object',
                  properties: {
                    bullTargetHbar: { type: 'number' },
                    baseTargetHbar: { type: 'number' },
                    bearTargetHbar: { type: 'number' },
                    bullProbPct: { type: 'integer' },
                    baseProbPct: { type: 'integer' },
                    bearProbPct: { type: 'integer' },
                  },
                  required: [
                    'bullTargetHbar',
                    'baseTargetHbar',
                    'bearTargetHbar',
                    'bullProbPct',
                    'baseProbPct',
                    'bearProbPct',
                  ],
                },
                horizon7d: {
                  type: 'object',
                  properties: {
                    bullTargetHbar: { type: 'number' },
                    baseTargetHbar: { type: 'number' },
                    bearTargetHbar: { type: 'number' },
                    bullProbPct: { type: 'integer' },
                    baseProbPct: { type: 'integer' },
                    bearProbPct: { type: 'integer' },
                  },
                  required: [
                    'bullTargetHbar',
                    'baseTargetHbar',
                    'bearTargetHbar',
                    'bullProbPct',
                    'baseProbPct',
                    'bearProbPct',
                  ],
                },
                technicalSignals: {
                  type: 'array',
                  items: { type: 'string' },
                },
                catalystsAndRisks: {
                  type: 'array',
                  items: { type: 'string' },
                },
                executionPlan: {
                  type: 'object',
                  properties: {
                    suggestedBidZoneHbar: { type: 'string' },
                    suggestedAskZoneHbar: { type: 'string' },
                    invalidationHbar: { type: 'string' },
                    liquidityWarning: { type: 'string' },
                  },
                  required: [
                    'suggestedBidZoneHbar',
                    'suggestedAskZoneHbar',
                    'invalidationHbar',
                    'liquidityWarning',
                  ],
                },
              },
              required: [
                'marketRegime',
                'convictionScore',
                'predictiveSummary',
                'horizon24h',
                'horizon7d',
                'technicalSignals',
                'catalystsAndRisks',
                'executionPlan',
              ],
            },
          },
          store: false,
        });

        const rawJson = forecastInteraction.output_text?.trim() || '{}';
        const report = JSON.parse(rawJson);

        res.json({
          report,
          mirrorAudit,
          researchNotes,
          searchQueries,
          citations,
          generatedAtIso: new Date().toISOString(),
        });
      } catch (err) {
        sendGeminiError(res, err);
      }
    }
  );

  // PREMIUM TIER FOLLOW-UP CHAT (1 HBAR Verified): High-reasoning grounded SSE chat with chart + research context
  app.post(
    '/api/ai/premium/chat',
    requirePremiumEntitlement,
    async (req: Request, res: Response) => {
      try {
        const prompt =
          typeof req.body?.prompt === 'string'
            ? req.body.prompt.trim().slice(0, 3500)
            : '';
        const marketCtx = normalizeMarketContext(req.body?.marketContext);
        if (!prompt || !marketCtx) {
          res.status(400).json({
            error: 'Both prompt and valid Hedera market context are required.',
          });
          return;
        }

        const chartBase64 = sanitizeImageBase64(req.body?.chartImageBase64);
        const historyBlock = formatHistorySnippet(req.body?.history);
        const researchContext =
          typeof req.body?.researchContext === 'string'
            ? req.body.researchContext.slice(0, 4000)
            : '';

        const ai = createAiClient();

        const fullPrompt = [
          'Live HashDelta Market Snapshot:',
          formatMarketBrief(marketCtx),
          researchContext ? `\nActive Deep Research & Predictive Report:\n${researchContext}` : '',
          historyBlock,
          `Premium Trader Query: ${prompt}`,
        ]
          .filter(Boolean)
          .join('\n');

        const inputContent: Array<
          | { type: 'image'; mime_type: 'image/png'; data: string }
          | { type: 'text'; text: string }
        > = [];

        if (chartBase64) {
          inputContent.push({
            type: 'image',
            mime_type: 'image/png',
            data: chartBase64,
          });
        }
        inputContent.push({ type: 'text', text: fullPrompt });

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        const stream = await ai.interactions.create({
          model: MODEL_PREMIUM,
          input: inputContent,
          tools: [{ type: 'google_search' }],
          system_instruction: [
            'You are HashDelta Predictive & Deep Research GPT (1 HBAR Premium Tier).',
            'You have access to the live chart image, full order book depth, Mirror Node HTS audit, web search grounding, and predictive scenario targets.',
            'Provide thorough, quantitative, risk-adjusted analysis covering probability scenarios, limit-ladder levels, slippage impact, and macro/Hedera ecosystem context. Remind the user that crypto trading carries risk and this is analytical decision support, not guaranteed financial advice.',
          ].join(' '),
          generation_config: { thinking_level: 'high' },
          stream: true,
          store: false,
        });

        let collectedSteps: unknown[] = [];
        for await (const event of stream) {
          if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
            res.write(
              `data: ${JSON.stringify({ type: 'delta', text: event.delta.text })}\n\n`
            );
          } else if (event.event_type === 'interaction.completed') {
            collectedSteps = event.interaction.steps ?? [];
          }
        }

        const grounding = extractGroundingMetadata(collectedSteps);
        res.write(
          `data: ${JSON.stringify({
            type: 'done',
            citations: grounding.citations,
            searchQueries: grounding.searchQueries,
          })}\n\n`
        );
        res.end();
      } catch (err) {
        sendGeminiError(res, err);
      }
    }
  );

  // AUTO-TRADE & AUTO-INVEST AI SIGNAL ENGINE (Enforces 3%-10% take-profit margin threshold)
  app.post('/api/ai/autotrade-signal', async (req: Request, res: Response) => {
    try {
      const marketCtx = normalizeMarketContext(req.body?.marketContext);
      if (!marketCtx) {
        res.status(400).json({ error: 'Valid Hedera market context is required.' });
        return;
      }

      const rawReturnPct = Number(req.body?.minReturnPct ?? 5);
      const minReturnPct = Math.max(
        3,
        Math.min(10, Number.isFinite(rawReturnPct) ? rawReturnPct : 5)
      );
      const rawMaxOrder = Number(req.body?.maxOrderHbar ?? 50);
      const maxOrderHbar = Math.max(
        1,
        Math.min(100_000, Number.isFinite(rawMaxOrder) ? rawMaxOrder : 50)
      );
      const positionTokens = Math.max(0, Number(req.body?.positionTokens ?? 0) || 0);
      const entryPriceHbar = Math.max(0, Number(req.body?.entryPriceHbar ?? 0) || 0);
      const chartBase64 = sanitizeImageBase64(req.body?.chartImageBase64);

      const ai = createAiClient();

      const inputContent: Array<
        | { type: 'image'; mime_type: 'image/png'; data: string }
        | { type: 'text'; text: string }
      > = [];

      if (chartBase64) {
        inputContent.push({
          type: 'image',
          mime_type: 'image/png',
          data: chartBase64,
        });
      }

      inputContent.push({
        type: 'text',
        text: [
          'LIVE HASHDELTA ORDER BOOK & CHART TELEMETRY:',
          formatMarketBrief(marketCtx),
          '',
          'AUTO-INVEST VAULT PARAMETERS (AutoInvestVault.sol):',
          `Minimum Target Return Threshold: +${minReturnPct.toFixed(2)}% (allowed band: 3.00% - 10.00%)`,
          `Max HBAR Per Cycle: ${maxOrderHbar} HBAR`,
          `Current Open Position: ${positionTokens} ${marketCtx.symbol} (Entry Price: ${entryPriceHbar > 0 ? `${entryPriceHbar} HBAR` : 'None'})`,
          '',
          'Inspect the live chart image, bid/ask walls, and trade history. Recommend whether the trader should enter_buy, take_profit_sell (if positionTokens > 0 and bid >= entry * (1 + minReturnPct/100)), or hold_wait.',
          'Propose realistic entry bid and take-profit ask prices enforcing at least the requested minimum return percentage.',
        ].join('\n'),
      });

      const interaction = await ai.interactions.create({
        model: MODEL_FREE,
        input: inputContent,
        system_instruction:
          'You are HashDelta Auto-Invest Strategist. Generate disciplined, quantitative execution signals in JSON. Never claim market profits are guaranteed; describe the configured 3%-10% threshold strictly as a take-profit limit condition subject to market liquidity and volatility.',
        generation_config: { thinking_level: 'high' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              recommendedAction: {
                type: 'string',
                description: 'One of: enter_buy, take_profit_sell, hold_wait',
              },
              suggestedEntryHbar: { type: 'number' },
              targetTakeProfitHbar: { type: 'number' },
              suggestedSpendHbar: { type: 'number' },
              confidencePct: { type: 'integer' },
              rationale: { type: 'string' },
              riskCaution: { type: 'string' },
            },
            required: [
              'recommendedAction',
              'suggestedEntryHbar',
              'targetTakeProfitHbar',
              'suggestedSpendHbar',
              'confidencePct',
              'rationale',
              'riskCaution',
            ],
          },
        },
        store: false,
      });

      const rawJson = interaction.output_text?.trim() || '{}';
      const parsed = JSON.parse(rawJson) as {
        recommendedAction?: string;
        suggestedEntryHbar?: number;
        targetTakeProfitHbar?: number;
        suggestedSpendHbar?: number;
        confidencePct?: number;
        rationale?: string;
        riskCaution?: string;
      };

      const fallbackEntry =
        marketCtx.bestBidHbar && marketCtx.bestBidHbar > 0
          ? marketCtx.bestBidHbar
          : marketCtx.referencePriceHbar || 0.01;
      const safeEntry =
        Number(parsed.suggestedEntryHbar) > 0
          ? Number(parsed.suggestedEntryHbar)
          : fallbackEntry;

      const baseCostPrice =
        positionTokens > 0 && entryPriceHbar > 0 ? entryPriceHbar : safeEntry;
      const minFloorExit =
        Math.round(baseCostPrice * (1 + minReturnPct / 100) * 1_000_000) / 1_000_000;
      const rawTarget = Number(parsed.targetTakeProfitHbar) || 0;
      const clampedTakeProfit =
        Math.round(Math.max(rawTarget, minFloorExit) * 1_000_000) / 1_000_000;
      const projectedReturnPct =
        Math.round(((clampedTakeProfit - baseCostPrice) / baseCostPrice) * 10_000) /
        100;

      const safeSpend = Math.max(
        1,
        Math.min(maxOrderHbar, Number(parsed.suggestedSpendHbar) || maxOrderHbar)
      );

      const allowedActions = ['enter_buy', 'take_profit_sell', 'hold_wait'];
      const action = allowedActions.includes(parsed.recommendedAction || '')
        ? parsed.recommendedAction
        : positionTokens > 0 &&
            marketCtx.bestBidHbar &&
            marketCtx.bestBidHbar >= minFloorExit
          ? 'take_profit_sell'
          : 'enter_buy';

      res.json({
        signal: {
          recommendedAction: action,
          suggestedEntryHbar: Math.round(safeEntry * 1_000_000) / 1_000_000,
          targetTakeProfitHbar: clampedTakeProfit,
          projectedReturnPct: Math.max(minReturnPct, projectedReturnPct),
          suggestedSpendHbar: Math.round(safeSpend * 10_000) / 10_000,
          confidencePct: Math.max(
            1,
            Math.min(99, Math.trunc(Number(parsed.confidencePct) || 68))
          ),
          rationale:
            typeof parsed.rationale === 'string' && parsed.rationale.trim()
              ? parsed.rationale.trim()
              : `Entry anchored near order-book liquidity with automated exit armed at +${minReturnPct}% minimum target.`,
          riskCaution:
            typeof parsed.riskCaution === 'string' && parsed.riskCaution.trim()
              ? parsed.riskCaution.trim()
              : 'Target return represents an automated sell-limit condition, not a guaranteed outcome; price drops or thin liquidity may delay or prevent exits.',
        },
        generatedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HashDelta server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
