import {
  ArrowUpRight,
  Bot,
  Camera,
  CheckCircle2,
  Compass,
  Lock,
  Send,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { auth } from '../lib/firebase';
import {
  buildMarketContext,
  fetchAiConfig,
  runPremiumDeepResearch,
  streamFreeChartAssistant,
  streamPremiumAssistant,
  verifyHederaTxForPremium,
  type ChatTurn,
  type PremiumResearchResponse,
} from '../lib/tradingAssistantClient';
import {
  formatNumber,
  type DexWallet,
  type ExecutedTrade,
  type HederaToken,
  type LimitOrder,
  type PremiumPass,
} from '../types/dex';

interface TradingGptDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  token: HederaToken;
  orders: LimitOrder[];
  trades: ExecutedTrade[];
  wallet: DexWallet | null;
  currentUid: string | null;
  premiumPass: PremiumPass | null;
  onUnlockPremiumViaEscrow: () => Promise<void>;
  onOpenConnect: () => void;
  captureChartPng: () => Promise<string | null>;
}

const FREE_QUICK_PROMPTS = [
  'Read the current chart and summarize trend & key walls.',
  'Analyze bid/ask depth imbalance and spread efficiency.',
  'Where are the strongest immediate support and resistance levels?',
];

const PREMIUM_QUICK_PROMPTS = [
  'Explain the highest-probability 24h vs 7d scenario and invalidation trigger.',
  'What limit order ladder spread best captures liquidity without slippage?',
  'Summarize smart token risks from the Mirror Node audit and recent catalysts.',
];

function renderSafeMarkdownLines(text: string) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-xs leading-relaxed text-slate-200">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;

        if (line.startsWith('### ') || line.startsWith('## ')) {
          return (
            <div key={idx} className="font-display font-semibold text-white pt-1">
              {line.replace(/^#{2,3}\s+/, '').replace(/\*\*/g, '')}
            </div>
          );
        }

        if (line.startsWith('- ') || line.startsWith('* ')) {
          const content = line.slice(2);
          const boldParts = content.split(/(\*\*[^*]+\*\*)/g);
          return (
            <div key={idx} className="flex gap-2 pl-1">
              <span className="text-emerald-400 select-none">•</span>
              <span>
                {boldParts.map((seg, i) =>
                  seg.startsWith('**') && seg.endsWith('**') ? (
                    <strong key={i} className="font-semibold text-white">
                      {seg.slice(2, -2)}
                    </strong>
                  ) : (
                    <span key={i}>{seg}</span>
                  )
                )}
              </span>
            </div>
          );
        }

        const boldParts = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <p key={idx}>
            {boldParts.map((seg, i) =>
              seg.startsWith('**') && seg.endsWith('**') ? (
                <strong key={i} className="font-semibold text-white">
                  {seg.slice(2, -2)}
                </strong>
              ) : (
                <span key={i}>{seg}</span>
              )
            )}
          </p>
        );
      })}
    </div>
  );
}

export function TradingGptDrawer({
  isOpen,
  onClose,
  token,
  orders,
  trades,
  wallet,
  currentUid,
  premiumPass,
  onUnlockPremiumViaEscrow,
  onOpenConnect,
  captureChartPng,
}: TradingGptDrawerProps) {
  const [tier, setTier] = useState<'free' | 'premium'>('free');
  const [treasuryAccountId, setTreasuryAccountId] = useState('0.0.4794920');

  // In-memory HMAC token when unlocked via on-chain 1 HBAR Hedera tx (never localStorage)
  const [onChainPremiumToken, setOnChainPremiumToken] = useState<string | null>(null);
  const [onChainPayerAccount, setOnChainPayerAccount] = useState<string | null>(null);

  const [txIdInput, setTxIdInput] = useState('');
  const [verifyingTx, setVerifyingTx] = useState(false);
  const [unlockingEscrow, setUnlockingEscrow] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [inputText, setInputText] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [researchLoading, setResearchLoading] = useState(false);
  const [researchByToken, setResearchByToken] = useState<
    Record<string, PremiumResearchResponse>
  >({});
  const [researchError, setResearchError] = useState<string | null>(null);
  const [lastChartThumb, setLastChartThumb] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const hasPremiumAccess = Boolean(
    (premiumPass && premiumPass.status === 'active' && premiumPass.hbarPaid >= 1) ||
      onChainPremiumToken
  );

  const activeResearch = researchByToken[token.id] ?? null;

  const marketCtx = useMemo(
    () => buildMarketContext({ token, orders, trades }),
    [token, orders, trades]
  );

  useEffect(() => {
    if (!isOpen) return;
    void fetchAiConfig()
      .then((cfg) => {
        if (cfg.treasuryAccountId) setTreasuryAccountId(cfg.treasuryAccountId);
      })
      .catch(() => {
        // Ignore non-critical config fetch failure
      });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    void captureChartPng().then((b64) => {
      if (b64) setLastChartThumb(`data:image/png;base64,${b64}`);
    });
  }, [isOpen, token.id, captureChartPng]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming]);

  if (!isOpen) return null;

  const refreshChartCapture = async (): Promise<string | null> => {
    const b64 = await captureChartPng();
    if (b64) setLastChartThumb(`data:image/png;base64,${b64}`);
    return b64;
  };

  const handleUnlockEscrow = async () => {
    if (!currentUid) {
      onOpenConnect();
      return;
    }
    setUnlockingEscrow(true);
    setUnlockError(null);
    try {
      await onUnlockPremiumViaEscrow();
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : 'Unable to unlock with 1 HBAR escrow.'
      );
    } finally {
      setUnlockingEscrow(false);
    }
  };

  const handleVerifyHederaTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txIdInput.trim()) return;
    setVerifyingTx(true);
    setUnlockError(null);
    try {
      const res = await verifyHederaTxForPremium({
        txId: txIdInput.trim(),
        network: token.network,
      });
      setOnChainPremiumToken(res.premiumToken);
      setOnChainPayerAccount(res.payerAccountId);
      setTxIdInput('');
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : 'Failed to verify 1 HBAR transaction.'
      );
    } finally {
      setVerifyingTx(false);
    }
  };

  const handleRunDeepResearch = async () => {
    if (!hasPremiumAccess) return;
    setResearchLoading(true);
    setResearchError(null);
    try {
      const chartImageBase64 = await refreshChartCapture();
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      const result = await runPremiumDeepResearch({
        marketContext: marketCtx,
        chartImageBase64,
        focusNote: inputText.trim() || undefined,
        firebaseIdToken: idToken,
        premiumToken: onChainPremiumToken,
      });
      setResearchByToken((prev) => ({ ...prev, [token.id]: result }));
    } catch (err) {
      setResearchError(
        err instanceof Error ? err.message : 'Predictive & Deep Research failed.'
      );
    } finally {
      setResearchLoading(false);
    }
  };

  const handleSendPrompt = async (overridePrompt?: string) => {
    const prompt = (overridePrompt ?? inputText).trim();
    if (!prompt || streaming) return;
    if (tier === 'premium' && !hasPremiumAccess) return;

    if (!overridePrompt) setInputText('');
    setChatError(null);

    const userMsg: ChatTurn = {
      id: `usr_${Date.now()}`,
      role: 'user',
      tier,
      text: prompt,
      createdAtLabel: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };

    const assistantId = `ai_${Date.now()}`;
    const assistantStub: ChatTurn = {
      id: assistantId,
      role: 'assistant',
      tier,
      text: '',
      createdAtLabel: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };

    const history = messages.slice(-6).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg, assistantStub]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const chartImageBase64 = await refreshChartCapture();

      if (tier === 'free') {
        await streamFreeChartAssistant({
          prompt,
          marketContext: marketCtx,
          chartImageBase64,
          history,
          signal: controller.signal,
          onDelta: (chunk) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, text: m.text + chunk } : m
              )
            );
          },
        });
      } else {
        const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : null;
        const researchContext = activeResearch
          ? JSON.stringify({
              report: activeResearch.report,
              mirrorAudit: activeResearch.mirrorAudit,
            })
          : '';
        await streamPremiumAssistant({
          prompt,
          marketContext: marketCtx,
          chartImageBase64,
          history,
          researchContext,
          firebaseIdToken: idToken,
          premiumToken: onChainPremiumToken,
          signal: controller.signal,
          onDelta: (chunk) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, text: m.text + chunk } : m
              )
            );
          },
          onComplete: ({ citations }) => {
            if (citations && citations.length > 0) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, citations } : m
                )
              );
            }
          },
        });
      }
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Unable to reach AI assistant.';
      setChatError(errMsg);
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end pointer-events-none">
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/50 pointer-events-auto lg:bg-black/30"
      />
      <aside
        aria-label="HashDelta AI Trading Assistant"
        className="relative z-10 w-full sm:w-[500px] h-full bg-[#0E131B] border-l border-slate-800 shadow-2xl flex flex-col pointer-events-auto"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 bg-[#141923] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-display font-bold text-white truncate">
                Chart &amp; Trend Trading GPT
              </h2>
            </div>
            <div className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
              {token.symbol}/HBAR · {token.hederaTokenId} · Ref {formatNumber(token.referencePriceHbar, 5)} HBAR
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI assistant"
            className="p-1.5 text-slate-400 hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tier Segmented Switch */}
        <div className="px-4 py-2.5 border-b border-slate-800 bg-[#111620] flex items-center justify-between gap-3">
          <div className="flex-1 grid grid-cols-2 gap-1 p-0.5 bg-[#0B0F17] border border-slate-800 rounded">
            <button
              type="button"
              onClick={() => setTier('free')}
              className={`py-1.5 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                tier === 'free'
                  ? 'bg-[#1D2534] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Free · Chart &amp; Trend
            </button>
            <button
              type="button"
              onClick={() => setTier('premium')}
              className={`py-1.5 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                tier === 'premium'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {hasPremiumAccess ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>1 HBAR · Deep Research</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void refreshChartCapture()}
            title="Refresh live chart snapshot"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono text-slate-300 bg-[#0B0F17] hover:bg-slate-800 border border-slate-800 rounded whitespace-nowrap cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-emerald-400" />
            <span>Snap Chart</span>
          </button>
        </div>

        {/* Live Chart Snapshot Strip */}
        <div className="px-4 py-2 border-b border-slate-800/80 bg-[#0B0F17] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {lastChartThumb && (
              <img
                src={lastChartThumb}
                alt={`${token.symbol} live chart preview`}
                className="w-16 h-6 object-cover rounded border border-slate-800 shrink-0"
              />
            )}
            <span className="text-[11px] font-mono text-slate-400 truncate">
              Visual chart + {marketCtx.topBids.length} bids / {marketCtx.topAsks.length} asks synced
            </span>
          </div>
          {hasPremiumAccess && (
            <span className="text-[11px] font-mono text-emerald-400 shrink-0">
              {onChainPayerAccount ? `Tx Pass (${onChainPayerAccount})` : '1 HBAR Pass Active'}
            </span>
          )}
        </div>

        {/* Main Scrollable Content */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Premium Gate UI when Premium Tier selected and not unlocked */}
          {tier === 'premium' && !hasPremiumAccess && (
            <div className="space-y-4">
              <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-display font-semibold text-white">
                    Unlock Predictive Analysis &amp; Deep Research
                  </h3>
                  <span className="text-xs font-mono font-semibold text-amber-300">
                    1 HBAR
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  While the Free tier reads your live chart and order book for quick trend checks, the 1 HBAR Comprehensive GPT runs multi-stage Hedera intelligence:
                </p>

                <table className="w-full text-[11px] border border-slate-800 rounded overflow-hidden">
                  <thead>
                    <tr className="bg-[#0E131B] text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 px-2.5 text-left font-medium">Capability</th>
                      <th className="py-1.5 px-2.5 text-left font-medium">Free Tier</th>
                      <th className="py-1.5 px-2.5 text-left font-medium text-amber-300">1 HBAR Tier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-slate-300">
                    <tr>
                      <td className="py-1.5 px-2.5">Chart Vision &amp; Trend</td>
                      <td className="py-1.5 px-2.5 font-mono">Standard</td>
                      <td className="py-1.5 px-2.5 font-mono text-emerald-400">Deep Quant</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 px-2.5">Web Grounded Research</td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-500">None</td>
                      <td className="py-1.5 px-2.5 font-mono text-emerald-400">Live Citations</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 px-2.5">HTS Admin/Fee Audit</td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-500">None</td>
                      <td className="py-1.5 px-2.5 font-mono text-emerald-400">Mirror Node</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 px-2.5">24h &amp; 7d Price Targets</td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-500">None</td>
                      <td className="py-1.5 px-2.5 font-mono text-emerald-400">Bull/Base/Bear</td>
                    </tr>
                  </tbody>
                </table>

                {/* Option 1: Pay 1 HBAR from Escrow */}
                <div className="pt-2 space-y-2 border-t border-slate-800">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300 font-medium">
                      Method A · Pay 1 HBAR from DEX Escrow
                    </span>
                    <span className="font-mono text-slate-400">
                      Avail: {formatNumber(wallet?.hbarBalance ?? 0, 2)} HBAR
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={unlockingEscrow}
                    onClick={() => void handleUnlockEscrow()}
                    className="w-full py-2 text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {!currentUid
                      ? 'Connect / Sign In to Unlock (1 HBAR)'
                      : unlockingEscrow
                        ? 'Settling 1 HBAR Pass...'
                        : 'Unlock Comprehensive GPT for 1 HBAR'}
                  </button>
                </div>

                {/* Option 2: Verify On-Chain 1 HBAR Hedera Transaction */}
                <form
                  onSubmit={(e) => void handleVerifyHederaTx(e)}
                  className="pt-3 space-y-2 border-t border-slate-800"
                >
                  <div className="text-xs text-slate-300 font-medium">
                    Method B · Verify On-Chain 1 HBAR Hedera Transfer
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    Send 1 HBAR via HashPack or Champagne Wallet to{' '}
                    <span className="text-slate-200">{treasuryAccountId}</span> ({token.network}), then paste Transaction ID:
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={txIdInput}
                      onChange={(e) => setTxIdInput(e.target.value)}
                      placeholder="0.0.123456@1734300000.123456789"
                      className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700 rounded text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="submit"
                      disabled={verifyingTx || !txIdInput.trim()}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-700 hover:bg-slate-600 text-white rounded whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      {verifyingTx ? 'Verifying...' : 'Verify Tx'}
                    </button>
                  </div>
                </form>

                {unlockError && (
                  <div className="p-2.5 text-xs text-rose-300 bg-rose-950/40 border border-rose-900 rounded">
                    {unlockError}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Premium Predictive Deep Research Workbench (when Unlocked) */}
          {tier === 'premium' && hasPremiumAccess && (
            <div className="bg-[#141923] border border-slate-800 rounded p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-display font-semibold text-white inline-flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5 text-amber-300" />
                    Predictive &amp; Deep Research Engine
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Combines Mirror Node HTS audit + live web search + chart vision
                  </div>
                </div>
                <button
                  type="button"
                  disabled={researchLoading}
                  onClick={() => void handleRunDeepResearch()}
                  className="px-3 py-1.5 text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {researchLoading ? 'Researching...' : activeResearch ? 'Refresh Report' : 'Run Deep Research'}
                </button>
              </div>

              {researchError && (
                <div className="p-2.5 text-xs text-rose-300 bg-rose-950/40 border border-rose-900 rounded">
                  {researchError}
                </div>
              )}

              {activeResearch && (
                <div className="space-y-3 pt-2 border-t border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                    <span className="text-slate-300">
                      Regime:{' '}
                      <strong className="text-emerald-400">
                        {activeResearch.report.marketRegime}
                      </strong>
                    </span>
                    <span className="text-slate-300">
                      Signal Conviction:{' '}
                      <strong className="text-amber-300">
                        {activeResearch.report.convictionScore}/100
                      </strong>
                    </span>
                  </div>

                  {/* Predictive Horizon Table */}
                  <div className="overflow-x-auto border border-slate-800 rounded bg-[#0B0F17]">
                    <table className="w-full text-[11px] font-mono">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-1.5 px-2.5 text-left font-medium">Horizon</th>
                          <th className="py-1.5 px-2 text-right font-medium text-emerald-400">Bull</th>
                          <th className="py-1.5 px-2 text-right font-medium text-slate-200">Base</th>
                          <th className="py-1.5 px-2.5 text-right font-medium text-rose-400">Bear</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        <tr>
                          <td className="py-1.5 px-2.5 text-slate-300">24h</td>
                          <td className="py-1.5 px-2 text-right text-emerald-400">
                            {formatNumber(activeResearch.report.horizon24h.bullTargetHbar, 5)}{' '}
                            <span className="text-slate-500">
                              ({activeResearch.report.horizon24h.bullProbPct}%)
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-200">
                            {formatNumber(activeResearch.report.horizon24h.baseTargetHbar, 5)}{' '}
                            <span className="text-slate-500">
                              ({activeResearch.report.horizon24h.baseProbPct}%)
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-rose-400">
                            {formatNumber(activeResearch.report.horizon24h.bearTargetHbar, 5)}{' '}
                            <span className="text-slate-500">
                              ({activeResearch.report.horizon24h.bearProbPct}%)
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 text-slate-300">7d</td>
                          <td className="py-1.5 px-2 text-right text-emerald-400">
                            {formatNumber(activeResearch.report.horizon7d.bullTargetHbar, 5)}{' '}
                            <span className="text-slate-500">
                              ({activeResearch.report.horizon7d.bullProbPct}%)
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-200">
                            {formatNumber(activeResearch.report.horizon7d.baseTargetHbar, 5)}{' '}
                            <span className="text-slate-500">
                              ({activeResearch.report.horizon7d.baseProbPct}%)
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-rose-400">
                            {formatNumber(activeResearch.report.horizon7d.bearTargetHbar, 5)}{' '}
                            <span className="text-slate-500">
                              ({activeResearch.report.horizon7d.bearProbPct}%)
                            </span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Execution Zones */}
                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono bg-[#0B0F17] border border-slate-800 rounded p-2.5">
                    <div>
                      <div className="text-slate-500">Bid Zone</div>
                      <div className="text-emerald-400 mt-0.5">
                        {activeResearch.report.executionPlan.suggestedBidZoneHbar}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Ask Zone</div>
                      <div className="text-amber-300 mt-0.5">
                        {activeResearch.report.executionPlan.suggestedAskZoneHbar}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Invalidation</div>
                      <div className="text-rose-400 mt-0.5">
                        {activeResearch.report.executionPlan.invalidationHbar}
                      </div>
                    </div>
                  </div>

                  {/* Narrative Synthesis */}
                  <div className="text-xs leading-relaxed text-slate-300 space-y-2">
                    <p>{activeResearch.report.predictiveSummary}</p>
                    <div className="pt-1">
                      <div className="font-semibold text-white inline-flex items-center gap-1.5 mb-1">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-300" />
                        Mirror Node HTS Security Audit
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 space-y-0.5">
                        <div>
                          Supply: {activeResearch.mirrorAudit.totalSupplyFormatted} ({activeResearch.mirrorAudit.supplyType}) · Custom Fees: {activeResearch.mirrorAudit.customFeeCount}
                        </div>
                        <div>
                          Keys: Admin={activeResearch.mirrorAudit.hasAdminKey ? 'Yes' : 'No'} · Supply={activeResearch.mirrorAudit.hasSupplyKey ? 'Yes' : 'No'} · Freeze={activeResearch.mirrorAudit.hasFreezeKey ? 'Yes' : 'No'} · Wipe={activeResearch.mirrorAudit.hasWipeKey ? 'Yes' : 'No'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Web Grounded Sources */}
                  {activeResearch.citations.length > 0 && (
                    <div className="pt-2 border-t border-slate-800 space-y-1">
                      <div className="text-[11px] font-medium text-slate-400">
                        Research Sources
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {activeResearch.citations.map((c, i) => (
                          <a
                            key={`${c.url}-${i}`}
                            href={c.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300"
                          >
                            <span className="truncate max-w-[180px]">{c.title}</span>
                            <ArrowUpRight className="w-3 h-3 shrink-0" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Conversation Transcript (Free or Unlocked Premium) */}
          {(tier === 'free' || hasPremiumAccess) && (
            <div className="space-y-3">
              {messages.length === 0 && (
                <div className="bg-[#141923] border border-slate-800 rounded p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-display font-semibold text-white">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    <span>
                      {tier === 'free'
                        ? `Free Chart & Trend GPT (${token.symbol}/HBAR)`
                        : `Premium Predictive & Deep Research Chat (${token.symbol}/HBAR)`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {tier === 'free'
                      ? 'Ask any question about the live order book, depth walls, spread, or price history chart. Every turn automatically captures the current chart image.'
                      : 'Ask deep follow-up questions backed by live Hedera Mirror Node audits, web search grounding, predictive scenario targets, and live chart vision.'}
                  </p>
                  <div className="space-y-1.5">
                    {(tier === 'free' ? FREE_QUICK_PROMPTS : PREMIUM_QUICK_PROMPTS).map(
                      (q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void handleSendPrompt(q)}
                          className="w-full text-left px-3 py-2 text-xs text-slate-200 bg-[#0B0F17] hover:bg-slate-800/80 border border-slate-800 rounded transition-colors cursor-pointer"
                        >
                          {q}
                        </button>
                      )
                    )}
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded p-3 border ${
                    m.role === 'user'
                      ? 'bg-[#18202E] border-slate-700 ml-6'
                      : 'bg-[#141923] border-slate-800 mr-2'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mb-1.5">
                    <span>
                      {m.role === 'user'
                        ? 'You'
                        : m.tier === 'premium'
                          ? 'Predictive Deep Research GPT'
                          : 'Chart Trend GPT (Free)'}
                    </span>
                    <span>{m.createdAtLabel}</span>
                  </div>
                  {m.role === 'user' ? (
                    <p className="text-xs text-white leading-relaxed">{m.text}</p>
                  ) : m.text ? (
                    <div className="space-y-2">
                      {renderSafeMarkdownLines(m.text)}
                      {m.citations && m.citations.length > 0 && (
                        <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-x-3 gap-y-1">
                          {m.citations.map((c, idx) => (
                            <a
                              key={idx}
                              href={c.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300"
                            >
                              <span className="truncate max-w-[160px]">{c.title}</span>
                              <ArrowUpRight className="w-3 h-3 shrink-0" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs font-mono text-slate-500">
                      Reading chart &amp; market trend...
                    </span>
                  )}
                </div>
              ))}

              {chatError && (
                <div className="p-2.5 text-xs text-rose-300 bg-rose-950/40 border border-rose-900 rounded">
                  {chatError}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Prompt Composer */}
        {(tier === 'free' || hasPremiumAccess) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendPrompt();
            }}
            className="p-3 border-t border-slate-800 bg-[#141923] space-y-2"
          >
            <div className="flex gap-2">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                disabled={streaming}
                placeholder={
                  tier === 'free'
                    ? `Ask Chart GPT about ${token.symbol}/HBAR...`
                    : `Ask Predictive Research GPT about ${token.symbol}/HBAR...`
                }
                className="flex-1 min-w-0 px-3 py-2 bg-[#0B0F17] border border-slate-700 focus:border-emerald-500 rounded text-xs text-white placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={streaming || !inputText.trim()}
                aria-label="Send message"
                className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </div>
            <div className="text-[10px] text-slate-500">
              Informational market analysis only, not financial advice.
            </div>
          </form>
        )}
      </aside>
    </div>
  );
}
